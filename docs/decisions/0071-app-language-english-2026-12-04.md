# 0071: Amara stays English; no app-language setting (Taisun, 2026-12-04)

**Context:** NOOP #88 "App language". NOOP is localised; Amara's Fitness UI is English. The task 25 prompt said not to start a localisation project unless Taisun asked for a specific language.

**Taisun's answer (Claude Code chat, 2026-12-04):** asked "Keep English, Japanese, or skip for now?", he picked **"Keep English"**.

**Decision:** Amara has no language setting and no translation. All UI copy stays English, from the existing source strings. NOOP's language preference is not imported (the settings copy in `whoop/extra.rs` keeps no language or locale key), so nothing changes Amara's UI language.

**Status:** parity row 88 → Skipped by Taisun. Answers page-inventory question 9 for language; the clock format half is already covered by Settings › units (parity row 84).

**Reopen:** if Taisun later names a language, translate every screen from the English copy in one pass (no machine-translated half screens, no mixed languages on one screen).
