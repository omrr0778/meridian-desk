// The desk: state, briefings, alerts, explanations, bot texts.
import { kget, kset, getSettings, berlin, deTime, esc, usd, big, pct, num, SITE } from "./util.mjs";
import { buildSnapshot, pushHistory, marketContext, CORE } from "./market.mjs";
import { buildNews, newsContext } from "./news.mjs";
import { getCalendar } from "./calendar.mjs";
import { ask, askJSON } from "./ai.mjs";
import { tgSend } from "./tg.mjs";

const FOOT = `\n\n<i>Meridian · Marktanalyse, keine Anlageberatung</i>`;
const DP = s => s === "BTC" ? 0 : 2;

// ---------- state ----------
export async function refresh() {
  const [snap, news, cal] = await Promise.all([buildSnapshot(), buildNews(), getCalendar()]);
  if (Object.keys(snap.coins).length) await kset("snap", snap);
  if (news.items.length) await kset("news", news);
  const history = await pushHistory(snap);
  return { snap, news, cal, history };
}
export async function current(maxAgeMin = 15) {
  let [snap, news, cal] = await Promise.all([kget("snap"), kget("news"), getCalendar()]);
  if (!snap || Date.now() - snap.ts > maxAgeMin * 60e3 || !news) ({ snap, news, cal } = await refresh());
  return { snap, news, cal };
}
const upcoming = (cal, hours = 36) => (cal || []).filter(e => e.t > Date.now() - 3600e3 && e.t < Date.now() + hours * 3600e3);
const calCtx = (cal, hours = 168) => upcoming(cal, hours).map(e => `${deTime(e.t)} ${e.cc} ${e.title} [${e.impact}] Prognose ${e.forecast ?? "–"} / vorher ${e.previous ?? "–"}`).join("\n") || "Keine relevanten Termine.";

