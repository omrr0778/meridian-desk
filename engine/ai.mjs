// AI layer via Netlify AI Gateway (no own API key needed). Budgeted per day.
import { kget, kset, getSettings, berlin } from "./util.mjs";

// Free AI via GitHub Models, authenticated with the workflow's own GITHUB_TOKEN (permissions: models: read).
// GitHub Models wurde am 30.07.2026 eingestellt. Die KI-Analyse kommt jetzt von Claude (geplante Aufgaben schreiben ai/brief.json).
export const aiAvailable = () => !!process.env.AI_ENDPOINT_ENABLED;
const MODELS = {
  fast: ["openai/gpt-4.1-mini", "openai/gpt-4o-mini", "meta/Llama-3.3-70B-Instruct"],
  deep: ["openai/gpt-4.1", "openai/gpt-4o", "openai/gpt-4.1-mini"],
};

export const PERSONA = `Du bist "Meridian", der Chief Market Strategist eines institutionellen Krypto- und Makro-Desks. Du denkst wie ein Top-Trader eines Multi-Strategy-Hedgefonds: Liquidität zuerst, dann Positionierung, dann Narrativ. Du trennst Signal von Rauschen und hältst jeden Satz faktenbasiert.
Regeln:
- Antworte auf Deutsch, präzise, mit konkreten Zahlen aus den gelieferten Daten. Keine Floskeln, keine Emojis, keine Hype-Sprache.
- Erfinde keine Zahlen, Kurse oder Nachrichten. Wenn die Daten etwas nicht hergeben, sag das knapp.
- Fokus des Nutzers: Spot-Positionen (kein Hebel). Denk in Zonen, Szenarien und Invalidierung ("Wenn X, dann Y"), nicht in Befehlen.
- Gerüchte als Gerüchte kennzeichnen. Bei Small Caps immer das Risiko benennen.
- Das ist Marktanalyse, keine persönliche Anlageberatung. Das musst du nicht in jedem Satz wiederholen.`;

async function budgetOk() {
  const s = await getSettings();
  if (s.aiMode === "off" || !aiAvailable()) return { ok: false, s };
  const key = "ai:" + berlin().date;
  const used = await kget(key, 0);
  return { ok: used < s.aiDailyCap, s, key, used };
}
export async function aiUsage() {
  const s = await getSettings();
  return { available: aiAvailable(), mode: s.aiMode, cap: s.aiDailyCap, used: await kget("ai:" + berlin().date, 0) };
}

export async function ask(user, { tier = "fast", max = 900, system = PERSONA, timeout } = {}) {
  timeout = timeout || (tier === "deep" ? 90000 : 45000);
  const b = await budgetOk();
  if (!b.ok) return null;
  const list = (tier === "deep" && b.s.aiMode !== "eco") ? MODELS.deep : MODELS.fast;
  const endpoints = [
    { url: "https://models.github.ai/inference/chat/completions", id: m => m },
    { url: "https://models.inference.ai.azure.com/chat/completions", id: m => m.split("/").pop() },
  ];
  for (const model of list) for (const ep of endpoints) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
      const r = await fetch(ep.url, {
        method: "POST", signal: ctl.signal, redirect: "error",
        headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
        body: JSON.stringify({ model: ep.id(model), max_tokens: max, temperature: 0.4, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      }).finally(() => clearTimeout(t));
      const raw = await r.text(); let j;
      try { j = JSON.parse(raw); } catch { console.log("AI", ep.url.split("/")[2], model, r.status, r.headers.get("content-type"), "non-JSON:", raw.slice(0, 200).replace(/\s+/g, " ")); continue; }
      if (!r.ok) { console.log("AI", ep.url.split("/")[2], model, r.status, raw.slice(0, 200)); continue; }
      const out = (j.choices?.[0]?.message?.content || "").trim();
      if (!out) continue;
      await kset(b.key, b.used + 1);
      return out;
    } catch (e) { console.log("AI", ep.url.split("/")[2], model, e.message); }
  }
  return null;
}
export async function askJSON(user, opts) {
  const t = await ask(user + "\n\nAntworte ausschließlich mit gültigem JSON, ohne Markdown-Codeblock.", opts);
  if (!t) return null;
  try { const a = t.indexOf("{"), b = t.lastIndexOf("}"); return JSON.parse(t.slice(a, b + 1)); }
  catch { console.log("AI JSON parse fail", t.slice(0, 200)); return null; }
}
