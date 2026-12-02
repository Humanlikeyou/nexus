# noop-score: Amara's NOOP scoring helper

A small command-line program that runs **NOOP's own scoring engine** (`IntelligenceEngine` plus the
`StrandAnalytics` package) against a WhoopStore SQLite file. Amara ships it inside the app at
`Contents/MacOS/noop-score` and calls it on its own health store (`<data>/health/whoop.sqlite`), so
recovery, strain, sleep stages, HRV, resting HR, steps, skin temp and the rest are computed from raw
strap data exactly as NOOP computes them. Results land under the `my-whoop-noop` device id, the same
place NOOP writes them, so every Amara screen that already reads NOOP's rows shows them unchanged.

No network, no UI, no Bluetooth. It never touches NOOP's own database: Amara passes its own store path,
and the Rust side refuses a path that resolves to NOOP's live store.

## Build

    scripts/prepare-sidecars.sh --noop-score     # builds and stages binaries/noop-score-aarch64-apple-darwin

Needs Xcode (Swift 6) and NOOP's checkout at `~/projects/noop-lucid-current` (or `NOOP_SRC=...`), which
is read only. SwiftPM writes its build output under this folder's `.build/` (git-ignored).

## Use

    noop-score score --store <whoop.sqlite> [--prefs <noop-settings.json>] [--days 21] [--detail]
    noop-score version

`--detail` (1.1.0) adds `"charge"` to the JSON line: for each day of the pass, the engine's own Charge
confidence (`calibrating` / `building` / `solid`), the ordered "what shaped it" drivers
(`RecoveryScorer.chargeDrivers`: label, signed points, value, baseline, verdict) and the relative skin-temp
marker, taken from `IntelligenceEngine.results` of the same pass. Scores are unchanged by the flag.
Amara keeps them in `<data>/health/charge-detail.sqlite` (`commands/whoop/charge.rs`): rows are stored only
when their recovery matches the stored score, and the daily backfill scores a private temporary copy, never
the real store.

Prints one JSON line. `--prefs` is Amara's copy of NOOP's non-secret settings (profile age, sex,
height, weight, baseline epochs, sleep flags); they are loaded in memory only. The default 21-day
window is the same one NOOP's app uses after a sync.

## Validation (2026-12-02)

1. Snapshot NOOP's DB read-only: `sqlite3 "file:$DB?mode=ro" ".backup /tmp/noop-score-val/copy.sqlite"`.
2. Move NOOP's stored `my-whoop-noop` dailyMetric and sleepSession rows into `baseline.sqlite`, and delete
   them (non-edited) from the copy so every compared value is freshly computed.
3. `noop-score score --store copy.sqlite --prefs prefs.json --days 21`
4. `python3 validate.py copy.sqlite baseline.sqlite`

Result, 21-day window (the window NOOP itself last scored): 21/21 days match on all 19 daily fields
(max abs difference 0.0 on recovery, strain, HRV, skin temp), and 28/28 sleep sessions match on bounds,
efficiency, RHR, HRV and stage JSON.

A 90-day run matches sleep exactly (110/110 common sessions) and 16 of the 19 daily fields on all
84 days, but recovery (49/84) and skin temp (8/84) differ on older days. That is expected: NOOP
learns the WHOOP 4.0 skin-temp anchor and baseline over the scan window, and its stored older days
were written by earlier 21-day passes. Scoring in the same 21-day window reproduces them exactly.