// ---------- briefing ----------
const BRIEF_SPEC = {
  morning: "Morgen-Briefing (07:00 Berlin). Was ist über Nacht passiert, wo stehen wir, was zählt heute?",
  preopen: "Pre-Market-Briefing vor der US-Eröffnung (15:30 Berlin). Futures, Makro-Termine des Tages, Setup für die US-Session.",
  close: "Closing-Briefing nach US-Börsenschluss. Was hat die Session entschieden, wie reagiert Krypto, was ist für Asien/über Nacht wichtig?",
  week: "Wochenausblick (Sonntagabend). Die wichtigsten Termine der kommenden Woche, warum sie zählen, Szenarien für BTC/SOL/ETH und das Regime.",
  now: "Ad-hoc-Lagebild auf Abruf: Wo stehen wir jetzt, was zählt in den nächsten 24 Stunden?",
};
export async function makeBrief(kind = "now") {
  const { snap, news, cal } = await current(12);
  const prompt = `${BRIEF_SPEC[kind] || BRIEF_SPEC.now}
Zeit: ${deTime(Date.now())} (Berlin).

MARKTDATEN (live):
${marketContext(snap)}

NACHRICHTEN (nach Relevanz gerankt, mit Quellenanzahl):
${newsContext(news, 22)}

WIRTSCHAFTSKALENDER (${kind === "week" ? "nächste 7 Tage" : "nächste 36h"}):
${calCtx(cal, kind === "week" ? 170 : 36)}

Erstelle das Briefing als JSON:
{"title":"die eine Kernaussage als Schlagzeile (max. 90 Zeichen)","summary":"2–3 Sätze Lagebild","drivers":[{"t":"Treiber","why":"warum es für Krypto/Märkte zählt"}],"coins":[{"sym":"BTC","bias":"bullish|neutral|bearish","view":"1–2 Sätze mit Zahlen","zones":"Support … / Widerstand …","plan":"Spot-Szenario: wenn …, dann …; Invalidierung …"}],"macro":"1–2 Sätze zu Nasdaq/Dollar/Renditen","liquidity":"1–2 Sätze zu Liquidität (Stablecoins, Dollar, Fed)","calendar":[{"when":"Mi 14:30","event":"…","why":"…"}],"radar":[{"sym":"…","why":"Grund, Nachricht oder Gerücht (als Gerücht kennzeichnen)","risk":"mittel|hoch|sehr hoch"}],"risks":["…"],"playbook":"Desk-Fazit in 2 Sätzen: Was macht ein disziplinierter Spot-Investor jetzt?"}
Regeln: drivers max. 4, coins genau BTC, ETH, SOL, calendar nur die wirklich wichtigen (max. ${kind === "week" ? 8 : 4}), radar 2–4 Coins außerhalb der Top 3 mit konkretem Anlass aus den Nachrichten oder Daten (Trending, Top-Gewinner), risks max. 3.`;
  let b = await askJSON(prompt, { tier: "deep", max: kind === "week" ? 2200 : 1700 });
  const ai = !!b;
  if (!b) b = templateBrief(kind, snap, news, cal);
  const brief = { ...b, kind, ts: Date.now(), ai, score: snap.regime?.score, regime: snap.regime?.label };
  await kset("brief", brief);
  const log = await kget("briefs", []);
  log.unshift({ ts: brief.ts, kind, title: brief.title }); await kset("briefs", log.slice(0, 30));
  return brief;
}
function templateBrief(kind, s, news, cal) {
  const b = s.coins.BTC || {};
  const coins = CORE.filter(k => s.coins[k]).map(k => {
    const c = s.coins[k];
    const bias = c.price > c.sma50 && c.price > c.sma200 ? "bullish" : c.price < c.sma50 && c.price < c.sma200 ? "bearish" : "neutral";
    return { sym: k, bias, view: `${usd(c.price)}, 24h ${pct(c.ch24h)}, 7T ${pct(c.ch7d)}. RSI ${num(c.rsi, 0)}, ${c.price > c.sma200 ? "über" : "unter"} der 200-Tage-Linie (${usd(c.sma200)}).`, zones: `Support ${c.levels.sup.map(x => usd(x.p, DP(k))).join(" / ") || "–"} · Widerstand ${c.levels.res.map(x => usd(x.p, DP(k))).join(" / ") || "–"}`, plan: bias === "bullish" ? "Rücksetzer an Supports sind im Aufwärtstrend die besseren Einstiege als Ausbrüche." : bias === "bearish" ? "Trend negativ: Geduld, Staffelkäufe erst an starken Supports oder nach Rückeroberung der 50-Tage-Linie." : "Seitwärts-Regime: an den Rändern der Range agieren, nicht in der Mitte." };
  });
  return {
    title: `Desk-Score ${s.regime?.score} – ${s.regime?.label}: BTC ${pct(b.ch24h)} in 24h`,
    summary: `BTC notiert bei ${usd(b.price)}. Fear & Greed ${s.fng?.value ?? "–"}, Stablecoin-Angebot 30T ${pct(s.stables?.ch30d)}, Nasdaq ${pct(s.macro.NDX?.chDay)}.`,
    drivers: (news?.items || []).slice(0, 4).map(n => ({ t: n.title, why: `${n.src}${n.n > 1 ? ` + ${n.n - 1} weitere Quellen` : ""} · ${n.tags.join(", ") || "Nachricht"}` })),
    coins, macro: `Nasdaq 100 ${pct(s.macro.NDX?.chDay)}, DXY ${pct(s.macro.DXY?.chDay)}, US10Y ${num(s.macro.US10Y?.price, 2)}%, VIX ${num(s.macro.VIX?.price, 1)}.`,
    liquidity: s.stables ? `Stablecoins: ${big(s.stables.total)} $ (7T ${pct(s.stables.ch7d, 2)}, 30T ${pct(s.stables.ch30d, 2)}).` : "",
    calendar: upcoming(cal, kind === "week" ? 170 : 36).filter(e => e.impact === "High").slice(0, 6).map(e => ({ when: deTime(e.t), event: `${e.cc} ${e.title}`, why: e.why })),
    radar: (s.cg?.trending || []).slice(0, 3).map(t => ({ sym: t.sym, why: "Trending bei CoinGecko (Suchinteresse)", risk: "hoch" })),
    risks: [], playbook: "Die KI-Analyse ist gerade nicht aktiv; dieses Briefing stammt aus dem Regelwerk.",
  };
}
export function briefHTML(b) {
  const icon = { bullish: "🟢", neutral: "⚪️", bearish: "🔴" };
  const kindL = ({ morning: "Morgen-Briefing", preopen: "Pre-Market USA", close: "US-Close", week: "Wochenausblick", now: "Lagebild" }[b.kind] || "Briefing") + (b.by === "claude" ? " · Claude" : "");
  let h = `<b>${esc(kindL)} · Desk-Score ${b.score ?? "–"} (${esc(b.regime || "")})</b>\n<b>${esc(b.title)}</b>\n\n${esc(b.summary || "")}`;
  if (b.drivers?.length) h += `\n\n<b>Treiber</b>\n` + b.drivers.map(d => `• <b>${esc(d.t)}</b>: ${esc(d.why)}`).join("\n");
  if (b.coins?.length) h += `\n\n<b>Majors</b>\n` + b.coins.map(c => `${icon[c.bias] || "•"} <b>${esc(c.sym)}</b>: ${esc(c.view)}\n   <i>${esc(c.zones || "")}</i>\n   ${esc(c.plan || "")}`).join("\n");
  if (b.macro || b.liquidity) h += `\n\n<b>Makro & Liquidität</b>\n${esc(b.macro || "")} ${esc(b.liquidity || "")}`;
  if (b.calendar?.length) h += `\n\n<b>Termine</b>\n` + b.calendar.map(c => `• <b>${esc(c.when)}</b> ${esc(c.event)}: ${esc(c.why)}`).join("\n");
  if (b.radar?.length) h += `\n\n<b>Radar</b> <i>(spekulativ)</i>\n` + b.radar.map(r => `• <b>${esc(r.sym)}</b> (Risiko ${esc(r.risk)}): ${esc(r.why)}`).join("\n");
  if (b.risks?.length) h += `\n\n<b>Risiken</b>\n` + b.risks.map(r => `• ${esc(r)}`).join("\n");
  if (b.playbook) h += `\n\n<b>Desk-Fazit</b>\n${esc(b.playbook)}`;
  return h + FOOT;
}

