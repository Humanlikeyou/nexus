# NOOP → Amara parity (branch `noop-integration`, 2026-12-02)

Goal (Taisun, in chat): everything NOOP does works inside Amara, so NOOP can be deleted and all health data comes from Amara.
His answers: Amara connects to the WHOOP strap directly over Bluetooth; import ALL NOOP history; bring over everything.

Sources: NOOP repo `~/projects/noop-lucid-current` (branch `lucid/v12`, HEAD 2714059e; the running app is `/Applications/NOOP Lucid Preview.app`),
NOOP store `~/Library/Application Support/OpenWhoop/whoop.sqlite` (2.4 GB, 36 tables), NOOP prefs `com.noopapp.noop.lucid-preview`,
Lucid log `~/Library/Application Support/com.noopapp.noop.lucid-preview/lucid_dream_events.jsonl`. Earlier read-only inventory: `docs/noop/page-inventory.md` (85 rows, 2026-11-13); this table supersedes its status column.
Strap: **WHOOP 4.0** (`pairedDevice.model`), device id `my-whoop`.
License: NOOP is **PolyForm Noncommercial 1.0.0** (Copyright 2026 NoopApp). Personal, noncommercial use and modification are allowed with the notice kept; Amara already ships NOOP's LICENSE/NOTICE/ATTRIBUTION under `third-party/noop` (decision 0033). The Rust protocol port in `src-tauri/src/commands/whoop/protocol.rs` carries the attribution. **If Amara is ever sold or used commercially this code must be replaced or relicensed.**

Status: **Skipped by Taisun** = left out on his instruction · **Done** = works in this branch · **Partial** = some of it works · **Missing** = not built yet · **Blocked** = needs Taisun (hardware, a decision, or a permission) · **N/A** = iPhone/Watch only.

Counts (89 items, after the NOOP pages landed): **Done 31 · Partial 29 · Blocked 2 · Missing 22 · Skipped by Taisun 3 · N/A 2** (after NOOP scoring: Done 17 · Partial 23 · Blocked 4 · Missing 43 · N/A 2; first pass: Done 15 · Partial 20 · Blocked 8 · Missing 44).
Taisun (2026-12-02 15:28 JST): skip Coach, every feature that needs the internet, and Mi Band; keep Apple Health as an offline file import.

