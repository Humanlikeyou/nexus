# 0089 · Amara's notices and buzz reasons on Telegram

**Date:** 2026-12-10 · **Who:** Taisun (OK in chat), Claude Code (implementation)

## Taisun's words

- "anytime I get a notification for anything from the application. It shows up and Amara messages me on telegram
  about the notification. Also, if I get a buzz, that's not from something that I'm doing but just a random buzz on my
  strap I want Amara to send me a message on telegram telling me what the buzz was for"
- After the strap buzzed at 22:43 with no visible notice: asked whether to allow Telegram sends from the app (his
  own chat only) and about quiet hours. His answer: **"Yes no quiet hours"**.

## Decision

1. **A narrow exception to hard rule 3 (outbound).** `commands/amara_alerts.rs` may send to Telegram even when the app
   runs with `NEXUS_OUTBOUND_DISABLED=1`. Only this path: one destination (his DM with Amara, Hermes's
   `TELEGRAM_HOME_CHANNEL`), one host already in use (`api.telegram.org`), Amara's own bot (Hermes's
   `TELEGRAM_BOT_TOKEN`, read from `~/.hermes/.env` on each send, read-only, never logged or stored). Everything else
   that honours the kill switch stays blocked. Local-only (navy) mode blocks this path too.
2. **What is sent:** every Mac notification the app shows (the health notices: wind-down, sleep debt, water, stress,
   illness, strap battery, strain target), with "that's what the buzz was for" when the wrist alert went with it; and
   every buzz Amara starts on her own with its reason (smart wake, the inactivity nudge, a Lucid cue). Buzzes he
   starts (Buzz strap, Done, a double-tap action, breathing and session cues) are not sent.
3. **No quiet hours, no daily cap** (his choice). The same line inside 10 minutes goes once. Network failures retry
   after 30 s, 2, 5 and 15 minutes (his Mac is often on a phone hotspot).
4. **Every Amara-started buzz is also written to Activity** (type `strap_buzz`) with its reason, so it can be found in
   the app even when a banner was missed.
5. **His switch:** Settings › Notifications › Amara on Telegram (`amara_alerts.json` in the app data folder, off by
   default in code). Switched on for him on 2026-12-10 per this OK; a "Send test" button checks the path.
