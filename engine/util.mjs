import fs from "node:fs";
import path from "node:path";

// ---------- storage: one JSON file on the "data" branch, loaded per run ----------
export const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
const FILE = path.join(DATA_DIR, "store.json");
let MEM = null;
function mem() {
  if (!MEM) { try { MEM = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { MEM = {}; } }
  return MEM;
}
export async function kget(key, fallback = null) { const v = mem()[key]; return v === undefined ? fallback : structuredClone(v); }
export async function kset(key, value) { mem()[key] = value; }
export function flush() { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(mem())); }
export function writePublic(name, obj) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(obj)); }

// ---------- http ----------
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
export async function http(url, { ms = 8000, text = false, ...opt } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, {
      ...opt,
      signal: ctl.signal,
      headers: { "user-agent": UA, accept: "application/json, application/rss+xml, text/xml, */*", ...(opt.headers || {}) },
    });
    if (!r.ok) throw new Error(`${r.status} ${url.slice(0, 90)}`);
    return text ? await r.text() : await r.json();
  } finally { clearTimeout(t); }
}
export async function safe(p, fallback = null) {
  try { return await p; } catch (e) { console.log("safe:", e.message); return fallback; }
}

// ---------- settings ----------
export const DEFAULT_SETTINGS = {
  aiMode: "pro",            // off | eco (nur kleines Modell) | pro (großes Modell für Briefings)
  aiDailyCap: 120,
  quiet: false,             // Nachtruhe 23–07 Berlin: nur kritische Alerts
  alerts: { moves: true, news: true, macro: true, calendar: true, derivatives: true, sentiment: true },
  moveThreshold: { BTC: 2.0, ETH: 3.5, SOL: 4.0 },   // % in 60 min
  priceAlerts: [],          // {sym, price, dir:"above"|"below"}
};
export async function getSettings() {
  const s = await kget("settings", {});
  return { ...DEFAULT_SETTINGS, ...s, alerts: { ...DEFAULT_SETTINGS.alerts, ...(s.alerts || {}) }, moveThreshold: { ...DEFAULT_SETTINGS.moveThreshold, ...(s.moveThreshold || {}) } };
}
export async function saveSettings(patch) {
  const cur = await kget("settings", {});
  const next = { ...cur, ...patch };
  await kset("settings", next);
  return next;
}

// ---------- time & formatting ----------
export function berlin(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, wd: p.weekday, date: `${p.year}-${p.month}-${p.day}` };
}
export const deTime = (d) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(d));
export const esc = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function usd(n, dp) {
  if (n == null || !isFinite(n)) return "–";
  const d = dp ?? (n >= 1000 ? 0 : n >= 1 ? 2 : 4);
  return "$" + n.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function big(n) {
  if (n == null || !isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e12) return num(n / 1e12, 2) + " Bio.";
  if (a >= 1e9) return num(n / 1e9, 1) + " Mrd.";
  if (a >= 1e6) return num(n / 1e6, 1) + " Mio.";
  return n.toFixed(0);
}
export const num = (n, dp = 1) => (n == null || !isFinite(n)) ? "–" : n.toLocaleString("de-DE", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const pct = (n, dp = 1) => (n == null || !isFinite(n)) ? "–" : (n > 0 ? "+" : n < 0 ? "−" : "") + num(Math.abs(n), dp) + "%";
export const arrow = (n) => n == null ? "" : n > 0 ? "▲" : n < 0 ? "▼" : "•";
export const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const SITE = process.env.SITE_URL || "https://github.com";
