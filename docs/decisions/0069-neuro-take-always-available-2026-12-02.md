# 0069: Neuro take always available (Taisun, 2026-12-02; not committed per the prompt)

**Found:** the Neuro page take is built in the renderer.
- `amaraTake/live.ts` → `neuroFacts` (`amaraTake/facts.ts:98`) → `runTake` (`generate.ts`) → light model, then validation against numeric facts.
- The gate was `if (!todays.length) return null`. No Muse session today meant no take at all, whatever the history.
- A backend-only change could not reach the page. Taisun approved option 1: two small frontend logic edits, no markup or styles.

**Changed:**
- `src-tauri/src/commands/neuro_take.rs` (new), command `neuro_take_basis(day)`.
  - **General mental-development practice:** reading, journaling, attention, thinking, recovery. 14 practices, rotated so none of the Neuro takes from the 6 previous days repeats, stable within a day, and labelled "General practice:".
  - **Neuro-informed part:** only from existing 0059 records. It needs eligible sessions (the quality rules) and a trend with confidence above none (at least 5 comparable sessions). It reports observed, interpretation, hypothesis, recommendation and confidence; unreliable or too few sessions say why and give general practice only.
  - No model call, no storage.
- `generate.ts`: an optional `fallback` in `TakeDeps`, used only when a page has no facts; cached by fingerprint and logged once.
- `live.ts`: the Neuro fallback calls `neuro_take_basis`.
- Days with a session today keep the existing numeric take, unchanged.
- The stray, uncompilable `pub mod neuro_general;` line (added by someone else on 29 Nov) was removed. Its file `briefings/neuro_general.rs` is left untouched on disk (untracked).

**Tests:**
- 7 Rust tests: zero sessions; one session; several good sessions; unreliable signal; mixed/flat record; rotation, including same-day stability; fingerprint.
- 3 vitest tests for the fallback.
- **Gates:** tsc, lint, vitest 3037, neuro 21, secrets, src-tauri fmt, clippy and 2132, router 133.
- **e2e:** 844 passed, 0 failed.

**Install:** rebuilt and installed 2026-12-02. Backup of the previous install: `~/Backups/Amara OS-backup-20261202a.app`. The previous bundle is at `/Applications/Amara OS.app.old-install-20261202`.

**Limits:**
- The general practices are a fixed set of 14, rotated; not yet tied to Life context or completed activities.
- The Neuro-informed part reads only two trend features (valid signal and the training target).
- Not run: a click-through in the installed app.
