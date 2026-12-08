// Telegram bot brain: commands, buttons, free-text questions. Only the owner chat is served.
import { esc, getSettings, saveSettings, usd, SITE } from "./util.mjs";
import { tgConf, tgSaveConf, tgApi, tgSend, MENU } from "./tg.mjs";
import { current, makeBrief, briefHTML, explainMove, marketHTML, coinHTML, calendarHTML, newsHTML, radar, radarHTML, answer } from "./desk.mjs";

const HELP = `<b>Meridian Desk · Befehle</b>
/markt – Lagebild in 10 Sekunden
/btc /eth /sol – Struktur, Zonen, Derivate
/warum [coin] – warum sich der Kurs bewegt
/brief – Briefing jetzt erstellen
/kalender – wichtige Termine und warum sie zählen
/news – Top-Meldungen nach Relevanz
/radar – spekulative Chancen mit Katalysator
/alarm BTC 100000 – eigener Preisalarm (/alarme zeigt alle, /alarm weg 1 löscht)
/ruhe – Nachtruhe 23–07 an/aus (nur Kritisches)
/aus news · /an news – Alert-Kategorien schalten (moves, news, macro, calendar, derivatives, sentiment)
/schwelle BTC 2,5 – ab welcher 60-Min.-Bewegung ein Alert kommt
/ki pro|eco|aus – Tiefe der KI-Analyse
/status – was der Desk gerade überwacht

Oder schreib einfach eine Frage, z. B. „Wie gefährlich ist der CPI morgen für SOL?“\n\n<i>Der Desk arbeitet in Takten von rund 10 Minuten. Antworten auf Befehle kommen im nächsten Takt.</i>`;

