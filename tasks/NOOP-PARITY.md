# NOOP → Amara parity (branch `noop-integration`, 2026-12-02)

Goal (Taisun, in chat): everything NOOP does works inside Amara, so NOOP can be deleted and all health data comes from Amara.
His answers: Amara connects to the WHOOP strap directly over Bluetooth; import ALL NOOP history; bring over everything.

Sources: NOOP repo `~/projects/noop-lucid-current` (branch `lucid/v12`, HEAD 2714059e; the running app is `/Applications/NOOP Lucid Preview.app`),
NOOP store `~/Library/Application Support/OpenWhoop/whoop.sqlite` (2.4 GB, 36 tables), NOOP prefs `com.noopapp.noop.lucid-preview`,
Lucid log `~/Library/Application Support/com.noopapp.noop.lucid-preview/lucid_dream_events.jsonl`. Earlier read-only inventory: `docs/noop/page-inventory.md` (85 rows, 2026-11-13); this table supersedes its status column.
Strap: **WHOOP 4.0** (`pairedDevice.model`), device id `my-whoop`.
License: NOOP is **PolyForm Noncommercial 1.0.0** (Copyright 2026 NoopApp). Personal, noncommercial use and modification are allowed with the notice kept; Amara already ships NOOP's LICENSE/NOTICE/ATTRIBUTION under `third-party/noop` (decision 0033). The Rust protocol port in `src-tauri/src/commands/whoop/protocol.rs` carries the attribution. **If Amara is ever sold or used commercially this code must be replaced or relicensed.**

Status: **Done** = works in this branch · **Partial** = some of it works · **Missing** = not built yet · **Blocked** = needs Taisun (hardware, a decision, or a permission) · **N/A** = iPhone/Watch only.

Counts (89 items, after NOOP scoring landed): **Done 17 · Partial 23 · Blocked 4 · Missing 43 · N/A 2** (first pass: Done 15 · Partial 20 · Blocked 8 · Missing 44).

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
| 8 | Stress day curve | NOOP computes it in the app view layer (`StressDayCurve` → `DaytimeStress.analyze`), not the engine; not wired yet | Missing |
| 9 | Fitness age / VO2max | Computed by the engine (`fitness_age`, `vo2max_est`, `body_age`, `vitality` in `metricSeries`); no Amara screen shows them yet | Partial |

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
| 17 | Strap alarm / smart alarm | Payload builder ported (9-byte Rev1 form); no command/UI yet | Partial |
| 18 | Haptics buzz / cue test | Command ids ported; no command/UI yet | Missing |
| 19 | Rename strap (advertising name) | — | Missing |
| 20 | Firmware/version info, body location, feature flags | — | Missing |
| 21 | Raw data capture / IMU | Raw history frames kept in `rawBatch`; no IMU capture | Partial |
| 22 | WHOOP 5/MG | Not needed (strap is 4.0); frames rejected, never guessed | N/A |
| 23 | Other sensors (Polar, Oura ring, Mi Band, FTMS, generic HR) | — | Missing |

## Fitness pages (Mind–Body › Fitness tabs)

