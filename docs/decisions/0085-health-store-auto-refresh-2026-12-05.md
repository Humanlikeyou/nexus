# 0085: Amara's health store refreshes from NOOP on its own (Taisun, 2026-12-05)

**Taisun's words (Claude Code chat), asked whether Amara's copy should refresh on its own or stay manual:** "Refresh on its own".

**What runs:** `src-tauri/src/commands/whoop/refresh.rs`, started at launch. 90 s after start, then every 30 min, it checks; when Amara's store exists, Amara does not own the strap, and the last import finished 3 h or more ago, it runs the same read-only, merge-only `import::import_core` as Settings › Health data › Import again (NOOP's files are never written). The first import stays a click behind the approval dialog. A shared `IMPORT_LOCK` keeps it from running beside a manual import. Each run is one line in the unified log (`noop_import`, mode/ok/table count, no health values). `NOOP_AUTO_REFRESH=0` turns it off.

**Trade-off accepted:** each refresh copies NOOP's store (about 2.4 GB) to a private staging file and merges it; at most every 3 hours while Amara runs.