export async function handleUpdate(u) {
  const conf = await tgConf();
  if (u.callback_query) {
    const cq = u.callback_query;
    if (String(cq.message?.chat?.id) !== String(conf.chat)) return;
    await tgApi("answerCallbackQuery", { callback_query_id: cq.id, text: "Analysiere …" }).catch(() => {});
    const [cmd, arg] = (cq.data || "").split(":");
    if (cmd === "why") return tgSend(`<b>Warum bewegt sich ${esc(arg)}?</b>\n\n${esc(await explainMove(arg))}`);
    if (cmd === "brief") return tgSend(briefHTML(await makeBrief(arg || "now")));
    return;
  }
  const m = u.message || u.edited_message; if (!m?.text) return;
  const chat = String(m.chat.id), text = m.text.trim();
  if (!conf.chat) {
    if (!/^\/start/.test(text)) return tgApi("sendMessage", { chat_id: chat, text: "Sende /start, um diesen Bot mit deinem Desk zu verbinden." });
    await tgSaveConf({ chat, user: m.from?.first_name || "" });
    await tgApi("setMyCommands", { commands: [
      { command: "markt", description: "Lagebild jetzt" }, { command: "brief", description: "Briefing erstellen" },
      { command: "warum", description: "Warum bewegt sich BTC?" }, { command: "btc", description: "Bitcoin-Struktur" },
      { command: "sol", description: "Solana-Struktur" }, { command: "eth", description: "Ethereum-Struktur" },
      { command: "kalender", description: "Wirtschaftskalender" }, { command: "news", description: "Top-News" },
      { command: "radar", description: "Spekulatives Radar" }, { command: "alarm", description: "Preisalarm setzen" },
      { command: "ruhe", description: "Nachtruhe an/aus" }, { command: "status", description: "Einstellungen" }, { command: "hilfe", description: "Alle Befehle" },
    ] }).catch(() => {});
    await tgApi("sendMessage", { chat_id: chat, parse_mode: "HTML", reply_markup: MENU, text: `<b>Verbunden, ${esc(m.from?.first_name || "")}.</b>\nAb jetzt überwacht Meridian rund um die Uhr Krypto, US-Märkte, Makro und Nachrichten. Du bekommst nur, was zählt.\n\n${HELP}` });
    return;
  }
  if (chat !== String(conf.chat)) return tgApi("sendMessage", { chat_id: chat, text: "Privater Desk." }).catch(() => {});
  await tgApi("sendChatAction", { chat_id: chat, action: "typing" }).catch(() => {});

  const t = text.toLowerCase();
  const cmd = t.startsWith("/") ? t.split(/[\s@]/)[0].slice(1) : ({ "📊 markt": "markt", "🧠 briefing": "brief", "⚡ warum?": "warum", "📅 kalender": "kalender", "📰 top-news": "news", "🎯 radar": "radar" })[t] || null;
  const arg = text.split(/\s+/).slice(1);

  switch (cmd) {
    case "start": case "hilfe": case "help": return tgApi("sendMessage", { chat_id: chat, text: HELP, parse_mode: "HTML", reply_markup: MENU });
    case "markt": { const { snap } = await current(12); return tgSend(marketHTML(snap), { buttons: [[{ text: "Warum bewegt sich BTC?", callback_data: "why:BTC" }, { text: "Briefing", callback_data: "brief:now" }]] }); }
    case "btc": case "eth": case "sol": { const { snap } = await current(12); const k = cmd.toUpperCase(); return tgSend(coinHTML(snap, k), { buttons: [[{ text: `Warum bewegt sich ${k}?`, callback_data: `why:${k}` }, { text: "Chart", url: `${SITE}/#chart-${k}` }]] }); }
    case "warum": { const k = (arg[0] || "BTC").toUpperCase(); return tgSend(`<b>Warum bewegt sich ${esc(k)}?</b>\n\n${esc(await explainMove(["BTC", "ETH", "SOL"].includes(k) ? k : "BTC"))}`); }
    case "brief": case "briefing": return tgSend(briefHTML(await makeBrief(arg[0] === "woche" ? "week" : "now")));
    case "kalender": { const { cal } = await current(30); return tgSend(calendarHTML(cal)); }
    case "news": { const { news } = await current(12); return tgSend(newsHTML(news, 8)); }
    case "radar": return tgSend(radarHTML(await radar()));
    case "ruhe": { const s = await getSettings(); await saveSettings({ quiet: !s.quiet }); return tgSend(!s.quiet ? "Nachtruhe <b>an</b>: Zwischen 23 und 7 Uhr kommen nur kritische Alerts." : "Nachtruhe <b>aus</b>: Alerts kommen rund um die Uhr."); }
    case "an": case "aus": {
      const s = await getSettings(); const k = (arg[0] || "").toLowerCase();
      if (!(k in s.alerts)) return tgSend("Kategorien: moves, news, macro, calendar, derivatives, sentiment. Beispiel: /aus sentiment");
      s.alerts[k] = cmd === "an"; await saveSettings({ alerts: s.alerts });
      return tgSend(`Alerts <b>${esc(k)}</b>: ${cmd === "an" ? "an" : "aus"}.`);
    }
    case "schwelle": {
      const s = await getSettings(); const k = (arg[0] || "").toUpperCase(), v = parseFloat((arg[1] || "").replace(",", "."));
      if (!["BTC", "ETH", "SOL"].includes(k) || !(v > 0.3)) return tgSend("Format: /schwelle BTC 2,5");
      s.moveThreshold[k] = v; await saveSettings({ moveThreshold: s.moveThreshold });
      return tgSend(`Impuls-Alert für ${k} ab ${String(v).replace(".", ",")}% in 60 Minuten.`);
    }
    case "ki": {
      const m = { pro: "pro", eco: "eco", aus: "off", off: "off" }[(arg[0] || "").toLowerCase()];
      if (!m) return tgSend("Format: /ki pro, /ki eco oder /ki aus");
      await saveSettings({ aiMode: m }); return tgSend(`KI-Modus: <b>${m}</b>.`);
    }
    case "status": {
      const s = await getSettings();
      return tgSend(`<b>Status</b>\nAlerts: ${Object.entries(s.alerts).map(([k, v]) => `${k} ${v ? "an" : "aus"}`).join(" · ")}\nNachtruhe: ${s.quiet ? "an" : "aus"} · KI: ${s.aiMode}\nSchwellen 60 Min.: ${Object.entries(s.moveThreshold).map(([k, v]) => `${k} ${v}%`).join(" · ")}\nPreisalarme: ${s.priceAlerts.length}`);
    }
    case "alarme": { const s = await getSettings(); return tgSend(s.priceAlerts.length ? "<b>Preisalarme</b>\n" + s.priceAlerts.map((p, i) => `${i + 1}. ${p.sym} ${p.dir === "above" ? "über" : "unter"} ${usd(p.price)}`).join("\n") : "Keine Preisalarme. Beispiel: /alarm BTC 100000"); }
    case "alarm": {
      const s = await getSettings();
      if (arg[0] === "weg") { const i = +arg[1] - 1; s.priceAlerts.splice(i, 1); await saveSettings({ priceAlerts: s.priceAlerts }); return tgSend("Gelöscht."); }
      const sym = (arg[0] || "").toUpperCase(), price = parseFloat((arg[1] || "").replace(/\./g, "").replace(",", "."));
      if (!["BTC", "ETH", "SOL"].includes(sym) || !isFinite(price)) return tgSend("Format: /alarm BTC 100000");
      const { snap } = await current(15); const now = snap.coins[sym]?.price;
      const dir = price > now ? "above" : "below";
      s.priceAlerts.push({ sym, price, dir }); await saveSettings({ priceAlerts: s.priceAlerts.slice(-20) });
      return tgSend(`Preisalarm gesetzt: <b>${sym} ${dir === "above" ? "über" : "unter"} ${usd(price)}</b> (aktuell ${usd(now)}). Prüfung alle 10 Minuten.`);
    }
    default: return tgSend(esc(await answer(text)));
  }
}

export async function pollOnce() {
  const c = await tgConf();
  if (!c.token) return 0;
  if (!c.bot) { try { const me = await tgApi("getMe", {}, c.token); await tgSaveConf({ bot: me.username }); } catch (e) { console.log("getMe", e.message); return 0; } }
  const ups = await tgApi("getUpdates", { offset: (c.offset || 0) + 1, timeout: 0, allowed_updates: ["message", "callback_query"] }, c.token);
  if (!ups.length) return 0;
  await tgSaveConf({ offset: ups.at(-1).update_id });
  for (const u of ups) { try { await handleUpdate(u); } catch (e) { console.log("bot", e.message); } }
  return ups.length;
}