## Data and engine

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 1 | All NOOP history (36 tables, ~40M rows) | One-time importer → `<data>/health/whoop.sqlite`, same schema, idempotent merge, per-table count check (`whoop/import.rs`, Settings › Devices "Import all history") | Done |
| 2 | NOOP settings (UserDefaults) | Non-secret keys copied to `<data>/health/noop-settings.json` (AI keys/headers excluded by rule + test), shown in Settings › Devices | Done |
| 3 | Lucid dream event log | Copied to `<data>/health/lucid_dream_events.jsonl` on import | Done |
| 4 | Store reader | Amara reads its own store when it owns the strap or NOOP is gone (`noop::pick_store`), NOOP's before that | Done |
| 5 | noop-local-access query tool (`noop_query`) | Already used by Amara; works on Amara's store (same schema) | Done |
| 6 | Daily scoring engine (recovery/Charge, strain/Effort, sleep staging, HRV, RHR, resp rate, SpO2 %, skin temp °C, steps, kcal, baselines, rescoring) = NOOP `Strand/Data/IntelligenceEngine.swift` + `StrandAnalytics` | **NOOP's own engine runs inside Amara** as the hidden helper `Contents/MacOS/noop-score` (`src-tauri/sidecars/noop-score`, `whoop/score.rs`). Scores Amara's own store after each strap offload and on "Recompute scores"; writes under `my-whoop-noop` like NOOP. Validated on a copy of NOOP's DB: 21/21 days × 19 fields and 28/28 nights bit-exact | Done |
| 7 | Auto workout detection | Same as NOOP: the engine no longer creates new detected bouts (NOOP #2187); legacy detected rows are imported and kept | Done |
| 8 | Stress day curve | Helper `noop-score stress` runs NOOP's own `StressDayCurve`/`DaytimeStress.analyze` (vendored verbatim) on Amara's store; Fitness › **Stress** | Done |
| 9 | Fitness age / VO2max | Fitness › **Health** shows the engine's values with history sparklines | Done |

## Strap (Bluetooth)

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 10 | Scan + connect + bond sequence (WHOOP 4.0 service 61080001) | `whoop/sync.rs` (btleplug): confirmed battery write, hello, SET_CLOCK both forms, R10/R11 off | Partial: built + unit-tested, not run on the strap (B2, B3) |
| 11 | History offload with trim ack after durable commit | Chunk banked in one transaction with raw frames (`rawBatch`), then cmd 23 ack; cursor `strap_trim` | Partial (B2) |
| 12 | Frame decoding (type 40/47 v24/48/49, CRC8/CRC32, reassembly) | `whoop/protocol.rs`, tested against NOOP's own golden frames | Done |
| 13 | Live heart rate | Realtime type 40 → `hrSample` + live bpm in Fitness › Strap and Home (existing `live_heart_rate`) | Partial (B2) |
| 14 | Battery (cmd 26, event 3) + battery history | Banked by sync; 14-day chart in Fitness › Strap | Done (read), Partial (live, B2) |
| 15 | Background sync | In-app loop started at app launch, reconnect with backoff; Amara already has Open at login (`OpenAtLogin.tsx`, login item, no LaunchAgent) | Partial (B2) |
| 16 | Strap ownership / handover | `whoop-owner` marker + "Let Amara own the strap" / "Give the strap back" (approval dialog); refuses while NOOP runs | Partial: gated off by `STRAP_SYNC_ENABLED=false` (B2) |
| 17 | Strap alarm / smart alarm | Payload builder ported; wake-alarm UI in Fitness › Data & app, disabled while `STRAP_SYNC_ENABLED=false` | Partial (B2) |
| 18 | Haptics buzz / cue test | Command ids ported; no command/UI yet | Missing |
| 19 | Rename strap (advertising name) | — | Missing |
| 20 | Firmware/version info, body location, feature flags | — | Missing |
| 21 | Raw data capture / IMU | Raw history frames kept in `rawBatch`; no IMU capture | Partial |
| 22 | WHOOP 5/MG | Not needed (strap is 4.0); frames rejected, never guessed | N/A |
| 23 | Other sensors (Polar, Oura ring, Mi Band, FTMS, generic HR) | Mi Band: skipped by Taisun. Polar/Oura ring/FTMS/generic HR not built | Missing (Mi Band: Skipped by Taisun) |

## Fitness pages (Mind–Body › Fitness tabs)

| # | NOOP page | Amara | Status |
|---|---|---|---|
| 24 | Today rings (Charge/Effort/Rest) | Summary tab rings | Done |
| 25 | Today key metrics (RHR, HRV, SpO2, skin temp, resp) | Summary tiles | Done |
| 26 | Today synthesis / card order / hidden cards | Amara's take replaces synthesis; NOOP's order imported, not applied | Partial |
| 27 | Liquid Today skin | — | Missing |
| 28 | Intelligence (model status) | Settings › Devices **Scores** row + Fitness › Data & app **Test Centre** (helper, strap sync, stress and illness engines) | Partial |
| 29 | What Moves You (behaviour effects) | Patterns scatter (sleep/HRV vs sessions); journal now readable | Partial |
| 30 | Journal / Insights | **Journal** tab (yes-rate, averages, notes) + logging in Fitness › **Log** (deviceId `noop-journal`, as NOOP) | Done |
| 31 | Sleep: last night, stages, hypnogram | Summary + Sleep detail tab | Done |
| 32 | Sleep debt, consistency, hours vs needed, body clock | Sleep detail: debt/consistency card + **Naps and body clock** card (NOOP `SleepSessionDedup`, `SleepStageTotals`, habitual midsleep, nap credit, hours vs needed) | Done |
| 33 | Add a nap / dismiss sleep spans | — | Missing |
| 34 | Trends (week…year) | Trends tab (9 metrics) | Done |
| 35 | Trends report export | — | Missing |
| 36 | Workouts list + zones | Workouts tab | Done |
| 37 | Workout detail HR trace / route | Zones only | Partial |
| 38 | Manual workout add / accept auto workout | Fitness › **Log** › Add a workout (source `manual`, then a rescore). Auto workouts: the engine no longer detects new ones (#7) | Done |
| 39 | Live Body Console | Fitness › **Strap** tab (connection, battery, live bpm) + Home live HR | Partial |
| 40 | Live Session (guarded workout) | — | Missing |
| 41 | Health Monitor (VO2max, fitness age, vitality) | Fitness › **Health**: fitness age, VO2max, body age, vitality, sleep performance | Done |
| 42 | Stress page | Fitness › **Stress**: hourly 0–3 levels, day average, peak, high-stress minutes, sustained flag, exercise-masked hours | Done |
| 43 | Metric Explorer (all keys) | Trends covers 9 keys | Partial |
| 44 | Compare overlay | Fitness › **Compare**: any two of 9 metrics, same day or next day, correlation in plain words + paired sparklines (no overlay chart yet) | Partial |
| 45 | Day (coupled signals) | — | Missing |
| 46 | Deep Timeline (full-day HR) | — | Missing |
| 47 | HRV reading | Session HRV from strap R-R (`noop_rr`) | Partial |
| 48 | Rhythm (beat-to-beat) | Fitness › Compare › **Rhythm** card: beats in the last 24 h, newest beat, source; beat-by-beat view needs a new R-R reader command (Rust, wait for Mac) | Partial |
| 49 | Lab Book (0 rows today; imported) | Fitness › **Lab Book**: markers with history, add a result, CSV import (NOOP `LabMarkerCsvImport` / WHOOP biomarker parser) | Done |
| 50 | Your Data, Fused (per-source) | Fitness › Data & app › **Your data, fused**: store records grouped by source (strap, scoring, workouts, journal, lab/lifting) | Partial |
| 51 | Hydration | Fitness › **Log**: water buttons and today's total (Amara's own `<health>/intake-log.json`; NOOP kept these in its app settings) | Done |
| 52 | Caffeine log | Fitness › **Log**: coffee/tea buttons and today's mg (same log) | Done |
| 53 | Breathe (paced breathing) | Fitness › **Breathe**: box 4-4-4-4, 4-7-8, coherent 5-5 with spoken-style phase countdown | Done |
| 54 | Interval timer | Fitness › **Breathe** › Interval timer (work/rest/rounds) | Done |
| 55 | Lift log (0 rows today; imported) | Fitness › **Lab Book** › Lift log (liftSession/liftSet + lifting workouts) and lifting CSV import (NOOP `LiftingImporter`) | Done |
| 56 | Week in Review | — | Missing |
| 57 | Storage | Settings › Devices "Health store" row (size, rows) | Partial |
| 58 | Test Centre (dev tool) | Fitness › Data & app **Test Centre** card (Amara-side checks; NOOP's TestCentre code vendored for the helper only) | Partial |
| 59 | Help: limitations, how NOOP works, scoring guide, what's new | Fitness › Data & app **What Amara can and can't do yet** (limitations); NOOP's how-it-works/scoring guide/what's new not ported | Partial |
| 60 | Menu bar extra | — | Missing |
| 61 | iPhone tabs, widgets, Live Activities, Siri, Watch app | — | N/A |

## Lucid dreaming

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 62 | Results tally + night records | New **Lucid** tab (nights, cues, REM episodes, wake-ups, stop reason) | Done |
| 63 | Lucid settings card (enable, delays, cue limits) | Imported values shown in Settings › Devices; WhoopPanel toggle exists | Partial |
| 64 | Overnight controller (REM detection → cue on strap) | Needs live strap ownership and NOOP's live REM controller | Blocked (B2) |
| 65 | Cue test on strap | Needs strap ownership + haptics command | Blocked (B2) |
| 66 | Pre-sleep training | — | Missing |
| 67 | Morning check-in | — | Missing |
| 68 | Mac notify on cue / keep Mac awake | — | Missing |

## Integrations and imports

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 69 | Apple Health import (0 rows today) | Fitness › Data & app › Apple Health export button → NOOP `AppleHealthImport` (StrandImport) in the helper, offline, stored under `apple-health`. Not yet tried with a real export file | Partial |
| 70 | WHOOP cloud export import | — | Missing |
| 71 | Oura (cloud OAuth or ring BLE) | Needs internet | Skipped by Taisun |
| 72 | Hevy CSV | Lifting CSV import (NOOP `LiftingImporter`: Hevy/Strong/Liftosaur). Not yet tried with a real file | Partial |
| 73 | Mi Band import | — | Skipped by Taisun |
| 74 | AI Coach (cloud providers, 0 messages) | Amara's own assistant; coach history imported (empty) | Skipped by Taisun |
| 75 | CSV export | — | Missing |
| 76 | Backup of the health store | Amara Backup tab exists; whether it includes `health/` not verified | Partial |

## Notifications and settings

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 77 | Battery low/full/bedtime alerts | — | Missing |
| 78 | Illness watch | NOOP `IllnessSignalEngine` + `IllnessDistance` in the helper (`illness`), journal confounders as in AppModel; Fitness › Health card + in-app notification | Done |
| 79 | Strain target nudge | — | Missing |
| 80 | Wind-down / bedtime | Imported value only | Missing |
| 81 | Inactivity buzz | Fitness › Data & app › Automations toggle, disabled while `STRAP_SYNC_ENABLED=false` | Partial (B2) |
| 82 | Notify only when worn / master switch | Imported values only | Missing |
| 83 | Profile (age, DOB, height, waist, steps calibration) | Imported, shown read-only | Partial |
| 84 | Units, clock format | Imported, shown read-only | Partial |
| 85 | Theme / appearance | Amara's own theme | Done |
| 86 | Power saving | Toggle in Fitness › Data & app, disabled while `STRAP_SYNC_ENABLED=false` | Partial (B2) |
| 87 | Auto-detect workouts toggle | Imported value only | Partial |
| 88 | App language | — | Missing |
| 89 | Updates checker | Amara's own updater (NOOP's calls an outbound host) | Done |

## NOOP sidebar pages → Amara (every page, 2026-12-02)

Where each page of NOOP's Mac sidebar lives in Amara (Mind–Body › Fitness tabs unless noted). Status as above; "Blocked (B2)" = built but behind the strap switch, which stays off.

| NOOP page | Amara | Status |
|---|---|---|
| Today | Fitness › Summary (rings, tiles, Amara's take) | Done |
| Sleep | Summary + Sleep detail (stages, debt, consistency, naps, hours vs needed, body clock); adding a nap by hand not built | Partial |
| BODY › Workouts | Workouts tab + Log › Add a workout; per-workout HR trace/route not built | Partial |
| BODY › Live | Strap tab live bpm; live sessions need the strap | Blocked (B2) |
| BODY › Health | Health tab: Health Monitor + illness watch | Done |
| BODY › Stress | Stress tab | Done |
| BODY › Intervals | Breathe tab › Interval timer | Done |
| BODY › Breathe | Breathe tab | Done |
| INSIGHTS › Intelligence | Settings › Devices Scores row + Test Centre card | Partial |
| INSIGHTS › What Moves You | Patterns scatter | Partial |
| INSIGHTS › Coach | — | Skipped by Taisun |
| INSIGHTS › Explore | Trends tab (9 metrics, not every key) | Partial |
| INSIGHTS › Compare | Compare tab (two metrics, same/next day, plain-words correlation) | Partial |
| INSIGHTS › Insights | Journal tab + Log journal | Partial |
| INSIGHTS › Lab Book | Lab Book tab (markers, add, CSV import, lift log) | Done |
| INSIGHTS › Rhythm | Compare tab › Rhythm card (R-R status); beat-by-beat view waits for a Rust reader | Partial |
| INSIGHTS › Trends | Trends tab; report export not built | Partial |
| DATA & APP › Devices | Settings › Devices (import, scores, strap) | Done |
| DATA & APP › NOOP Limitations | Data & app › "What Amara can and can't do yet" | Done |
| DATA & APP › Data Sources | Data & app › file imports (Apple Health, GPX/TCX/FIT, lifting CSV, lab CSV); WHOOP cloud export not built; Oura skipped | Partial |
| DATA & APP › Apple Health | Data & app › Apple Health export (offline, NOOP's importer); untested on a real export | Partial |
| DATA & APP › Mi Band | — | Skipped by Taisun |
| DATA & APP › Backup & Sync | Amara Backup tab; `health/` coverage not verified; no cloud sync | Partial |
| DATA & APP › Your Data Fused | Data & app › Your data, fused (records by source) | Partial |
| DATA & APP › Notifications | Data & app › Notifications, in-app only (illness watch, sustained stress, water); battery/strain/wind-down not built | Partial |
| DATA & APP › Automations | Data & app › Automations (double-tap, strap-off lock, sitting buzz), disabled while the strap switch is off | Blocked (B2) |
| DATA & APP › Alarms | Data & app wake-alarm field, disabled while the strap switch is off | Blocked (B2) |
| DATA & APP › Power saving | Data & app toggle, disabled while the strap switch is off | Blocked (B2) |
| DATA & APP › Settings | NOOP settings imported, shown read-only in Settings › Devices | Partial |
| DATA & APP › Test Centre | Data & app › Test Centre card | Partial |

Sidebar pages: **Done 8 · Partial 16 · Blocked 4 · Missing 0 · Skipped by Taisun 2** (30 pages).

## Blockers that need Taisun

- **B1: scoring engine. Resolved 2026-12-02 (Taisun chose option a).** NOOP's own `IntelligenceEngine` (vendored verbatim, 10 files) + `StrandAnalytics`/`WhoopStore`/`WhoopProtocol` (read-only path dependencies on the NOOP checkout) build into `noop-score`, staged by `scripts/prepare-sidecars.sh --noop-score` and mapped to `Contents/MacOS/noop-score`. Validation on a read-only backup of NOOP's DB, NOOP's computed rows removed first so every value is fresh: NOOP's 21-day window matches 21/21 days on all 19 dailyMetric fields (max difference 0.0) and 28/28 sleep sessions (bounds, efficiency, RHR, HRV, stage JSON). A 90-day run matches sleep 110/110 and 16 of 19 daily fields on all 84 days; recovery (49/84) and skin temp (8/84) differ on older days because NOOP learns the WHOOP 4.0 skin-temp anchor and baseline over the scan window and its older stored days came from earlier 21-day passes. Rebuilding needs Xcode and NOOP's checkout on the Mac. See `src-tauri/sidecars/noop-score/README.md`.
- **B2: hardware test.** Amara's Bluetooth sync has only been unit-tested. A real run needs NOOP quit, the strap nearby, the build gate flipped (`STRAP_SYNC_ENABLED`), and Taisun's OK to take the strap.
- **B3: Bluetooth permission.** `NSBluetoothAlwaysUsageDescription` is already in `src-tauri/Info.plist` (Muse). macOS asks once on first Bluetooth use; if Amara was already allowed for Muse, no new prompt.
- **B4: outbound hosts.** Oura cloud and the AI coach need new outbound hosts, which the hard rules forbid without Taisun.
- **Install**: nothing installed; the running Amara app is untouched.
