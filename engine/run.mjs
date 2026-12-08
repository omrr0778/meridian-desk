// One desk cycle (GitHub Actions, every ~10 min): bot inbox → data → alerts → briefings → bot inbox → publish.
import fs from "node:fs";
import path from "node:path";
import { flush, writePublic, berlin, kget, kset, getSettings, DATA_DIR } from "./util.mjs";
import { refresh, runAlerts, makeBrief, briefHTML } from "./desk.mjs";
import { pollOnce } from "./bot.mjs";
import { tgSend, tgConf, ntfyOn, ntfyTopic } from "./tg.mjs";
import { aiUsage } from "./ai.mjs";

const t0 = Date.now();
const step = async (name, fn) => { try { return await fn(); } catch (e) { console.log(`✗ ${name}:`, e.stack || e.message); return null; } };

await step("inbox", pollOnce);
const st = await step("refresh", refresh);
let alerts = 0;
if (st) alerts = await step("alerts", () => runAlerts(st)) || 0;

// fixed briefings (Berlin time), each at most once per day
const b = berlin();
const wk = !["Sat", "Sun"].includes(b.wd);
const kind = b.h === 7 ? "morning" : (b.h === 15 && wk) ? "preopen" : (b.h === 22 && wk) ? "close" : (b.h === 18 && b.wd === "Sun") ? "week" : null;
const sent = await kget("briefSent", {});
if (process.env.FORCE_BRIEF || (kind && sent[kind] !== b.date)) {
  const k = process.env.FORCE_BRIEF || kind;
  await step("brief", async () => {
    const brief = await makeBrief(k);
    await tgSend(briefHTML(brief), { buttons: [[{ text: "Warum bewegt sich BTC?", callback_data: "why:BTC" }]], tags: "brain" });
    sent[k] = b.date; await kset("briefSent", sent);
    if (k === "week") fs.writeFileSync(path.join(DATA_DIR, ".keepalive"), b.date);
    console.log("brief", k, brief.ai ? "KI" : "Regelwerk");
  });
}

await step("inbox2", pollOnce);
if (ntfyOn() && !(await kget("ntfyHello"))) await step("hello", async () => {
  const { ntfySend } = await import("./tg.mjs");
  if (await ntfySend(`Meridian ist live\nAb jetzt bekommst du hier automatisch Briefings (07:05, 15:05, 22:05 Uhr, So 18:05) und Alerts, sobald etwas wirklich zählt. Tippe auf eine Nachricht, um den Desk zu öffnen.`, { tags: "satellite" })) await kset("ntfyHello", Date.now());
});

// publish the app's state (public)
await step("publish", async () => {
  const [snap, news, brief, briefs, alertLog, radar, settings, tg, ai] = await Promise.all([
    kget("snap"), kget("news"), kget("brief"), kget("briefs", []), kget("alerts", []), kget("radar"), getSettings(), tgConf(), aiUsage(),
  ]);
  writePublic("state.json", {
    ts: Date.now(), snap, cal: st?.cal || [], brief, briefs, radar,
    news: { ts: news?.ts, feeds: news?.feeds, items: (news?.items || []).slice(0, 40) },
    alerts: alertLog.slice(0, 40),
    settings: { ...settings, priceAlerts: settings.priceAlerts },
    ai, tg: { connected: !!tg.token, bot: tg.bot, chat: !!tg.chat }, push: { ntfy: ntfyOn(), topic: ntfyTopic() },
    run: { took: Date.now() - t0, alerts },
  });
});
flush();
console.log(`cycle done in ${Date.now() - t0} ms, ${alerts} alerts`);
