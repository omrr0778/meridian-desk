// Market data engine: spot, derivatives, macro, liquidity, sentiment, technicals, regime score.
import { http, safe, kget, kset, clamp } from "./util.mjs";

export const CORE = ["BTC", "ETH", "SOL"];
const CG_IDS = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana" };

// ---------- indicators ----------
const sma = (a, n) => a.length < n ? null : a.slice(-n).reduce((s, x) => s + x, 0) / n;
function ema(a, n) { if (a.length < n) return null; const k = 2 / (n + 1); let e = sma(a.slice(0, n), n); for (let i = n; i < a.length; i++) e = a[i] * k + e * (1 - k); return e; }
function rsi(a, n = 14) {
  if (a.length < n + 1) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = a[i] - a[i - 1]; d > 0 ? g += d : l -= d; }
  g /= n; l /= n;
  for (let i = n + 1; i < a.length; i++) { const d = a[i] - a[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
function atr(c, n = 14) { // c: candles {h,l,c}
  if (c.length < n + 1) return null;
  const tr = c.slice(1).map((x, i) => Math.max(x.h - x.l, Math.abs(x.h - c[i].c), Math.abs(x.l - c[i].c)));
  return sma(tr, n);
}
function realizedVol(closes, n = 30) {
  if (closes.length < n + 1) return null;
  const r = closes.slice(-n - 1).map((x, i, a) => i ? Math.log(x / a[i - 1]) : null).slice(1);
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(365) * 100;
}
// swing levels (fractals) clustered near price
function levels(c, price) {
  const piv = [];
  for (let i = 2; i < c.length - 2; i++) {
    const w = c.slice(i - 2, i + 3);
    if (c[i].h === Math.max(...w.map(x => x.h))) piv.push(c[i].h);
    if (c[i].l === Math.min(...w.map(x => x.l))) piv.push(c[i].l);
  }
  const zones = [];
  for (const p of piv.sort((a, b) => a - b)) {
    const z = zones.find(z => Math.abs(z.p - p) / p < 0.012);
    if (z) { z.p = (z.p * z.n + p) / (z.n + 1); z.n++; } else zones.push({ p, n: 1 });
  }
  const sup = zones.filter(z => z.p < price * 0.997).sort((a, b) => b.p - a.p).slice(0, 3).map(z => ({ p: z.p, touches: z.n }));
  const res = zones.filter(z => z.p > price * 1.003).sort((a, b) => a.p - b.p).slice(0, 3).map(z => ({ p: z.p, touches: z.n }));
  return { sup, res };
}

// ---------- sources ----------
async function coinbase(sym, gran) {
  const raw = await http(`https://api.exchange.coinbase.com/products/${sym}-USD/candles?granularity=${gran}`, { ms: 7000 });
  return raw.map(([t, l, h, o, c, v]) => ({ t: t * 1000, o, h, l, c, v })).sort((a, b) => a.t - b.t);
}
async function coinBlock(sym) {
  const [h1, d1] = await Promise.all([coinbase(sym, 3600), coinbase(sym, 86400)]);
  const price = h1.at(-1).c;
  const closesD = d1.map(x => x.c);
  const ch = (hoursAgo, arr = h1) => { const x = arr[arr.length - 1 - hoursAgo]; return x ? (price / x.c - 1) * 100 : null; };
  const d90 = d1.slice(-90);
  const dayOpenUTC = h1.filter(x => new Date(x.t).getUTCHours() === 0).at(-1)?.o;
  const weekly = d1.filter(x => new Date(x.t).getUTCDay() === 1).at(-1)?.o;
  return {
    sym, price,
    ch1h: ch(1), ch4h: ch(4), ch24h: ch(24), ch7d: ch(7, d1), ch30d: ch(30, d1),
    hi24: Math.max(...h1.slice(-24).map(x => x.h)), lo24: Math.min(...h1.slice(-24).map(x => x.l)),
    vol24: h1.slice(-24).reduce((s, x) => s + x.v * x.c, 0),
    volRatio: (() => { const last = h1.slice(-3).reduce((s, x) => s + x.v, 0) / 3; const base = h1.slice(-75, -3).reduce((s, x) => s + x.v, 0) / 72; return base ? last / base : null; })(),
    sma20: sma(closesD, 20), sma50: sma(closesD, 50), sma200: sma(closesD, 200), ema21: ema(closesD, 21),
    rsi: rsi(closesD), rsi4h: rsi(h1.filter((_, i) => i % 4 === 3).map(x => x.c)),
    atr: atr(d1.slice(-30)), rv30: realizedVol(closesD, 30),
    hi90: Math.max(...d90.map(x => x.h)), lo90: Math.min(...d90.map(x => x.l)),
    dayOpen: dayOpenUTC, weekOpen: weekly,
    levels: levels(d90, price),
    spark: h1.slice(-48).map(x => +x.c.toFixed(sym === "BTC" ? 0 : 2)),
  };
}
async function hyperliquid() {
  const [meta, ctx] = await http("https://api.hyperliquid.xyz/info", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }), ms: 7000,
  });
  const out = {};
  meta.universe.forEach((u, i) => {
    if (!CORE.includes(u.name)) return;
    const c = ctx[i], px = +c.markPx;
    out[u.name] = { fundingAnn: +c.funding * 24 * 365 * 100, oiUsd: +c.openInterest * px, premium: +c.premium * 100, volUsd: +c.dayNtlVlm };
  });
  return out;
}
const MACRO = { NDX: "^NDX", SPX: "^GSPC", NQ: "NQ=F", DXY: "DX-Y.NYB", US10Y: "^TNX", VIX: "^VIX", GOLD: "GC=F", OIL: "CL=F", MSTR: "MSTR", COIN: "COIN", IBIT: "IBIT" };
const STOOQ = { NDX: "^ndx", SPX: "^spx", NQ: "nq.f", DXY: "dx.f", US10Y: "10usy.b", VIX: "vi.f", GOLD: "gc.f", OIL: "cl.f", MSTR: "mstr.us", COIN: "coin.us", IBIT: "ibit.us" };
// one batched request instead of 11 (Yahoo rate-limits cloud IPs); Stooq as fallback
async function yahooSpark() {
  const syms = Object.values(MACRO);
  const d = await http(`https://query1.finance.yahoo.com/v8/finance/spark?symbols=${encodeURIComponent(syms.join(","))}&range=1d&interval=5m`, { ms: 7000 });
  const out = {};
  if (!d || typeof d !== "object") return out;
  console.log("yahoo spark keys", Object.keys(d).slice(0, 4).join(","));
  for (const [k, sym] of Object.entries(MACRO)) {
    let closes, prev, t;
    const r = d[sym] || d.spark?.result?.find(x => x.symbol === sym)?.response?.[0];
    if (!r) continue;
    if (r.close) { closes = r.close.filter(x => x != null); prev = r.chartPreviousClose ?? r.previousClose; t = (r.timestamp || []).at(-1) * 1000; }
    else { closes = (r.indicators?.quote?.[0]?.close || []).filter(x => x != null); prev = r.meta?.chartPreviousClose; t = (r.meta?.regularMarketTime || 0) * 1000; }
    if (!closes?.length) continue;
    const last = r.meta?.regularMarketPrice ?? closes.at(-1), h1 = closes.length > 12 ? closes.at(-13) : closes[0];
    const live = Date.now() - t < 20 * 60e3;
    out[k] = { price: last, chDay: prev ? (last / prev - 1) * 100 : null, ch1h: live && h1 ? (last / h1 - 1) * 100 : null, state: live ? "REGULAR" : "CLOSED", t };
  }
  return out;
}
async function stooq() {
  const csv = await http(`https://stooq.com/q/l/?s=${Object.values(STOOQ).join(",")}&f=sd2t2ohlcp&h&e=csv`, { ms: 7000, text: true });
  const out = {};
  for (const line of csv.trim().split("\n").slice(1)) {
    const [s, , , , , , c, p] = line.split(",");
    const k = Object.keys(STOOQ).find(k => STOOQ[k].toLowerCase() === s.toLowerCase());
    if (k && isFinite(+c) && +c > 0) out[k] = { price: +c, chDay: +p ? (+c / +p - 1) * 100 : null, ch1h: null, state: null };
  }
  return out;
}
const CNBC = { NDX: ".NDX", SPX: ".SPX", NQ: "@NQ.1", DXY: ".DXY", US10Y: "US10Y", VIX: ".VIX", GOLD: "@GC.1", OIL: "@CL.1", MSTR: "MSTR", COIN: "COIN", IBIT: "IBIT" };
async function cnbc() {
  const d = await http(`https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${encodeURIComponent(Object.values(CNBC).join("|"))}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json`, { ms: 12000 });
  const list = d?.FormattedQuoteResult?.FormattedQuote || [];
  if (!list.length) console.log("cnbc empty", JSON.stringify(d).slice(0, 200));
  const n = x => x == null ? null : parseFloat(String(x).replace(/[,%+]/g, ""));
  const out = {};
  for (const q of list) {
    const k = Object.keys(CNBC).find(k => CNBC[k] === q.symbol); if (!k) continue;
    const price = n(q.last), ch = n(q.change_pct);
    if (!isFinite(price)) continue;
    out[k] = { price, chDay: isFinite(ch) ? ch : null, ch1h: null, state: q.curmktstatus === "REG_MKT" ? "REGULAR" : q.curmktstatus === "PRE_MKT" ? "PRE" : "CLOSED" };
  }
  return out;
}
async function stooqEach() {
  const out = {};
  for (const [k, sym] of Object.entries(STOOQ).slice(0, 8)) {
    const csv = await safe(http(`https://stooq.com/q/l/?s=${encodeURIComponent(sym)}&f=sd2t2ohlcp&h&e=csv`, { ms: 5000, text: true }));
    const row = csv?.trim().split("\n")[1]?.split(",");
    if (row && isFinite(+row[6]) && +row[6] > 0) out[k] = { price: +row[6], chDay: +row[7] ? (+row[6] / +row[7] - 1) * 100 : null, ch1h: null, state: null };
  }
  return out;
}
async function macro() {
  const cached = await kget("cache:macro");
  if (cached && Date.now() - cached.ts < 4 * 60e3) return cached.v;
  let v = await safe(cnbc(), {});
  console.log("macro cnbc", Object.keys(v).length);
  if (Object.keys(v).length < 6) { const y = await safe(yahooSpark(), {}); console.log("macro yahoo", Object.keys(y).length); v = { ...y, ...v }; }
  if (Object.keys(v).length < 4) { const q = await safe(stooqEach(), {}); console.log("macro stooq", Object.keys(q).length); v = { ...q, ...v }; }
  // intraday 1h change from our own history of NDX (each run ~10 min apart)
  const hist = await kget("history", []);
  const h60 = hist.filter(h => h.ndx && Math.abs(h.ts - (Date.now() - 3600e3)) < 15 * 60e3).at(-1);
  if (v.NDX && h60 && v.NDX.state === "REGULAR") v.NDX.ch1h = (v.NDX.price / h60.ndx - 1) * 100;
  if (!Object.keys(v).length) return cached?.v || {};
  await kset("cache:macro", { ts: Date.now(), v });
  return v;
}
async function fearGreed() {
  const d = await http("https://api.alternative.me/fng/?limit=8");
  const v = d.data.map(x => +x.value);
  return { value: v[0], label: d.data[0].value_classification, d1: v[1], d7: v[7] };
}
async function stablecoins() {
  const cached = await kget("cache:stables");
  if (cached && Date.now() - cached.ts < 6 * 3600e3) return cached.v;
  const d = await http("https://stablecoins.llama.fi/stablecoincharts/all", { ms: 9000 });
  const s = d.map(x => x.totalCirculatingUSD?.peggedUSD || x.totalCirculating?.peggedUSD).filter(Boolean);
  const now = s.at(-1);
  const v = { total: now, ch7d: (now / s.at(-8) - 1) * 100, ch30d: (now / s.at(-31) - 1) * 100, ch90d: (now / s.at(-91) - 1) * 100 };
  await kset("cache:stables", { ts: Date.now(), v });
  return v;
}
async function mempool() {
  const f = await http("https://mempool.space/api/v1/fees/recommended", { ms: 5000 });
  return { fast: f.fastestFee, hour: f.hourFee };
}
async function coingecko() {
  const cached = await kget("cache:cg");
  if (cached && Date.now() - cached.ts < 20 * 60e3) return cached.v;
  const [mk, gl, tr] = await Promise.all([
    safe(http("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=120&page=1&price_change_percentage=1h,24h,7d", { ms: 8000 })),
    safe(http("https://api.coingecko.com/api/v3/global", { ms: 6000 })),
    safe(http("https://api.coingecko.com/api/v3/search/trending", { ms: 6000 })),
  ]);
  if (!mk && cached) return cached.v;
  const stable = /usd|dai|tether|usde|fdusd|pyusd|usds|wrapped|staked|bridged|weth|wbtc|steth|cbbtc/i;
  const coins = (mk || []).filter(c => !stable.test(c.id) && !stable.test(c.symbol));
  const pick = c => ({ sym: c.symbol.toUpperCase(), name: c.name, price: c.current_price, ch24h: c.price_change_percentage_24h_in_currency, ch7d: c.price_change_percentage_7d_in_currency, mcap: c.market_cap, rank: c.market_cap_rank, ath: c.ath, athCh: c.ath_change_percentage });
  const v = {
    core: Object.fromEntries(Object.entries(CG_IDS).map(([k, id]) => { const c = (mk || []).find(x => x.id === id); return [k, c ? { mcap: c.market_cap, ath: c.ath, athCh: c.ath_change_percentage, rank: c.market_cap_rank } : null]; })),
    gainers: coins.slice().sort((a, b) => (b.price_change_percentage_24h_in_currency || 0) - (a.price_change_percentage_24h_in_currency || 0)).slice(0, 6).map(pick),
    losers: coins.slice().sort((a, b) => (a.price_change_percentage_24h_in_currency || 0) - (b.price_change_percentage_24h_in_currency || 0)).slice(0, 4).map(pick),
    majors: coins.slice(0, 14).map(pick),
    global: gl?.data ? { mcap: gl.data.total_market_cap.usd, mcapCh24: gl.data.market_cap_change_percentage_24h_usd, btcDom: gl.data.market_cap_percentage.btc, ethDom: gl.data.market_cap_percentage.eth } : null,
    trending: (tr?.coins || []).slice(0, 8).map(x => ({ sym: x.item.symbol.toUpperCase(), name: x.item.name, rank: x.item.market_cap_rank, ch24h: x.item.data?.price_change_percentage_24h?.usd ?? null })),
  };
  await kset("cache:cg", { ts: Date.now(), v });
  return v;
}

