// News engine: pulls ~25 feeds, clusters duplicate stories across outlets, scores by impact.
import { XMLParser } from "fast-xml-parser";
import { http, safe, kget, kset } from "./util.mjs";

const G = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
export const FEEDS = [
  // crypto
  ["CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", 3, "crypto"],
  ["The Block", "https://www.theblock.co/rss.xml", 3, "crypto"],
  ["Blockworks", "https://blockworks.co/feed", 2, "crypto"],
  ["Cointelegraph", "https://cointelegraph.com/rss", 2, "crypto"],
  ["Decrypt", "https://decrypt.co/feed", 2, "crypto"],
  ["DL News", "https://www.dlnews.com/arc/outboundfeeds/rss/", 2, "crypto"],
  ["Bitcoin Magazine", "https://bitcoinmagazine.com/.rss/full/", 2, "crypto"],
  ["CryptoSlate", "https://cryptoslate.com/feed/", 1, "crypto"],
  ["Bitcoin.com", "https://news.bitcoin.com/feed/", 1, "crypto"],
  ["The Defiant", "https://thedefiant.io/api/feed", 1, "crypto"],
  ["Bitcoinist", "https://bitcoinist.com/feed/", 1, "crypto"],
  ["U.Today", "https://u.today/rss", 1, "crypto"],
  ["Google News · Bitcoin", G("bitcoin when:1d"), 2, "crypto"],
  ["Google News · Solana", G("solana when:1d"), 2, "crypto"],
  ["Google News · Krypto-Regulierung", G("(SEC OR CFTC OR Congress) crypto when:1d"), 2, "crypto"],
  ["Google News · ETF", G("bitcoin ETF flows when:1d"), 2, "crypto"],
  // macro & markets
  ["Federal Reserve", "https://www.federalreserve.gov/feeds/press_all.xml", 3, "macro"],
  ["SEC", "https://www.sec.gov/news/pressreleases.rss", 3, "macro"],
  ["Bloomberg Markets", "https://feeds.bloomberg.com/markets/news.rss", 3, "macro"],
  ["CNBC Markets", "https://www.cnbc.com/id/15839069/device/rss/rss.html", 2, "macro"],
  ["CNBC Economy", "https://www.cnbc.com/id/20910258/device/rss/rss.html", 2, "macro"],
  ["MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories", 2, "macro"],
  ["Google News · Fed", G("Federal Reserve Powell rates when:1d"), 2, "macro"],
  ["Google News · Wall Street", G("Nasdaq stocks Wall Street when:1d"), 2, "macro"],
];

