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
