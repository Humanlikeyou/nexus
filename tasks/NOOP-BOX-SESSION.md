# Box session 2026-12-02 (Mac offline, from 16:00 JST)

Built on the Linux box from `noop-integration.bundle` (base `ee421c9`). Local commits only.

## Ran on Linux
- tsc, eslint, check:secrets, test:neuro: pass.
- vitest: all pass except `test/scripts/stageH.test.ts` (stubs macOS `security`; passes on the Mac).
- cargo test --lib (rustc stable, webkit2gtk installed on the box, and a temporary one-line stub for the
  macOS-only `remove_data_store` in `home_windows.rs` that was reverted, not committed): 2136 pass, 9 fail.
  All 9 are macOS-only (sandbox-exec/SBPL, lsof, system_profiler, webview data store, hemisync,
  noop_query copy cache) in files this session did not touch. All whoop tests pass, including the 7 new `whoop::pages` ones.
- Swift 6.0.3 on Linux: NOOP's own StrandImport (scratch copy of NOOP's source) reads a synthetic Apple
  Health export.zip (`src-tauri/sidecars/noop-score/linux-check/`), and NOOP's 77 Apple Health tests pass.
  Linux only: GRDB needed an SQLite built with SQLITE_ENABLE_SNAPSHOT, and NOOP's XlsxSheet.swift needed
  `import FoundationXML` in the scratch copy. NOOP's own repo is untouched.

## Needs one run on the Mac
1. `cargo test --lib` (full) and `UPDATE_BINDINGS=1 cargo test --lib bindings`, which should leave `bindings.gen.ts` unchanged.
2. The `#[tauri::command]` wrappers in `whoop/pages.rs` (dialogs, paths): Trends › Export CSV, Data & app ›
   Back up now, Test Centre, Settings edits, Explore, Add a nap, a workout's heart-rate trace.
3. `src-tauri/sidecars/noop-score/linux-check/run.sh` with `NOOP_SRC` set to a scratch copy of NOOP's source (no SQLITE_SO needed on the Mac).
4. Apple Health with a real export.zip (Data & app › Apple Health) after Import.

## Round 2 build (design-1202, same day, approved by Taisun from the round-2 images)
Taisun's picks: the tab stays **Fitness**; the "Your day so far" row sits between the Summary cards and Last 14 days;
health notifications and backup live in **Settings › Health data**; the NOOP import and strap rows moved from
Settings › Devices to Health data, and Devices keeps a link ("Health import and strap › Open Health data").

- Fitness tabs are now Today · Sleep · Body · Insights · Mind ↗ (Mind opens the existing Neuro tab; nothing copied).
  Body = Workouts / Stress / Health monitor / Breathe. Insights = Trends (One metric / Compare two / All metrics) /
  What moves you / Lab Book. Amara's take card shows on every tab.
- Today: the Summary block is unchanged; `TodayRow` (day timeline, Needs you, Quick log) is inserted before Last 14 days.
- New files: `src-console/fitness/HealthRound2.tsx`, `fitness/health2.css` (additive `hx-` classes, tokens only),
  `settings/HealthDataView.tsx`, `fitness/healthRound2.test.ts`. The NL-1 Log and Data & app panels are split into
  cards (same content) so Health data and Body can reuse them. No Rust changes; no sample data in production code.
- Not touched: tokens, shell, 1118a/1118b sand lens, 1111s/1111t, the Summary cards, Neuro, take cards, WhoopPanel,
  NoopSettingsGroup. No rings or trees.

- Per-tab headlines (Taisun, Dec 2 evening): Sleep, Body (each section) and Insights each show a short headline of
  their own from real data (`fitness/tabHeadline.ts`); Today keeps the existing hero. No per-tab takes (Taisun said no):
  the takes are as before.

### Gates on Linux (round 2)
- tsc, eslint (src-console), check:secrets, vite build: pass.
- vitest: 3085 pass, 1 fail (`test/scripts/stageH.test.ts`, macOS-only as before).
- Playwright e2e (vite preview + tauri mock, light and dark): 842 pass, 12 skipped, 0 fail. fitness-tabs and standalone-settings were updated for the new tabs.