// ---------- regime score ----------
export function regime(s) {
  const b = s.coins.BTC; if (!b) return null;
  const parts = [];
  const add = (key, label, val, w, note) => { if (val != null && isFinite(val)) parts.push({ key, label, val: clamp(val), w, note }); };
  add("trend", "Trend", (b.price > (b.sma200 || 0) ? 0.5 : -0.5) + (b.price > (b.sma50 || 0) ? 0.3 : -0.3) + ((b.sma50 || 0) > (b.sma200 || 0) ? 0.2 : -0.2), 0.24, `BTC vs. 50/200-Tage-Linie`);
  add("momentum", "Momentum", b.rsi != null ? (b.rsi - 50) / 22 : null, 0.12, `RSI ${b.rsi?.toFixed(0)}`);
  add("liquidity", "Liquidität", s.stables ? (s.stables.ch30d - 1) / 2.5 : null, 0.18, s.stables ? `Stablecoins 30T ${s.stables.ch30d.toFixed(1)}%` : "");
  add("dollar", "US-Dollar", s.macro.DXY?.chDay != null ? -s.macro.DXY.chDay / 0.6 : null, 0.1, `DXY heute`);
  add("equities", "Nasdaq", s.macro.NDX?.chDay != null ? s.macro.NDX.chDay / 1.5 : null, 0.12, `NDX heute`);
  add("vol", "Angst (VIX)", s.macro.VIX?.price != null ? (19 - s.macro.VIX.price) / 7 : null, 0.08, `VIX ${s.macro.VIX?.price?.toFixed(1)}`);
  const f = s.deriv?.BTC?.fundingAnn;
  add("crowding", "Positionierung", f != null ? (f > 0 ? -f / 35 : -f / 15) + 0.25 : null, 0.08, f != null ? `Funding ${f.toFixed(0)}% p.a.` : "");
  const fg = s.fng?.value;
  add("sentiment", "Sentiment (konträr)", fg != null ? (fg < 25 ? 0.6 : fg > 78 ? -0.6 : (50 - fg) / 80) : null, 0.08, fg != null ? `Fear & Greed ${fg}` : "");
  const wsum = parts.reduce((x, p) => x + p.w, 0);
  const score = Math.round(50 + 50 * parts.reduce((x, p) => x + p.val * p.w, 0) / (wsum || 1));
  const label = score >= 66 ? "Risk-On" : score >= 56 ? "Konstruktiv" : score >= 45 ? "Neutral" : score >= 35 ? "Defensiv" : "Risk-Off";
  return { score, label, parts };
}

