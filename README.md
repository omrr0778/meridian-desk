# Meridian Desk

Privater Krypto- und Makro-Desk: App (GitHub Pages) + 24/7-Motor (GitHub Actions, alle ~10 Min.) + Telegram-Bot.

- `docs/` – die App (Live-Charts über Binance, Desk-Score, Briefing, Signale, Makro, News, Kalender)
- `engine/` – der Motor: Daten, News-Ranking, Alerts, Briefings, Bot-Befehle, KI über GitHub Models
- `.github/workflows/desk.yml` – Zeitplan
- Branch `data` – Gedächtnis und `state.json` für die App (wird automatisch geschrieben)

Einrichtung: Secret `TELEGRAM_BOT_TOKEN` setzen, Pages auf `main` / `docs` stellen. Marktanalyse, keine Anlageberatung.