## Bring the box commits back to the Mac
The bundle holds every box commit on top of `ee421c9`:
`/workspace/nexus/noop-integration/offline/box-commits.bundle` (copy it to the Mac, e.g. `~/Downloads/`).

```sh
cd ~/path/to/nexus                  # the Mac checkout, on noop-integration at ee421c9
git status                          # must be clean; stash or commit first
git bundle verify ~/Downloads/box-commits.bundle
git fetch ~/Downloads/box-commits.bundle noop-integration:box-noop-integration
git log --oneline noop-integration..box-noop-integration   # review the box commits
git diff noop-integration box-noop-integration --stat
git merge --ff-only box-noop-integration                   # only after review; local, no push
```
Then on the Mac: the "Needs one run on the Mac" list above, plus
`npx playwright test test/e2e/fitness-tabs.spec.ts test/e2e/standalone-settings.spec.ts`, and a look at
Fitness › Today/Sleep/Body/Insights and Settings › Health data in the real app (light and navy themes were not shot on the box).

## Mac run (2026-12-02 evening, after the box commits were fast-forwarded in)
Bundle `box-commits.bundle` (sha256 51c33475…5897) verified, fetched into `box-noop-integration`, and
`noop-integration` fast-forwarded to `0f46428`. NEXUS_OUTBOUND_DISABLED=1 throughout.
- `cargo test --lib`: 2148 pass, 0 fail, 14 ignored (all the macOS-only ones pass here, incl. `whoop::pages`).
- `UPDATE_BINDINGS=1 cargo test --lib bindings`: `bindings.gen.ts` unchanged.
- tsc, eslint, check:secrets, test:neuro (21): pass. vitest: 3091 pass; `stageH.test.ts` passes on the Mac.
  One timing flake in `design1118/__tests__/wiring.test.tsx` (Smart home sliders, a 1 s waitFor) fails in some full
  runs and passes alone (16/16); that file is not touched by these commits.
- Production build: `APPLE_SIGNING_IDENTITY=- npx tauri build --bundles app` (ad-hoc, as `bundle:local`), codesign
  verifies: `src-tauri/target/release/bundle/macos/Amara OS.app` (com.taisun.nexus 0.1.0). Not installed.
- Scoring check: `NOOP_SRC=<scratch copy of NOOP's source> bash src-tauri/sidecars/noop-score/linux-check/run.sh`
  passes (SyntheticExportZipTests). Mac-only fix: macOS bash 3.2 treats an empty array as unbound under `set -u`.
- Still to do by hand: the dialogs (Trends › Export CSV, Back up now, Test Centre, Settings edits, Explore, Add a nap,
  workout HR trace) and Apple Health with a real export.zip, in the app, when Taisun chooses to install it.

## Installed on the Mac (2026-12-02 19:13 JST)
Taisun approved installing the 0f46428 build as it is now (the later 2bf9b2b commit is only the scoring-check script and these notes).
- Rollback copy: `~/projects/nexus-proposals/rollback-20261202-191339/Amara OS.app`
- Previous Applications copy (not deleted): `/Applications/Amara OS.app.old-install-20261202-191339`
- Installed to `/Applications/Amara OS.app` (com.taisun.nexus, ad-hoc signed, verified). Launched; process 69681 stayed up. NOOP pid 69806 was not touched.

## Remaining work (reinstall with the fixes once this is fully integrated)
1. Remove the repeated overview Fitness take from Sleep, Body and Insights (Today and Mind ↗ keep the takes they already have).
2. Sleep: heart-rate overlay on the hypnogram.
3. Sleep consistency as bedtime-to-wake bars (today it is a percentage, because there is no bed/wake time per night).
4. Check Fitness and Settings › Health data in light and navy themes.
5. Manual checks in the installed app: Trends › Export CSV, Back up now, Test Centre, Settings edits, Explore, Add a nap, a workout's heart-rate trace, and Apple Health with a real export.zip.
6. The flaky Smart home slider test in `src-console/design1118/__tests__/wiring.test.tsx` (a 1 s waitFor; fails in some full vitest runs, passes alone). Not caused by these commits.