// ---------- snapshot ----------
export async function buildSnapshot() {
  const t0 = Date.now();
  const [coinsArr, deriv, mac, fng, stables, fees, cg] = await Promise.all([
    Promise.all(CORE.map(s => safe(coinBlock(s)))),
    safe(hyperliquid(), {}),
    safe(macro(), {}),
    safe(fearGreed()),
    safe(stablecoins()),
    safe(mempool()),
    safe(coingecko()),
  ]);
  const coins = Object.fromEntries(coinsArr.filter(Boolean).map(c => [c.sym, { ...c, ...(cg?.core?.[c.sym] || {}) }]));
  const s = { ts: Date.now(), took: Date.now() - t0, coins, deriv, macro: mac, fng, stables, fees, cg };
  s.regime = regime(s);
  return s;
}

// short history for alert logic (prices/OI every pulse, ~24h)
export async function pushHistory(s) {
  const h = await kget("history", []);
  h.push({ ts: s.ts, p: Object.fromEntries(Object.entries(s.coins).map(([k, v]) => [k, v.price])), oi: Object.fromEntries(Object.entries(s.deriv || {}).map(([k, v]) => [k, v.oiUsd])), ndx: s.macro.NDX?.price ?? null });
  const cut = Date.now() - 26 * 3600e3;
  const trimmed = h.filter(x => x.ts > cut).slice(-200);
  await kset("history", trimmed);
  return trimmed;
}