// ---------- why did it move ----------
export async function explainMove(sym = "BTC", window = "24h") {
  const { snap, news } = await current(10);
  const c = snap.coins[sym] || snap.coins.BTC;
  const hist = (await kget("history", [])).slice(-36).map(h => `${new Date(h.ts).toISOString().slice(11, 16)}Z ${h.p[sym]?.toFixed(DP(sym))}`).join(", ");
  const relevant = (news.items || []).filter(n => n.coins.includes(sym) || n.cat === "macro" || n.tags.some(t => ["Fed", "Makro", "Politik", "Derivate", "Hack", "Systemrisiko", "ETF"].includes(t))).slice(0, 16);
  const txt = await ask(`Erkläre, WARUM sich ${sym} zuletzt so bewegt hat (Fokus ${window}). Ordne die Ursachen nach Gewicht: (1) Makro/US-Märkte/Dollar/Renditen, (2) Nachrichten-Katalysatoren, (3) Positionierung/Derivate (Funding, OI, Liquidationen), (4) Technik (Levels, Volumen). Wenn keine klare Ursache erkennbar ist, sag das ehrlich (z. B. dünne Liquidität, technische Bewegung).
Danach: "Was jetzt zählt", 2–3 Punkte mit konkreten Levels.
Max. 170 Wörter. Format: Fließtext und kurze Aufzählung mit "•".

DATEN:
${marketContext(snap)}
${sym}-Verlauf (10-Min-Raster): ${hist}

RELEVANTE NACHRICHTEN:
${relevant.map((n, i) => `${i + 1}. [${n.src}, vor ${Math.round((Date.now() - n.ts) / 6e4)} Min] ${n.title}`).join("\n")}`, { tier: "fast", max: 700 });
  if (txt) return txt;
  const d = snap.deriv?.[sym] || {};
  const lines = [`${sym} ${pct(c.ch1h, 2)} (1h), ${pct(c.ch24h)} (24h) bei ${usd(c.price, DP(sym))}.`];
  if (snap.macro.NDX?.chDay != null) lines.push(`US-Kontext: Nasdaq 100 ${pct(snap.macro.NDX.chDay)}, DXY ${pct(snap.macro.DXY?.chDay)}.`);
  if (d.fundingAnn != null) lines.push(`Derivate: Funding ${num(d.fundingAnn, 0)}% p.a., Open Interest ${big(d.oiUsd)} $.`);
  if (c.volRatio) lines.push(`Volumen der letzten 3h: ${num(c.volRatio, 1)}× Durchschnitt${c.volRatio > 1.8 ? ", die Bewegung ist breit getragen" : ""}.`);
  if (relevant[0]) lines.push(`Wahrscheinlichste Schlagzeile: „${relevant[0].title}“ (${relevant[0].src}).`);
  return lines.join("\n");
}

