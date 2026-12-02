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

## Follow-up the same day (Taisun: "suggestions should come up just like they come up for fitness ... not in the amara take")

- **The Amara take is now only words for the mind.**
  - 12 lines in Amara's own words, on the qualities Taisun is cultivating: honest clarity, courage where it matters, presence, breadth of mind, centred composure, strategy with integrity.
  - The themes were taken from his own notes; none of their content is in the code.
  - Rotated over 6 days, with no two days in a row on the same theme.
  - The "From your sessions" part follows when the evidence allows it.
- **The practices moved to the shared suggestion catalog** as 10 `general` Neuro entries (`amaraTake/catalog.json`).
  - `takes/suggestions.ts` `resolveToday` offers one where Neuro used to show "learning: N of 7 sessions" or "no reading today".
  - Same suggestion block, Done / Not now / Stop, cooldowns and history as Fitness.
  - Rotated over 6 days; never triggered by a measurement (`selection.ts` skips `general` entries).
  - The measured Neuro suggestions keep their 7-session gate.
- **Tests:** 7 Rust, 3 vitest for the take, 3 vitest for the suggestions.
- **Gates:** green (vitest 3040, Rust 2132).
- **e2e:** 844 passed, 0 failed.
- **Install:** reinstalled. Backup: `~/Backups/Amara OS-backup-20261202c.app`.

## Follow-up 2 (Taisun: "add 50 more" and Overview should "foster a better merge of body and mind, not workouts")

- **Neuro:** 50 more general mind practices (60 in all) across reading, journaling, attention, chess and thinking, learning, rest and reflection. Same rotation and controls.
- **Mind–Body Overview, suggestions:**
  - 12 body-and-mind practices (`mb_gen_*`): seated body scan, Qigong standing, mindful walking, tension check-ins, long exhale, box breathing, hand-on-heart, Aikido centring, progressive relaxation, legs up the wall, shake-and-settle, sensing before the phone.
  - Offered when no measured suggestion fires, instead of "learning" or "no reading today".
- **Mind–Body Overview, take:** the take prompt now relates the reading to body and mind together (breath, rest, attention, tension), never to workouts.
- **Not done:** two workout-style Overview entries (`easy_day_low_hrv`, `mb_light_mobility`) still sit on Overview. Moving them to Fitness breaks Fitness's entry-count rules and Overview's detector and outcome tests, so it needs its own change.
- **Tests:** a test change: Fitness keeps the learning and none-today states, and Overview offers an `mb_gen_*` practice. The catalog rule now lets `general` entries have no trigger.
- **Gates:** green (vitest 3040, Rust 2132).
- **e2e:** 844 passed, 0 failed.
- **Install:** reinstalled. Backup: `~/Backups/Amara OS-backup-20261202d.app`.

## Follow-up 3 (Taisun: remove "Today's one thing" from the Home screen only)

- `LandingScreen.tsx` no longer passes the suggestion block to the Home take. The heart-rate take and its WHOOP source line stay.
- Other pages keep their suggestion blocks.
- `test/e2e/takes-done-fold.spec.ts` ran only on Home. It now pins that Home has no suggestion block. The fold logic is still covered in vitest.
- **Gates:** green.
- **e2e:** affected specs 62/62. The full run's only other failure was the known-flaky `sand-lens.spec.ts:28`, which passed alone.
- **Install:** reinstalled. Backup: `~/Backups/Amara OS-backup-20261202e.app`.