// compact text block of the market for the AI
export function marketContext(s) {
  if (!s) return "Keine Marktdaten.";
  const L = [];
  for (const [k, c] of Object.entries(s.coins)) {
    const d = s.deriv?.[k] || {};
    L.push(`${k}: $${c.price?.toFixed(k === "BTC" ? 0 : 2)} | 1h ${c.ch1h?.toFixed(2)}% 24h ${c.ch24h?.toFixed(2)}% 7T ${c.ch7d?.toFixed(1)}% 30T ${c.ch30d?.toFixed(1)}% | RSI(D) ${c.rsi?.toFixed(0)} RSI(4h) ${c.rsi4h?.toFixed(0)} | SMA50 ${c.sma50?.toFixed(0)} SMA200 ${c.sma200?.toFixed(0)} | ATR(D) ${c.atr?.toFixed(k === "BTC" ? 0 : 2)} RV30 ${c.rv30?.toFixed(0)}% | 24h Range ${c.lo24?.toFixed(0)}–${c.hi24?.toFixed(0)} | 90T Range ${c.lo90?.toFixed(0)}–${c.hi90?.toFixed(0)} | ATH-Abstand ${c.athCh?.toFixed(1)}% | Supports ${c.levels?.sup.map(x => x.p.toFixed(k === "BTC" ? 0 : 2)).join(", ")} | Widerstände ${c.levels?.res.map(x => x.p.toFixed(k === "BTC" ? 0 : 2)).join(", ")} | Funding ${d.fundingAnn?.toFixed(1)}% p.a. OI $${(d.oiUsd / 1e9)?.toFixed(2)} Mrd. | Volumen 3h vs. Schnitt x${c.volRatio?.toFixed(2)}`);
  }
  const m = s.macro || {};
  L.push("Makro: " + Object.entries(m).map(([k, v]) => `${k} ${v.price?.toFixed(2)} (${v.chDay?.toFixed(2)}%)`).join(" | "));
  if (s.stables) L.push(`Stablecoin-Angebot: $${(s.stables.total / 1e9).toFixed(1)} Mrd. | 7T ${s.stables.ch7d.toFixed(2)}% | 30T ${s.stables.ch30d.toFixed(2)}% | 90T ${s.stables.ch90d.toFixed(2)}%`);
  if (s.fng) L.push(`Fear & Greed: ${s.fng.value} (${s.fng.label}), gestern ${s.fng.d1}, vor 7T ${s.fng.d7}`);
  if (s.cg?.global) L.push(`Gesamt-Marktkap. $${(s.cg.global.mcap / 1e12).toFixed(2)} Bio. (${s.cg.global.mcapCh24?.toFixed(2)}% 24h), BTC-Dominanz ${s.cg.global.btcDom?.toFixed(1)}%`);
  if (s.cg?.gainers?.length) L.push("Top-Gewinner 24h (Top 120): " + s.cg.gainers.map(g => `${g.sym} ${g.ch24h?.toFixed(1)}%`).join(", "));
  if (s.cg?.trending?.length) L.push("Trending (CoinGecko-Suchen): " + s.cg.trending.map(g => `${g.sym}${g.rank ? " #" + g.rank : ""}`).join(", "));
  if (s.regime) L.push(`Desk-Score (eigenes Regime-Modell 0–100): ${s.regime.score} = ${s.regime.label}; Komponenten: ${s.regime.parts.map(p => `${p.label} ${(p.val * 100).toFixed(0)}`).join(", ")}`);
  return L.join("\n");
}