// ---------- alerts engine ----------
async function cooldownOk(key, minutes) {
  const cd = await kget("cooldowns", {});
  if (cd[key] && Date.now() - cd[key] < minutes * 60e3) return false;
  cd[key] = Date.now();
  for (const k of Object.keys(cd)) if (Date.now() - cd[k] > 3 * 864e5) delete cd[k];
  await kset("cooldowns", cd);
  return true;
}
const ago = (hist, min) => { const t = Date.now() - min * 60e3; let best = null; for (const h of hist) if (!best || Math.abs(h.ts - t) < Math.abs(best.ts - t)) best = h; return best && Math.abs(best.ts - t) < 20 * 60e3 ? best : null; };

export async function runAlerts({ snap, news, cal, history }) {
  const S = await getSettings();
  const out = [];
  const B = berlin(), today = B.date;
  const night = B.h >= 23 || B.h < 7;
  const h60 = ago(history, 60);

  for (const sym of CORE) {
    const c = snap.coins[sym]; if (!c) continue;
    // 60-min impulse
    if (S.alerts.moves && h60?.p?.[sym]) {
      const m = (c.price / h60.p[sym] - 1) * 100, th = S.moveThreshold[sym] || 3;
      if (Math.abs(m) >= th && await cooldownOk(`move:${sym}:${m > 0 ? "up" : "dn"}`, 90))
        out.push({ type: "move", sym, crit: Math.abs(m) >= th * 1.8, title: `${sym} ${pct(m)} in 60 Min`, line: `${usd(c.price, DP(sym))} · 24h ${pct(c.ch24h)}`, explain: true });
    }
    // 24h extremes
    const big24 = sym === "BTC" ? 6 : 9;
    if (S.alerts.moves && Math.abs(c.ch24h) >= big24 && await cooldownOk(`d24:${sym}:${c.ch24h > 0 ? "u" : "d"}:${today}`, 1440))
      out.push({ type: "move", sym, crit: true, title: `${sym} ${pct(c.ch24h)} in 24h`, line: `${usd(c.price, DP(sym))}`, explain: true });
    // structural levels
    if (h60?.p?.[sym] && c.sma200) {
      const prev = h60.p[sym];
      if ((prev < c.sma200) !== (c.price < c.sma200) && await cooldownOk(`sma200:${sym}`, 720))
        out.push({ type: "level", sym, crit: sym === "BTC", title: `${sym} ${c.price > c.sma200 ? "erobert" : "verliert"} die 200-Tage-Linie`, line: `${usd(c.price, DP(sym))} vs. SMA200 ${usd(c.sma200, DP(sym))}. Für viele institutionelle Modelle ist das die Trendgrenze.` });
      if (c.price > c.hi90 * 0.999 && prev < c.hi90 && await cooldownOk(`hi90:${sym}`, 720))
        out.push({ type: "level", sym, title: `${sym} auf 90-Tage-Hoch`, line: `${usd(c.price, DP(sym))}. Ausbruch aus der Range, Momentum-Käufer kommen hinzu.` });
      if (c.price < c.lo90 * 1.001 && prev > c.lo90 && await cooldownOk(`lo90:${sym}`, 720))
        out.push({ type: "level", sym, crit: true, title: `${sym} auf 90-Tage-Tief`, line: `${usd(c.price, DP(sym))}. Range nach unten verlassen, Stops darunter werden ausgelöst.` });
    }
    // derivatives
    const d = snap.deriv?.[sym];
    if (S.alerts.derivatives && d) {
      const lim = sym === "BTC" ? 40 : 60;
      if (Math.abs(d.fundingAnn) >= lim && await cooldownOk(`fund:${sym}:${d.fundingAnn > 0 ? "p" : "n"}`, 720))
        out.push({ type: "deriv", sym, title: `${sym}: Funding extrem (${num(d.fundingAnn, 0)}% p.a.)`, line: d.fundingAnn > 0 ? "Long-Seite überhebelt. Erhöhtes Risiko eines Long-Squeeze nach unten. Für Spot-Käufe eher Geduld." : "Shorts zahlen viel. Ein Short-Squeeze nach oben wird wahrscheinlicher." });
      const oi1 = h60?.oi?.[sym];
      if (oi1) {
        const oc = (d.oiUsd / oi1 - 1) * 100;
        if (Math.abs(oc) >= 6 && await cooldownOk(`oi:${sym}:${oc > 0 ? "u" : "d"}`, 180))
          out.push({ type: "deriv", sym, title: `${sym} Open Interest ${pct(oc)} in 60 Min`, line: oc > 0 ? "Schneller Aufbau gehebelter Positionen. Die nächste Bewegung dürfte heftig werden." : "Deleveraging: Positionen werden zwangsweise geschlossen. Danach ist der Markt oft gesünder." });
      }
    }
    // user price alerts
    for (const pa of S.priceAlerts.filter(p => p.sym === sym)) {
      const hit = pa.dir === "above" ? c.price >= pa.price : c.price <= pa.price;
      if (hit && await cooldownOk(`pa:${sym}:${pa.price}`, 240))
        out.push({ type: "price", sym, crit: true, title: `Preisalarm: ${sym} ${pa.dir === "above" ? "über" : "unter"} ${usd(pa.price, DP(sym))}`, line: `Aktuell ${usd(c.price, DP(sym))}` });
    }
  }
  // US markets
  const M = snap.macro || {};
  if (S.alerts.macro) {
    const nd = M.NDX;
    if (nd?.state === "REGULAR" && nd.ch1h != null && Math.abs(nd.ch1h) >= 1 && await cooldownOk(`ndx1h:${nd.ch1h > 0 ? "u" : "d"}`, 180))
      out.push({ type: "macro", title: `Nasdaq 100 ${pct(nd.ch1h)} in 60 Min`, line: `Tagesbilanz ${pct(nd.chDay)}. Krypto handelt aktuell eng mit Tech, achte auf den Spillover.`, explain: true, sym: "BTC" });
    if (nd?.chDay != null && Math.abs(nd.chDay) >= 2 && await cooldownOk(`ndxd:${nd.chDay > 0 ? "u" : "d"}:${today}`, 1440))
      out.push({ type: "macro", crit: true, title: `Nasdaq 100 ${pct(nd.chDay)} heute`, line: `VIX ${num(M.VIX?.price, 1)}, DXY ${pct(M.DXY?.chDay)}.` });
    if (M.VIX?.price >= 25 && M.VIX.chDay >= 12 && await cooldownOk(`vix:${today}`, 1440))
      out.push({ type: "macro", crit: true, title: `Angstbarometer VIX springt auf ${num(M.VIX.price, 1)} (${pct(M.VIX.chDay)})`, line: "Risk-Off an der Wall Street. Krypto verliert in solchen Phasen meist kurzfristig mit." });
    if (M.US10Y?.chDay != null && Math.abs(M.US10Y.chDay) >= 2.5 && await cooldownOk(`y10:${today}`, 1440))
      out.push({ type: "macro", title: `US-10J-Rendite bewegt sich stark: ${num(M.US10Y.price, 2)}%`, line: `${pct(M.US10Y.chDay)} heute. Steigende Renditen entziehen spekulativen Assets Liquidität.` });
    if (M.DXY?.chDay != null && Math.abs(M.DXY.chDay) >= 0.8 && await cooldownOk(`dxy:${today}`, 1440))
      out.push({ type: "macro", title: `US-Dollar-Index ${pct(M.DXY.chDay)}`, line: "Starke Dollar-Bewegung. Ein schwacher Dollar ist historisch Rückenwind für BTC." });
  }
  // sentiment
  if (S.alerts.sentiment && snap.fng) {
    const v = snap.fng.value;
    if ((v <= 15 || v >= 85) && await cooldownOk(`fng:${v <= 15 ? "f" : "g"}:${today}`, 1440))
      out.push({ type: "sentiment", title: `Fear & Greed bei ${v}: ${v <= 15 ? "extreme Angst" : "extreme Gier"}`, line: v <= 15 ? "Historisch eine der besseren Zonen für gestaffelte Spot-Käufe, nicht aber für Market-Timing." : "Euphorie. In solchen Phasen eher Gewinne sichern als neues Kapital nachschieben." });
  }
  // calendar heads-up
  if (S.alerts.calendar) for (const e of (cal || []).filter(e => e.impact === "High" && e.t - Date.now() > 0 && e.t - Date.now() < 35 * 60e3)) {
    if (await cooldownOk(`cal:${e.id}`, 10080))
      out.push({ type: "calendar", title: `In ${Math.round((e.t - Date.now()) / 6e4)} Min: ${e.cc} ${e.title}`, line: `Prognose ${e.forecast ?? "–"} · vorher ${e.previous ?? "–"}\n${e.why}` });
  }
  // breaking news (rule score + optional AI triage)
  if (S.alerts.news) {
    const sent = await kget("newsSent", {});
    const cands = (news.items || []).filter(n => !sent[n.id] && Date.now() - n.ts < 3 * 3600e3 && (n.score >= 9 || (n.score >= 6.5 && n.tags.some(t => ["Hack", "Systemrisiko", "Fed", "Staaten"].includes(t))))).slice(0, 6);
    if (cands.length) {
      cands.forEach(n => sent[n.id] = Date.now());
      for (const k of Object.keys(sent)) if (Date.now() - sent[k] > 3 * 864e5) delete sent[k];
      await kset("newsSent", sent);
      const tri = await askJSON(`Triage für einen institutionellen Krypto-Desk. Welche dieser Meldungen sind wirklich marktbewegend für BTC, SOL, ETH, Krypto insgesamt oder die US-Märkte und rechtfertigen eine Push-Nachricht? Streng sein: lieber 0 als Rauschen.
${cands.map((n, i) => `${i}. [${n.src}, ${n.n} Quellen] ${n.title}`).join("\n")}
JSON: {"items":[{"i":0,"push":true,"why":"1 Satz: warum relevant und wahrscheinliche Wirkung","coins":["BTC"]}]}`, { tier: "fast", max: 500 });
      const cntKey = "newsCount:" + today; let cnt = await kget(cntKey, 0);
      for (let i = 0; i < cands.length && cnt < 12; i++) {
        const n = cands[i], t = tri?.items?.find(x => x.i === i);
        if (tri && !t?.push) continue;
        if (!tri && n.score < 10) continue;
        cnt++;
        out.push({ type: "news", crit: n.tags.some(t => ["Hack", "Systemrisiko"].includes(t)), title: n.title, line: `${t?.why ? t.why + "\n" : ""}<i>${n.srcs.slice(0, 3).join(" · ")}${n.n > 3 ? ` +${n.n - 3}` : ""}</i>`, link: n.link, coins: t?.coins || n.coins, raw: true });
      }
      await kset(cntKey, cnt);
    }
  }
  // deliver
  const log = await kget("alerts", []);
  for (const a of out) {
    if (S.quiet && night && !a.crit) { a.muted = true; }
    let body = a.raw ? a.line : esc(a.line);
    if (a.explain) {
      const why = await explainMove(a.sym || "BTC", "letzte 60 Minuten");
      if (why) { a.why = why; body += `\n\n<b>Warum?</b>\n${esc(why)}`; }
    }
    const sev = a.crit ? "🔴" : a.type === "calendar" ? "🗓" : a.type === "news" ? "📰" : "🟡";
    const html = `${sev} <b>${esc(a.title)}</b>\n${body}`;
    const buttons = [[...(a.sym ? [{ text: `Warum genau? (${a.sym})`, callback_data: `why:${a.sym}` }] : []), ...(a.link ? [{ text: "Quelle öffnen", url: a.link }] : [{ text: "Desk öffnen", url: SITE }])]];
    if (!a.muted) await tgSend(html, { buttons, silent: !a.crit && night, crit: a.crit, link: a.link, tags: a.crit ? "rotating_light" : a.type === "calendar" ? "calendar" : a.type === "news" ? "newspaper" : "chart_with_upwards_trend" });
    log.unshift({ ts: Date.now(), type: a.type, sym: a.sym || null, crit: !!a.crit, title: a.title, line: a.raw ? a.line.replace(/<[^>]+>/g, "") : a.line, why: a.why || null, link: a.link || null, muted: !!a.muted });
  }
  if (out.length) await kset("alerts", log.slice(0, 80));
  return out.length;
}

