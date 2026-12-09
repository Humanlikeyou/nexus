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
