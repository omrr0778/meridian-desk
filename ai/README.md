# Claude-Briefings

Geplante Claude-Aufgaben schreiben hier `brief.json`. Der Motor (GitHub Actions) übernimmt eine neue Datei im nächsten Takt, zeigt sie in der App und schickt sie per Push (ntfy, optional Telegram). Ältere Briefings liegen in `archive/`.

## Format von `brief.json`

```json
{
  "ts": 1796760000000,
  "kind": "morning | preopen | close | week",
  "title": "die eine Kernaussage als Schlagzeile (max. 90 Zeichen)",
  "summary": "2–3 Sätze Lagebild",
  "drivers": [{ "t": "Treiber", "why": "warum es für Krypto/Märkte zählt" }],
  "coins": [{ "sym": "BTC", "bias": "bullish | neutral | bearish", "view": "1–2 Sätze mit Zahlen", "zones": "Support … / Widerstand …", "plan": "Spot-Szenario: wenn …, dann …; Invalidierung …" }],
  "macro": "Nasdaq, Dollar, Renditen, Fed",
  "liquidity": "Stablecoins, ETF-Flows, Dollar-Liquidität",
  "calendar": [{ "when": "Mi 14:30", "event": "…", "why": "…" }],
  "radar": [{ "sym": "…", "why": "Anlass, Nachricht oder Gerücht (als Gerücht markiert)", "risk": "mittel | hoch | sehr hoch" }],
  "risks": ["…"],
  "playbook": "Desk-Fazit in 2 Sätzen für einen disziplinierten Spot-Investor",
  "sources": ["https://…"]
}
```

Regeln: `ts` in Millisekunden (Unix), `coins` genau BTC, ETH, SOL; `drivers` max. 4; `radar` 2–4 Coins außerhalb der Top 3; `risks` max. 3. Deutsch, präzise, Zahlen aus Live-Daten, keine Floskeln, keine erfundenen Fakten, keine persönliche Anlageberatung.
