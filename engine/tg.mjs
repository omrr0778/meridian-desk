// Telegram transport. Token lives in the GitHub secret TELEGRAM_BOT_TOKEN.
// The repo is public, so the owner's chat id is stored encrypted with a key derived from the token.
import crypto from "node:crypto";
import { kget, kset } from "./util.mjs";

const TOKEN = () => (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const KEY = () => crypto.createHash("sha256").update("meridian:" + TOKEN()).digest();
function enc(txt) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", KEY(), iv); const d = Buffer.concat([c.update(String(txt)), c.final()]); return [iv, c.getAuthTag(), d].map(b => b.toString("base64")).join("."); }
function dec(s) { try { const [iv, tag, d] = s.split(".").map(x => Buffer.from(x, "base64")); const c = crypto.createDecipheriv("aes-256-gcm", KEY(), iv); c.setAuthTag(tag); return Buffer.concat([c.update(d), c.final()]).toString(); } catch { return null; } }

export async function tgConf() {
  const c = (await kget("tg", {})) || {};
  return { token: TOKEN() || null, bot: c.bot || null, offset: c.offset || 0, chat: c.chatEnc ? dec(c.chatEnc) : null, user: c.user || null };
}
export async function tgSaveConf(patch) {
  const c = (await kget("tg", {})) || {};
  if ("chat" in patch) { c.chatEnc = patch.chat ? enc(patch.chat) : null; delete patch.chat; }
  if ("user" in patch) delete patch.user;
  await kset("tg", { ...c, ...patch });
}

export async function tgApi(method, body, token) {
  token = token || (await tgConf()).token;
  if (!token) throw new Error("no telegram token");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`tg ${method}: ${j.description}`);
  return j.result;
}

export const MENU = {
  keyboard: [
    [{ text: "📊 Markt" }, { text: "🧠 Briefing" }, { text: "⚡ Warum?" }],
    [{ text: "📅 Kalender" }, { text: "📰 Top-News" }, { text: "🎯 Radar" }],
  ],
  resize_keyboard: true, is_persistent: true,
};

// send to owner; splits long messages at paragraph boundaries
// ---------- ntfy: push to the phone without any account (app "ntfy", subscribe to the topic) ----------
import fs from "node:fs";
const NTFY = () => { if (process.env.NTFY_TOPIC) return process.env.NTFY_TOPIC.trim(); try { return JSON.parse(fs.readFileSync(new URL("../config.json", import.meta.url))).ntfyTopic || ""; } catch { return ""; } };
export const ntfyOn = () => !!NTFY();
export const ntfyTopic = () => NTFY();
const plain = h => h.replace(/<a href="([^"]+)">([^<]*)<\/a>/g, "$2").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
export async function ntfySend(html, { crit = false, silent = false, link, tags } = {}) {
  const topic = NTFY(); if (!topic) return false;
  const text = plain(html).trim();
  const [first, ...rest] = text.split("\n");
  const title = first.replace(/^[^\p{L}\p{N}$]+/u, "").slice(0, 120);
  let body = rest.join("\n").trim() || first;
  if (Buffer.byteLength(body) > 3900) body = body.slice(0, 3800) + "\n…(vollständig in der App)";
  const msg = { topic, title, message: body, priority: crit ? 4 : silent ? 2 : 3, click: process.env.SITE_URL || undefined, tags: tags ? [tags] : undefined, actions: link ? [{ action: "view", label: "Quelle öffnen", url: link }] : undefined };
  try {
    const r = await fetch("https://ntfy.sh/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(msg) });
    if (!r.ok) console.log("ntfy", r.status, await r.text());
    return r.ok;
  } catch (e) { console.log("ntfy", e.message); return false; }
}

export async function tgSend(html, { buttons, chat, silent = false, crit = false, link, tags, push = true } = {}) {
  if (push && !chat) await ntfySend(html, { crit, silent, link, tags });
  const c = await tgConf();
  const chat_id = chat || c.chat;
  if (!c.token || !chat_id) return false;
  const parts = [];
  let cur = "";
  for (const para of html.split("\n\n")) {
    if ((cur + "\n\n" + para).length > 3800) { parts.push(cur); cur = para; } else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) parts.push(cur);
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    try {
      await tgApi("sendMessage", {
        chat_id, text: parts[i], parse_mode: "HTML", link_preview_options: { is_disabled: true },
        disable_notification: silent,
        reply_markup: last && buttons ? { inline_keyboard: buttons } : undefined,
      }, c.token);
    } catch (e) {
      console.log("tgSend", e.message);
      // fallback without HTML if parsing failed
      await tgApi("sendMessage", { chat_id, text: parts[i].replace(/<[^>]+>/g, ""), disable_notification: silent }, c.token).catch(() => {});
    }
  }
  return true;
}
