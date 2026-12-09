# 0085: Amara's health store refreshes from NOOP on its own (Taisun, 2026-12-05)

**Taisun's words (Claude Code chat), asked whether Amara's copy should refresh on its own or stay manual:** "Refresh on its own".

**What runs:** `src-tauri/src/commands/whoop/refresh.rs`, started at launch. 90 s after start, then every 30 min, it checks; when Amara's store exists, Amara does not own the strap, and the last import finished 3 h or more ago, it runs the same read-only, merge-only `import::import_core` as Settings › Health data › Import again (NOOP's files are never written). The first import stays a click behind the approval dialog. A shared `IMPORT_LOCK` keeps it from running beside a manual import. Each run is one line in the unified log (`noop_import`, mode/ok/table count, no health values). `NOOP_AUTO_REFRESH=0` turns it off.

**Trade-off accepted:** each refresh copies NOOP's store (about 2.4 GB) to a private staging file and merges it; at most every 3 hours while Amara runs.

## Amendment 2026-12-09: today's catch-up for Stress

Taisun: "The stress page need to be a bit more active and change by the minutes if data says."
`whoop_today_tail` (refresh.rs) copies only the rows newer than Amara's newest in `hrSample`, `rrInterval`
and `gravitySample` (at most the last 36 h), reading NOOP's store READ_ONLY by primary-key range
(deviceId, ts). Same gates as the merge: Amara's store exists, Amara doesn't own the strap, never beside an
import (`IMPORT_LOCK`), and never Amara's path pointing at NOOP's own file. Body › Stress calls it, then
re-scores, every 60 s while the page is visible, and draws NOOP's half-hour steps. On the real store
(2026-12-09) the three reads are index seeks over ~4.8k rows. Tests: `tail_copies_only_newer_rows_…`
(source file byte-identical afterwards), `tail_never_reaches_past_its_window_…`.

## Amendment 2026-12-09 (2): strap takeover readiness, sync indicator, Deep Timeline

Taisun: "when i gave Amara the strap the data on the overview page goes blank. Make sure everything is ready
for amara to take over the app and i want a syncing indicator similar to noop"; "deep timeline should be more
advanced and detailed".
- Cause of the blank overview: once Amara owns the strap every reader points at Amara's store, but the
  `noop_query` database allowlist only took NOOP's folders, so the overview's reads came back `invalid_path`
  (shown as the setup state). Amara's own store is now allowed as that one exact file. Checked on real data
  with ownership simulated in a throwaway data folder: snapshot, overview queries, every timeline metric,
  RR and rhythm all read.
- The overview's driver series merge NOOP's / Amara's own daily rows (metric_series stops in May 2026).
- `whoop_today_tail` also covers skinTempSample, spo2Sample, respSample and battery. The Fitness sync
  indicator runs it once a minute while NOOP owns the strap (never once Amara does).
- Deep Timeline: buckets carry their min/max; skin temperature uses NOOP's per-strap worn anchor
  (median of in-band raws over 21 days, #938) and NOOP's 28–42 °C worn gate instead of the global 826 anchor.