## Round 2 fixes (box, 2026-12-02 evening; build only, not installed)
1. Done: the overview Fitness take now shows on Today only (Mind ↗ keeps its own take). Sleep, Body and Insights keep their own headlines, no take.
2. Done: the sleep-stage chart draws the night's heart rate (real `hrSample` via `noop_workout_hr` over the hypnogram window) with its range and average in the caption.
3. Done: **Bedtime to wake** card on Sleep, from a new read-only command `noop_sleep_windows` (longest `sleepSession` of 3 h or more per Asia/Tokyo wake day, user-adjusted start wins). Usual bed and wake are medians from 3 nights up; with no sessions the card says the times can't be derived yet.
4. Done: light and navy screenshots (Playwright on the box) in `/workspace/nexus/design-1202-health/build/r2-themes/`.
5. Done: Smart home slider tests use fake timers for the 250 ms commit debounce (same assertions); `workflowGaps` "state event refreshes the live panel" now waits for the live panel's list before emitting (it raced under load). 5/5 passes with 16 busy loops.
- Rhythm: `noop_rr_recent` (newest 5 minutes of beats, one channel, plausible intervals, RMSSD) and a beat-by-beat line in the Rhythm card.
- Notifications: strap fully charged, wind-down (NOOP's WindDownNudge: usual wake − need − 30 min, shown for 90 min) and strain target (NOOP's optimal band from recovery), each with its own on/off.
- Intelligence: NOOP's "How Charge is weighed" model in the card.
- Still left: Intelligence per-day confidence and drivers (needs `noop-score` to emit them; Xcode rebuild), WHOOP export import (NOOP itself doesn't wire its importer), Test Centre strap tests and every other strap takeover item (B2), system notifications and the worn-only rule, and the manual dialog checks in item 5 above.

## Round 3 build (design-1202, box, 2026-12-02 ~21:00 JST; build only, not installed)
Taisun approved round 3 from the images, with these picks: NOOP's faint 1px breath ring around the orb (his explicit exception to no rings), the orb colour follows the pace, NOOP's round body-clock dial, NOOP's exact zone colours as new tokens, the film grain kept, and strap-only buttons greyed out until the takeover.
- `8078334`: `--data-zone-1..5` tokens (NOOP titanium light/dark). The Workouts zone bars use them.
- `0607c12`: `fitness/Round3.tsx` + `health3.css` + `round3Model.ts`. A premium scene leads Breathe (full motion), Sleep, Body › Stress / Workouts / Health monitor, Insights › Trends and Settings › Health data. The existing panels sit unchanged under each scene. Today, the takes and the Summary cards are untouched. Real commands only; reduced motion parks the orb.
- Gates on Linux: tsc, eslint, check:secrets and vite build all pass. vitest: 3112 passed, with only `stageH.test.ts` failing (macOS-only, as before). Full Playwright: 845 passed, 13 skipped, light + dark. The new `fitness-round3.spec.ts` covers light, dark and navy with axe.
- Shots and the Breathe clip are in `/workspace/nexus/design-1202-health/round3/build/`.
- Still to do on the Mac: one look in the real app. The live HR and RMSSD tiles and the session outcome need real beats. Resonance, Calm me, Test buzz and the strap alarm and automations stay greyed out until B2.

### Bring the round-3 box commits back to the Mac: reconcile the Mac branch FIRST
The Mac job (Charge reasons, Mac notifications, reinstall) was interrupted while the Mac was offline, so the Mac's `noop-integration` may have commits the box doesn't. Do not fast-forward or reset over it.
1. On the Mac, check what it has: `git log --oneline 9c04bed..noop-integration` and `git status`. Any commits listed, or uncommitted work, are Mac-only.
2. Fetch the box commits on a side branch: `git bundle verify ~/Downloads/box-commits-r3.bundle && git fetch ~/Downloads/box-commits-r3.bundle noop-integration:box-r3`.
3. If the Mac has nothing past `9c04bed`, fast-forward `noop-integration` to `box-r3`. If it does, rebase or merge `box-r3` onto it, with Taisun's OK, then rerun the Mac gates (cargo, vitest, e2e) before any reinstall.
The bundle `/workspace/nexus/noop-integration/offline/box-commits-r3.bundle` holds every box commit on top of `ee421c9`, ending at this notes commit.

## Charge reasons + Mac notifications: reconcile, gates and install (Mac, 2026-12-02 21:42–21:58 JST)
- Interrupted run (Mac offline ~20:20): branch was at `9c04bed`, no stash, no extra commits; only the 4 generated `gen/schemas` files were dirty (saved as `noop-offline/gen-schemas-interrupted-2042.patch`). The build gate had failed on a Tauri mismatch (tauri 2.12.7 vs `@tauri-apps/api` 2.11.1, from `tauri-plugin-notification = "2"`) and the scoring check on a missing `/tmp/noop-scratch-1202`. No install happened then; `/Applications/Amara OS.app` was still the 19:13 install (pid 69681).
- Reconcile: `box-commits-r3.bundle` fetched to `box-r3`, then `box-commits-r3b.bundle` (adds `02e394b`) to `box-r3b`; `noop-integration` fast-forwarded `9c04bed..02e394b`.
- `02e394b`: `tauri-plugin-notification = "=2.4.0"` (2.5+ needs tauri ^2.12). Cargo.lock is the round-2 resolution plus the plugin's own deps; tauri stays 2.11.6.
- `62774e6`: generated schemas with the notification permissions (macOS build).
- Gates (`noop-offline/gates-r3b.log`): sidecar build (noop-score 1.1.0), cargo --lib 2155 passed, bindings unchanged, tsc, eslint, vitest 3114 passed / 9 skipped, neuro 21, check:secrets, `tauri build --bundles app`, scoring check (SyntheticExportZipTests) — all green. Score match on real data (21/21 days, 28/28 sleeps, 21/21 Charge rows) and the idempotent real backfill were done earlier with the same 1.1.0 helper.
- Installed 21:57 JST with the 19:13 pattern: rollback `~/projects/nexus-proposals/rollback-20261202-215715/Amara OS.app`, old app at `/Applications/Amara OS.app.old-install-20261202-215715`, launched once (pid 24573). NOOP (pid 69806) untouched.
- Still left: the strap takeover (B2) and Test Centre strap tests, WHOOP export import (not wired in NOOP), the macOS notification permission prompt on the first notice, and the manual dialog checks above.

## Round 4 build (design-1202, Dec 2 late, Taisun's picks 1a, 2a, 3b, 4a, 5b, 6a and t406u)
Base `6d29992`. Local commits only, NEXUS_OUTBOUND_DISABLED=1.
- 1a: Fitness tabs are Today · Sleep · Training · Body · Insights · Mind ↗. Training = Sessions / Plans / Library:
  strap, plan and imported sessions in one list (a linked plan replaces its strap twin), Log a workout in a sheet.
  WorkoutsPanel and the separate Workout page are gone; the fitness/workout route opens Training.
- Sleep: Sleep vs need beside the body-clock dial, compact Naps card with an Add a nap sheet. 6a: Lucid hidden until a lucid night.
- 5b: Last 14 days lives in Insights › Trends; Sleep › Last 14 nights and Today's More drawer removed.
- 3b: Summary cards restyled premium (`data-summary="premium"`), gauges kept faint.
- 2a: Mind × Body overview = Readiness, Focus drivers, Session body context; no take.
- 4a: Health data is the only home for strap, store and imports; Devices has one WHOOP row with Open Health data;
  health alerts in Notifications, health backup in Backup.
- t406u: in-house macOS-style Select (vibrancy menu, or segmented for 2–4 short choices), Popover, Sheet and fields,
  used app-wide. No Radix (removed per CLAUDE.md), no new dependency.
- Fix: a failed roadmap read no longer re-reads on every render (froze Life › Dates under the e2e mock).

Linux gates: tsc, eslint, vite build pass; vitest 3119 pass, 1 fail (stageH, macOS-only); Playwright light + dark
(navy runs inside fitness-round3/round4) 843 pass, 14 skipped; the 3 failures from that run (Voice picker value,
a Backup first-run timeout under load) pass on rerun after the Voice fix. Screenshots: design-1202-health/round4/build/.
Mac still needs: cargo, vitest, e2e, then a reinstall with Taisun's OK.

## WHOOP data-export import (Dec 3, Taisun t409u "Start the 3", t410u "I'll check 1")
Base `161affb` (the version installed on the Mac). Local commits only, NEXUS_OUTBOUND_DISABLED=1, synthetic fixtures only.
Settings › Health data › Data sources and Apple Health › **WHOOP data export (zip or folder)** (no other entry point; the tab is still
"Fitness", no design file was touched). The card keeps its title; retitling it to "Data sources" is optional.

### What it does
- Choose a zip or an unzipped folder (native dialog) → **preview** (counts per kind, date range, notes; the same code as the import, run in a
  transaction that is rolled back) → **Import** (progress meter via the `whoop-export://progress` event) → result table. Last import is remembered
  in `health/last-whoop-export.json` and shown under the button.
- Rust: `src-tauri/src/commands/whoop/export.rs` (no new crate: in-house zip reader on `flate2`, in-house CSV reader). Commands
  `whoop_export_preview(kind)`, `whoop_export_import()`, `whoop_export_last()`; bindings regenerated; `boundTable.ts` mirrors them.
- Writes into `<data>/health/whoop.sqlite` (NOOP's schema; the store must already exist, NOOP's own DB is refused), under deviceId `my-whoop` (NOOP's
  convention for imported history; the noop-score sidecar's imported baseline reads plain rows). Source: `workout.source = 'whoop-export'`, and
  the `importSource` table (kind, deviceId, k1, k2, SHA-256 digest of the row Amara wrote) for tables without a source column.
- **Dedupe, strap first, never delete**: a day/sleep/workout that overlaps a strap (`my-whoop`) or NOOP (`my-whoop-noop`) row is kept as it is
  (a day with ≥5 min of strap heart rate counts as strap-covered); a journal question already answered that day is kept. Re-importing the same
  export changes nothing (digests); a newer export refreshes only rows still byte-identical to what Amara wrote; edited/foreign rows are never touched.
  One transaction; INSERT/REPLACE of Amara's own imported rows only.
- Read side (the only one): `whoop/pages.rs` Trends (`metric_catalog`, `metric_any`) fall back to imported days that have no NOOP-computed row;
  computed rows win. Without this the old history would not show in Trends (Trends reads only `my-whoop-noop`).

### Column mapping (headers normalised like NOOP: lower-case, `%`→`pct`, runs of non-alphanumerics→`_`; every column optional)
- physiological_cycles.csv → `dailyMetric` (+ `metricSeries`, key in brackets). Day = the day of **Wake onset** in the cycle's own UTC offset
  (WHOOP cycles run sleep to sleep; NOOP `WhoopDayKeying`); falls back to cycle end, then start. Two cycles on one day: the one with most scores wins.
  - Recovery score % → `recovery` [recovery] · Resting heart rate (bpm) → `restingHr` [rhr] · Heart rate variability (ms) → `avgHrv` [hrv]
  - Day Strain (0–21) → `strain` ×100/21 [strain] (NOOP's Effort scale) · Blood oxygen % → `spo2Pct` [spo2] · Skin temp (celsius) → `skinTempC` [skin_temp]
  - Respiratory rate (rpm) → `respRateBpm` [resp_rate] · Asleep duration → `totalSleepMin` [sleep_total_min] · Light / Deep (SWS) / REM duration →
    `lightMin`/`deepMin`/`remMin` · Sleep efficiency % → `efficiency` (÷100)
  - series only: Energy burned (cal), Max HR, Average HR, In bed, Awake, Sleep performance %, Sleep consistency %, Sleep need, Sleep debt, plus derived
    restorative min/%, hours-vs-needed %.
- sleeps.csv → `sleepSession` (naps counted and skipped): Sleep onset/Wake onset → `startTs`/`endTs`; Sleep efficiency → `efficiency`; stage minutes →
  `stagesJSON` `{light,deep,rem,awake}` in minutes (the shape `decode_sleep_stage_minutes` reads; the export has no per-epoch timeline); RHR/HRV
  borrowed from the matching cycle. Without sleeps.csv the main sleep of each cycle stands in.
- workouts.csv → `workout`: Workout start/end time, Activity name → `sport`, Activity Strain ×100/21 → `strain`, Energy burned → `energyKcal`,
  Average/Max HR → `avgHr`/`maxHr`, Distance (meters) → `distanceM`, HR Zone 1–5 % → `zonesJSON` **as seconds** `{z1..z5}` (duration × %; Amara's
  `decode_zone_minutes` reads seconds; NOOP stores percentages).
- journal_entries.csv → `journal`: Question text, Answered yes (also `Answered yes/no`, the header NOOP's own exporter writes), Notes; day = the wake day
  of the cycle with the same Cycle start time.
- Also: folder walk (depth ≤6, hidden/`__MACOSX`/symlinks skipped), zip (stored+deflate, CRC checked, size caps, no ZIP64/encryption), single CSV,
  BOM, CRLF, `;` delimiter, latin-1 fallback, localized file names (de/es/fr/pt-BR) and header sniffing, Fahrenheit skin temp.
- Deliberate differences from NOOP's importer: skin temp is absolute °C in `skinTempC` (NOOP puts it in `skinTempDevC`, which would read as a 34 °C
  fever); zones in seconds; no stress proxy; naps skipped.

### Sources for the headers (nothing guessed)
- WHOOP, "How to Export Your Data" (support) as quoted by https://healthmd.app/blog/export-whoop-data/ (checked Nov 19, 2026) and
  https://www.fitiq.io/articles/export-your-data-from-whoop: the four file names and what each holds.
- WHOOP Locker, https://www.whoop.com/us/en/thelocker/access-your-whoop-data-with-new-integrations-data-export-options/ (Nov 16, 2026).
- NOOP: `Packages/StrandImport/Sources/StrandImport/{WhoopExportImporter,CSVParsing,WhoopDayKeying,ImportModels}.swift`, `Strand/Data/WhoopImporter.swift`
  and the fixtures under `Tests/StrandImportTests/Resources/` (headers from a real export), `android/.../WhoopCsvImporter.kt`.

### Uncertain (no real export was available; fixtures are synthetic)
- Journal answer header: real files say "Answered yes", NOOP's exporter "Answered yes/no": both accepted.
- The support article says *Create Export* (everything, emailed link, expires in 7 days); WHOOP's Nov 16 announcement describes a date-range picker. The
  import doesn't care; either is a zip/folder of the same CSVs.
- Localized *column* headers are not translated (file names and sniffing are). Strain assumed 0–21 as in NOOP. Step count, Strength Trainer sets and
  recovery activities are not in the export, so they are not imported. WHOOP-synced Apple Health workouts are not deduped against (different source).
- If the strap later records a past day Amara already imported from the export, the imported plain row still wins field by field over the computed one.
- The first import moves the Charge baseline: NOOP's scoring reads imported plain rows as its baseline (that is the point of importing history).

### Gates (Linux box, rustc/cargo 1.100.1 via ~/.cargo/bin; macOS-only code stubbed temporarily, not committed)
- `cargo test --lib` 2157 passed, 9 failed. All 9 are macOS-only (sandbox-exec, lsof, system_profile, home_windows, hemisync format chars, copy cache), the same as before;
  none touches this work. 14 new export tests + 1 Trends test pass. Bindings test leaves `bindings.gen.ts` unchanged.
- tsc, eslint, `npm run test:neuro` (21), `npm run check:secrets` ok. vitest 3124 passed; 1 fail `stageH.test.ts` (macOS-only).
- Playwright light + dark (+ navy in the shared specs): 847 passed, 14 skipped; `route-motion` "last click wins" flaked once under load and passed on rerun.
- New: `whoopExport.test.tsx` (model + sheet flow), `test/e2e/whoop-export.spec.ts` (axe-clean choose/preview/progress/result; `WHOOP_SHOTS=<dir>` writes the shots).
- Screenshots: `design-1202-health/round4/build/whoop-import-{card,choose,preview,progress,result}[-light].png`.

### Mac to-dos (Taisun's OK needed for a reinstall)
1. Fetch `box-commits-whoop.bundle` (`161affb..HEAD`), fast-forward `noop-integration`, run cargo/vitest/e2e there, reinstall with the usual rollback.
2. Get the export: WHOOP app → More → App Settings → Data Export (Android: More → Data Export) → confirm the email → **Create Export** → open the emailed
   link within 7 days (may take up to 24 h) → download the zip (don't need to unzip).
3. Amara → Settings → Health data → Data sources → **WHOOP data export (zip or folder)** → Choose… → check the preview → Import. A real-export manual check
   (counts and the date range look right, Trends shows old history) is still open.