// ---------- bot texts ----------
export function marketHTML(s) {
  const L = [`<b>Markt · ${deTime(s.ts)}</b>  ·  Desk-Score <b>${s.regime?.score}</b> (${esc(s.regime?.label || "")})`];
  for (const k of CORE) { const c = s.coins[k]; if (c) L.push(`<b>${k}</b> ${usd(c.price, DP(k))}  ${pct(c.ch1h, 2)} 1h · ${pct(c.ch24h)} 24h · ${pct(c.ch7d)} 7T`); }
  const M = s.macro;
  L.push(`\n<b>USA</b> NDX ${pct(M.NDX?.chDay)} · S&P ${pct(M.SPX?.chDay)} · NQ-Fut ${pct(M.NQ?.chDay)}\nDXY ${num(M.DXY?.price, 2)} (${pct(M.DXY?.chDay)}) · US10Y ${num(M.US10Y?.price, 2)}% · VIX ${num(M.VIX?.price, 1)} · Gold ${pct(M.GOLD?.chDay)}`);
  L.push(`\n<b>Liquidität & Sentiment</b>\nStablecoins ${big(s.stables?.total)} $ (30T ${pct(s.stables?.ch30d, 2)}) · F&G ${s.fng?.value ?? "–"} (${esc(s.fng?.label || "")}) · BTC-Dominanz ${num(s.cg?.global?.btcDom, 1)}%`);
  const d = s.deriv || {};
  L.push(`<b>Derivate</b> Funding BTC ${num(d.BTC?.fundingAnn, 0)}% · ETH ${num(d.ETH?.fundingAnn, 0)}% · SOL ${num(d.SOL?.fundingAnn, 0)}% p.a.`);
  return L.join("\n");
}
export function coinHTML(s, k) {
  const c = s.coins[k], d = s.deriv?.[k] || {};
  if (!c) return "Keine Daten.";
  return `<b>${k} ${usd(c.price, DP(k))}</b>\n1h ${pct(c.ch1h, 2)} · 24h ${pct(c.ch24h)} · 7T ${pct(c.ch7d)} · 30T ${pct(c.ch30d)}\n24h-Range ${usd(c.lo24, DP(k))} – ${usd(c.hi24, DP(k))}\n\n<b>Struktur</b>\nSMA50 ${usd(c.sma50, DP(k))} · SMA200 ${usd(c.sma200, DP(k))} · RSI(D) ${num(c.rsi, 0)} · RSI(4h) ${num(c.rsi4h, 0)}\nATR(D) ${usd(c.atr, DP(k))} · Vola 30T ${num(c.rv30, 0)}% · ATH ${pct(c.athCh)}\n\n<b>Zonen</b>\nWiderstand: ${c.levels.res.map(x => usd(x.p, DP(k))).join(" · ") || "–"}\nSupport: ${c.levels.sup.map(x => usd(x.p, DP(k))).join(" · ") || "–"}\n\n<b>Derivate</b>\nFunding ${num(d.fundingAnn, 1)}% p.a. · OI ${big(d.oiUsd)} $`;
}
export function calendarHTML(cal, hours = 170) {
  const ev = upcoming(cal, hours).filter(e => e.impact === "High" || (e.cc === "USD" && /cpi|pce|payroll|fomc|powell|gdp|jobless|retail/i.test(e.title)));
  if (!ev.length) return "Keine Top-Termine in den nächsten Tagen.";
  return `<b>Wirtschaftskalender</b>\n\n` + ev.slice(0, 14).map(e => `<b>${deTime(e.t)}</b> · ${e.cc} ${esc(e.title)}${e.impact === "High" ? " 🔴" : ""}\n<i>Prognose ${esc(e.forecast ?? "–")} · vorher ${esc(e.previous ?? "–")}</i>\n${esc(e.why)}`).join("\n\n");
}
export function newsHTML(news, n = 8) {
  return `<b>Top-News (nach Relevanz)</b>\n\n` + (news.items || []).slice(0, n).map((x, i) => `${i + 1}. <a href="${esc(x.link)}">${esc(x.title)}</a>\n<i>${esc(x.src)}${x.n > 1 ? ` +${x.n - 1}` : ""} · vor ${Math.max(1, Math.round((Date.now() - x.ts) / 6e4))} Min${x.tags.length ? " · " + esc(x.tags.join(", ")) : ""}</i>`).join("\n\n");
}
export async function radar() {
  const { snap, news } = await current(15);
  const r = await askJSON(`Erstelle ein "Radar" spekulativer Chancen außerhalb von BTC/ETH/SOL: 3–5 Coins mit erhöhtem Potenzial wegen konkreter Nachrichten, Gerüchte, Katalysatoren (Listings, Upgrades, ETF-Filings, Partnerschaften) oder auffälliger Daten (Trending, relative Stärke). Gerüchte klar als Gerücht markieren. Pro Coin: Anlass, warum es zählen könnte, was es invalidiert, Risiko.
DATEN:
${marketContext(snap)}
NACHRICHTEN:
${newsContext(news, 30)}
JSON: {"items":[{"sym":"","catalyst":"","thesis":"","invalid":"","risk":"mittel|hoch|sehr hoch","rumor":false}],"note":"1 Satz Einordnung"}`, { tier: "fast", max: 900 });
  if (r) { await kset("radar", { ts: Date.now(), ...r }); return r; }
  return { items: (snap.cg?.trending || []).slice(0, 5).map(t => ({ sym: t.sym, catalyst: "Trending (Suchinteresse CoinGecko)", thesis: t.ch24h != null ? `24h ${pct(t.ch24h)}` : "", invalid: "", risk: "hoch" })), note: "Regelbasiert, da die KI nicht aktiv ist." };
}
export function radarHTML(r) {
  return `<b>Radar</b> <i>(spekulativ, hohes Risiko)</i>\n\n` + (r.items || []).map(x => `<b>${esc(x.sym)}</b>${x.rumor ? " · <i>Gerücht</i>" : ""} · Risiko ${esc(x.risk)}\nAnlass: ${esc(x.catalyst)}\n${esc(x.thesis)}${x.invalid ? `\n<i>Invalidierung: ${esc(x.invalid)}</i>` : ""}`).join("\n\n") + (r.note ? `\n\n${esc(r.note)}` : "") + FOOT;
}
export async function answer(q) {
  const { snap, news, cal } = await current(15);
  const t = await ask(`Frage des Nutzers: ${q}\n\nBeantworte sie als Chief Strategist, knapp (max. 180 Wörter), mit den Live-Daten unten. Wenn die Frage außerhalb der Daten liegt, nutze dein Wissen, kennzeichne Unsicherheit und erfinde keine aktuellen Zahlen.\n\nDATEN:\n${marketContext(snap)}\n\nNACHRICHTEN:\n${newsContext(news, 15)}\n\nKALENDER:\n${calCtx(cal, 72)}`, { tier: "fast", max: 800 });
  return t || "Die KI-Analyse ist gerade nicht verfügbar (deaktiviert, Tageslimit erreicht oder Gateway noch nicht aktiv). Die Befehle /markt, /btc, /kalender und /news funktionieren trotzdem.";
}