| # | NOOP page | Amara | Status |
|---|---|---|---|
| 24 | Today rings (Charge/Effort/Rest) | Summary tab rings | Done |
| 25 | Today key metrics (RHR, HRV, SpO2, skin temp, resp) | Summary tiles | Done |
| 26 | Today synthesis / card order / hidden cards | Amara's take replaces synthesis; NOOP's order imported, not applied | Partial |
| 27 | Liquid Today skin | — | Missing |
| 28 | Intelligence (model status) | Settings › Devices **Scores** row: helper status, last run, "Recompute scores" | Partial |
| 29 | What Moves You (behaviour effects) | Patterns scatter (sleep/HRV vs sessions); journal now readable | Partial |
| 30 | Journal / Insights | New **Journal** tab: every question, yes-rate bar, averages, latest note | Partial: read-only, logging not built |
| 31 | Sleep: last night, stages, hypnogram | Summary + Sleep detail tab | Done |
| 32 | Sleep debt, consistency, hours vs needed, body clock | Fitness › Sleep **Sleep debt and consistency** card, computed by NOOP's own `SleepDebt` ledger and `VitalityEngine.sleepConsistency` in the helper (`whoop_sleep_debt`). Nap credit, hours vs needed and body clock not yet | Partial |
| 33 | Add a nap / dismiss sleep spans | — | Missing |
| 34 | Trends (week…year) | Trends tab (9 metrics) | Done |
| 35 | Trends report export | — | Missing |
| 36 | Workouts list + zones | Workouts tab | Done |
| 37 | Workout detail HR trace / route | Zones only | Partial |
| 38 | Manual workout add / accept auto workout | — | Missing |
| 39 | Live Body Console | Fitness › **Strap** tab (connection, battery, live bpm) + Home live HR | Partial |
| 40 | Live Session (guarded workout) | — | Missing |
| 41 | Health Monitor (VO2max, fitness age, vitality) | Values now computed (#9); no screen yet | Missing |
| 42 | Stress page | — (see #8) | Missing |
| 43 | Metric Explorer (all keys) | Trends covers 9 keys | Partial |
| 44 | Compare overlay | — | Missing |
| 45 | Day (coupled signals) | — | Missing |
| 46 | Deep Timeline (full-day HR) | — | Missing |
| 47 | HRV reading | Session HRV from strap R-R (`noop_rr`) | Partial |
| 48 | Rhythm (beat-to-beat) | — | Missing |
| 49 | Lab Book (0 rows today; imported) | — | Missing |
| 50 | Your Data, Fused (per-source) | — | Missing |
| 51 | Hydration | Settings imported only | Missing |
| 52 | Caffeine log | Intakes imported with settings, no page | Missing |
| 53 | Breathe (paced breathing) | — | Missing |
| 54 | Interval timer | — | Missing |
| 55 | Lift log (0 rows today; imported) | — | Missing |
| 56 | Week in Review | — | Missing |
| 57 | Storage | Settings › Devices "Health store" row (size, rows) | Partial |
| 58 | Test Centre (dev tool) | — | Missing |
| 59 | Help: limitations, how NOOP works, scoring guide, what's new | — | Missing |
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
| 69 | Apple Health import (0 rows today) | — | Missing |
| 70 | WHOOP cloud export import | — | Missing |
| 71 | Oura (cloud OAuth or ring BLE) | — | Blocked (B4: new outbound host) |
| 72 | Hevy CSV | — | Missing |
| 73 | Mi Band import | — | Missing |
| 74 | AI Coach (cloud providers, 0 messages) | Amara's own assistant; coach history imported (empty) | Blocked (B4) |
| 75 | CSV export | — | Missing |
| 76 | Backup of the health store | Amara Backup tab exists; whether it includes `health/` not verified | Partial |

## Notifications and settings

| # | NOOP item | Amara | Status |
|---|---|---|---|
| 77 | Battery low/full/bedtime alerts | — | Missing |
| 78 | Illness watch | — | Missing |
| 79 | Strain target nudge | — | Missing |
| 80 | Wind-down / bedtime | Imported value only | Missing |
| 81 | Inactivity buzz | Imported values only | Missing |
| 82 | Notify only when worn / master switch | Imported values only | Missing |
| 83 | Profile (age, DOB, height, waist, steps calibration) | Imported, shown read-only | Partial |
| 84 | Units, clock format | Imported, shown read-only | Partial |
| 85 | Theme / appearance | Amara's own theme | Done |
| 86 | Power saving | Imported value only | Missing |
| 87 | Auto-detect workouts toggle | Imported value only | Partial |
| 88 | App language | — | Missing |
| 89 | Updates checker | Amara's own updater (NOOP's calls an outbound host) | Done |

## Blockers that need Taisun

- **B1: scoring engine. Resolved 2026-12-02 (Taisun chose option a).** NOOP's own `IntelligenceEngine` (vendored verbatim, 10 files) + `StrandAnalytics`/`WhoopStore`/`WhoopProtocol` (read-only path dependencies on the NOOP checkout) build into `noop-score`, staged by `scripts/prepare-sidecars.sh --noop-score` and mapped to `Contents/MacOS/noop-score`. Validation on a read-only backup of NOOP's DB, NOOP's computed rows removed first so every value is fresh: NOOP's 21-day window matches 21/21 days on all 19 dailyMetric fields (max difference 0.0) and 28/28 sleep sessions (bounds, efficiency, RHR, HRV, stage JSON). A 90-day run matches sleep 110/110 and 16 of 19 daily fields on all 84 days; recovery (49/84) and skin temp (8/84) differ on older days because NOOP learns the WHOOP 4.0 skin-temp anchor and baseline over the scan window and its older stored days came from earlier 21-day passes. Rebuilding needs Xcode and NOOP's checkout on the Mac. See `src-tauri/sidecars/noop-score/README.md`.
- **B2: hardware test.** Amara's Bluetooth sync has only been unit-tested. A real run needs NOOP quit, the strap nearby, the build gate flipped (`STRAP_SYNC_ENABLED`), and Taisun's OK to take the strap.
- **B3: Bluetooth permission.** `NSBluetoothAlwaysUsageDescription` is already in `src-tauri/Info.plist` (Muse). macOS asks once on first Bluetooth use; if Amara was already allowed for Muse, no new prompt.
- **B4: outbound hosts.** Oura cloud and the AI coach need new outbound hosts, which the hard rules forbid without Taisun.
- **Install**: nothing installed; the running Amara app is untouched.