const KW = [
  [/\b(hack(ed)?|exploit(ed)?|drain(ed)?|stolen|breach)\b/i, 5, "Hack"],
  [/\b(bankrupt|insolven|halts? withdrawals|collapse|depeg)/i, 5, "Systemrisiko"],
  [/\b(etf)\b.*\b(approv|reject|launch|record|inflow|outflow|filing)/i, 4, "ETF"],
  [/\b(fomc|powell|rate (cut|hike)|fed (chair|minutes|decision)|interest rates?)\b/i, 4, "Fed"],
  [/\b(cpi|inflation|pce|payrolls|jobs report|unemployment|gdp|recession)\b/i, 3.5, "Makro"],
  [/\b(tariff|sanction|trade war|white house|executive order|trump)\b/i, 3, "Politik"],
  [/\b(sec|cftc|doj|treasury|congress|senate|stablecoin (bill|law)|market structure|clarity act|genius act|mica)\b/i, 3, "Regulierung"],
  [/\b(strategic (bitcoin )?reserve|nation(al)? reserve|sovereign)\b/i, 4, "Staaten"],
  [/\b(blackrock|fidelity|vanguard|jpmorgan|goldman|morgan stanley|citadel)\b/i, 2.5, "Institutionen"],
  [/\b(microstrategy|strategy (buys|acquires|adds)|saylor|metaplanet|treasury compan)/i, 2.5, "Corporate-Käufe"],
  [/\b(liquidat|short squeeze|leverage|open interest|funding)\b/i, 2.5, "Derivate"],
  [/\b(all-time high|record high|ath\b|crash|plunge|tumble|surge|soar|rally|sell-?off)\b/i, 2, "Kursbewegung"],
  [/\b(listing|lists|delist|airdrop|mainnet|upgrade|hard fork|unlock)\b/i, 2, "Katalysator"],
  [/\b(nvidia|apple|microsoft|tesla|earnings|nasdaq|s&p 500)\b/i, 1.5, "Aktien"],
  [/\b(whale|mt\.? ?gox|government (wallet|transfers)|moves? \$?\d+[\d,.]* ?(btc|bitcoin))/i, 2.5, "On-Chain"],
];
const NOISE = /\b(price prediction|could (reach|hit|soar)|analyst says|here'?s why|top \d+|best crypto|presale|meme coin to buy|sponsored|you should|\d+x potential|millionaire)\b/i;
export const COIN_TAGS = [
  ["BTC", /\b(bitcoin|btc)\b/i], ["ETH", /\b(ethereum|ether|eth)\b/i], ["SOL", /\b(solana|sol)\b/i], ["XRP", /\b(xrp|ripple)\b/i],
  ["BNB", /\b(bnb|binance coin)\b/i], ["DOGE", /\b(dogecoin|doge)\b/i], ["LINK", /\b(chainlink)\b/i], ["SUI", /\bsui\b/i],
  ["HYPE", /\b(hyperliquid|hype)\b/i], ["AVAX", /\b(avalanche|avax)\b/i], ["ADA", /\b(cardano)\b/i], ["TON", /\b(toncoin|ton)\b/i],
];
const STOP = new Set("the a an of to in on for and or is are was be by with as at from its it this that after amid over into new says will has have up down more than".split(" "));
const words = t => new Set(t.toLowerCase().replace(/[^a-z0-9$ ]/g, " ").split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
const jacc = (a, b) => { let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i || 1); };

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" });
async function feed([name, url, tier, cat]) {
  const xml = await http(url, { text: true, ms: 6500 });
  const d = parser.parse(xml);
  const items = d.rss?.channel?.item || d.feed?.entry || d["rdf:RDF"]?.item || [];
  return (Array.isArray(items) ? items : [items]).slice(0, 25).map(it => {
    let title = (typeof it.title === "object" ? it.title["#text"] : it.title) || "";
    let src = name;
    if (name.startsWith("Google News")) { const m = title.match(/^(.*) - ([^-]+)$/); if (m) { title = m[1]; src = m[2].trim(); } }
    const link = typeof it.link === "object" ? (it.link.href || it.link["#text"]) : it.link;
    const ts = Date.parse(it.pubDate || it.published || it.updated || it["dc:date"] || "") || Date.now();
    return { title: String(title).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#8217;|&#039;/g, "'").replace(/&quot;/g, '"').trim(), link, ts, src, tier: name.startsWith("Google News") && /reuters|bloomberg|wsj|financial times|cnbc|associated press/i.test(src) ? 3 : tier, cat };
  }).filter(x => x.title && x.link);
}

export async function buildNews() {
  const res = await Promise.all(FEEDS.map(f => safe(feed(f), [])));
  const all = res.flat().filter(x => Date.now() - x.ts < 36 * 3600e3 && x.ts < Date.now() + 3600e3);
  all.sort((a, b) => b.tier - a.tier || b.ts - a.ts);
  const clusters = [];
  for (const it of all) {
    const w = words(it.title);
    const c = clusters.find(c => jacc(c.w, w) >= 0.42);
    if (c) { c.items.push(it); if (!c.srcs.includes(it.src)) c.srcs.push(it.src); c.first = Math.min(c.first, it.ts); }
    else clusters.push({ w, items: [it], srcs: [it.src], first: it.ts });
  }
  const out = clusters.map(c => {
    const lead = c.items.slice().sort((a, b) => b.tier - a.tier)[0];
    const text = c.items.map(i => i.title).join(" | ");
    let s = lead.tier * 1.2; const tags = [];
    for (const [re, w, tag] of KW) if (re.test(text)) { s += w; tags.push(tag); }
    if (NOISE.test(lead.title)) s -= 4;
    s += Math.min(c.srcs.length - 1, 5) * 1.6;
    const ageH = (Date.now() - c.first) / 3600e3;
    const score = s * Math.exp(-ageH / 10);
    const coins = COIN_TAGS.filter(([, re]) => re.test(text)).map(([k]) => k);
    return { id: hash(lead.title), title: lead.title, link: lead.link, src: lead.src, srcs: c.srcs.slice(0, 6), n: c.srcs.length, ts: c.first, cat: lead.cat, tags: [...new Set(tags)].slice(0, 3), coins, score: +score.toFixed(2) };
  }).sort((a, b) => b.score - a.score).slice(0, 60);
  return { ts: Date.now(), feeds: res.filter(r => r.length).length, items: out };
}
export function hash(s) { let h = 0; for (const ch of s.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); }

export function newsContext(news, n = 18) {
  return (news?.items || []).slice(0, n).map((x, i) => `${i + 1}. [${x.src}${x.n > 1 ? ` +${x.n - 1} Quellen` : ""}, vor ${Math.round((Date.now() - x.ts) / 3600e3)}h, Score ${x.score}] ${x.title}`).join("\n");
}
