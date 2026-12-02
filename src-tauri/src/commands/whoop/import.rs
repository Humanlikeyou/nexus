//! One-time (and safely repeatable) import of ALL NOOP history into Amara's own store.
//!
//! 1. The NOOP store is opened READ_ONLY and copied with the SQLite backup API to a private staging file
//!    in `<data>/health/` (a consistent snapshot even while NOOP is writing). NOOP's files are never
//!    written, locked, checkpointed or moved.
//! 2. First import: the verified staging copy becomes `<data>/health/whoop.sqlite`.
//!    Later imports (while NOOP still runs during the parity weeks): every table is merged by NOOP's
//!    primary keys. Raw sample tables are `INSERT OR IGNORE`; NOOP-computed tables (daily metrics, sleep,
//!    workouts, journal, lift log, lab markers …) are `INSERT OR REPLACE` so NOOP's latest scores win,
//!    unless Amara already owns the strap, then nothing in Amara's store is overwritten.
//! 3. Count check per table: rows in the snapshot, rows in Amara's store, and snapshot rows whose key is
//!    missing from Amara's store (must be 0). The report is saved as `<data>/health/last-import.json`.
//!
//! Re-running is idempotent: the second run adds nothing and the counts still match.

use rusqlite::{backup::Backup, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const RAW_TABLES: &[&str] = &[
    "hrSample", "rrInterval", "gravitySample", "respSample", "skinTempSample", "spo2Sample", "ppgHrSample",
    "ppgWaveformSample", "stepSample", "sleepStateSample", "v18AuxSample", "battery", "event", "rawBatch",
    "appleStepHour",
];
pub const REPORT_NAME: &str = "last-import.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportTable {
    pub name: String,
    pub source_rows: i64,
    pub amara_rows: i64,
    pub missing: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    /// "copy" (first import) or "merge".
    pub mode: String,
    pub ok: bool,
    pub finished_at: i64,
    pub source_bytes: i64,
    pub tables: Vec<ImportTable>,
}

struct Staging(PathBuf, bool);
impl Drop for Staging {
    fn drop(&mut self) {
        if !self.1 {
            let _ = std::fs::remove_file(&self.0);
        }
        for s in ["-wal", "-shm", "-journal"] {
            let _ = std::fs::remove_file(format!("{}{s}", self.0.display()));
        }
    }
}

fn file_bytes(p: &Path) -> i64 {
    let wal = PathBuf::from(format!("{}-wal", p.display()));
    [p.to_path_buf(), wal].iter().filter_map(|f| std::fs::metadata(f).ok()).map(|m| m.len() as i64).sum()
}

pub fn free_bytes(dir: &Path) -> Option<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(dir.as_os_str().as_bytes()).ok()?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: c is a valid NUL-terminated path and s is a properly sized out-parameter.
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return None;
    }
    Some(s.f_bavail as u64 * s.f_frsize as u64)
}

fn tables(conn: &Connection, schema: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let mut st = conn.prepare(&format!(
        "SELECT name, sql FROM {schema}.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ))?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

fn columns(conn: &Connection, schema: &str, table: &str) -> rusqlite::Result<Vec<(String, i64)>> {
    let mut st = conn.prepare(&format!("PRAGMA {schema}.table_info(\"{table}\")"))?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, i64>(5)?)))?;
    rows.collect()
}

fn q(id: &str) -> String {
    format!("\"{}\"", id.replace('"', "\"\""))
}

fn count(conn: &Connection, schema: &str, table: &str) -> rusqlite::Result<i64> {
    conn.query_row(&format!("SELECT count(*) FROM {schema}.{}", q(table)), [], |r| r.get(0))
}

/// Snapshot rows whose primary key is not in Amara's store (`main`). Tables without a key compare counts.
fn missing(conn: &Connection, table: &str) -> rusqlite::Result<i64> {
    let pk: Vec<String> = columns(conn, "src", table)?.into_iter().filter(|(_, p)| *p > 0).map(|(c, _)| c).collect();
    if pk.is_empty() {
        let d = count(conn, "src", table)? - count(conn, "main", table)?;
        return Ok(d.max(0));
    }
    let on = pk.iter().map(|c| format!("d.{0} IS s.{0}", q(c))).collect::<Vec<_>>().join(" AND ");
    conn.query_row(
        &format!("SELECT count(*) FROM src.{t} s WHERE NOT EXISTS (SELECT 1 FROM main.{t} d WHERE {on})", t = q(table)),
        [],
        |r| r.get(0),
    )
}

/// The whole import. `amara_owns`: never overwrite Amara's rows. `free`: free bytes in the data folder.
pub fn import_core(src: &Path, health_dir: &Path, amara_owns: bool, free: Option<u64>, now: i64) -> Result<ImportReport, String> {
    if !src.is_file() {
        return Err("The NOOP health store was not found; nothing was imported.".into());
    }
    let src_bytes = file_bytes(src);
    std::fs::create_dir_all(health_dir).map_err(|_| "Amara's health folder could not be created.".to_string())?;
    let dest = health_dir.join("whoop.sqlite");
    let need = (src_bytes as u64).saturating_mul(if dest.exists() { 2 } else { 1 }) + 512 * 1024 * 1024;
    match free {
        Some(f) if f >= need => {}
        Some(_) => return Err(format!("Not enough free disk space: the import needs about {} GB free.", need / 1_000_000_000 + 1)),
        None => return Err("Free disk space could not be checked; nothing was imported.".into()),
    }

    // 1. Read-only snapshot into a private staging file.
    let staging = health_dir.join(format!(".import-staging-{}.sqlite", uuid::Uuid::new_v4()));
    let mut guard = Staging(staging.clone(), false);
    {
        let from = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|_| "The NOOP store could not be opened read-only.".to_string())?;
        from.busy_timeout(std::time::Duration::from_secs(10)).ok();
        let mut to = Connection::open(&staging).map_err(|_| "The staging copy could not be created.".to_string())?;
        Backup::new(&from, &mut to)
            .and_then(|b| b.run_to_completion(4096, std::time::Duration::from_millis(0), None))
            .map_err(|_| "Copying the NOOP store failed; nothing was imported.".to_string())?;
        let qc: String = to.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(|_| "The copy could not be checked.".to_string())?;
        if qc != "ok" {
            return Err("The copy of the NOOP store did not pass its integrity check; nothing was imported.".into());
        }
    }

    // 2. Copy or merge.
    let mode = if dest.exists() { "merge" } else { "copy" };
    if mode == "copy" {
        std::fs::rename(&staging, &dest).map_err(|_| "The copy could not be published.".to_string())?;
        // The verified copy is now Amara's store; count against a second read-only snapshot open.
        guard.1 = true;
    }
    let mut conn = Connection::open(&dest).map_err(|_| "Amara's health store could not be opened.".to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(10)).ok();
    let src_for_counts = if mode == "copy" { dest.clone() } else { staging.clone() };
    conn.execute("ATTACH DATABASE ?1 AS src", [src_for_counts.to_string_lossy().to_string()])
        .map_err(|_| "The copy could not be attached.".to_string())?;
    let src_tables = tables(&conn, "src").map_err(|e| format!("Reading the copy failed: {e}"))?;
    if mode == "merge" {
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let have: std::collections::HashSet<String> = tables(&tx, "main").map_err(|e| e.to_string())?.into_iter().map(|(n, _)| n).collect();
        for (name, sql) in &src_tables {
            if !have.contains(name) {
                tx.execute_batch(sql).map_err(|e| format!("Creating {name} failed: {e}"))?;
            }
            let dest_cols: std::collections::HashSet<String> = columns(&tx, "main", name).map_err(|e| e.to_string())?.into_iter().map(|(c, _)| c).collect();
            let src_cols = columns(&tx, "src", name).map_err(|e| e.to_string())?;
            for (c, _) in &src_cols {
                if !dest_cols.contains(c) {
                    tx.execute_batch(&format!("ALTER TABLE main.{} ADD COLUMN {}", q(name), q(c))).map_err(|e| e.to_string())?;
                }
            }
            let cols = src_cols.iter().map(|(c, _)| q(c)).collect::<Vec<_>>().join(", ");
            let verb = if amara_owns || RAW_TABLES.contains(&name.as_str()) { "INSERT OR IGNORE" } else { "INSERT OR REPLACE" };
            tx.execute_batch(&format!("{verb} INTO main.{t} ({cols}) SELECT {cols} FROM src.{t}", t = q(name)))
                .map_err(|e| format!("Merging {name} failed: {e}"))?;
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    // 3. Count check.
    let mut out = Vec::new();
    for (name, _) in &src_tables {
        let source_rows = count(&conn, "src", name).map_err(|e| e.to_string())?;
        let amara_rows = count(&conn, "main", name).map_err(|e| e.to_string())?;
        let miss = if mode == "copy" { 0 } else { missing(&conn, name).map_err(|e| e.to_string())? };
        out.push(ImportTable { name: name.clone(), source_rows, amara_rows, missing: miss });
    }
    conn.execute("DETACH DATABASE src", []).ok();
    let ok = out.iter().all(|t| t.missing == 0 && t.amara_rows >= t.source_rows);
    let report = ImportReport { mode: mode.into(), ok, finished_at: now, source_bytes: src_bytes, tables: out };
    if let Ok(j) = serde_json::to_vec_pretty(&report) {
        let _ = std::fs::write(health_dir.join(REPORT_NAME), j);
    }
    drop(guard);
    Ok(report)
}

pub fn last_report(health_dir: &Path) -> Option<ImportReport> {
    serde_json::from_slice(&std::fs::read(health_dir.join(REPORT_NAME)).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("amara-noop-import-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn fake_noop(path: &Path, hr_rows: i64, recovery: f64) {
        let c = Connection::open(path).unwrap();
        c.execute_batch(super::super::store::SCHEMA).unwrap();
        c.execute_batch(r#"CREATE TABLE IF NOT EXISTS "dailyMetric" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "recovery" DOUBLE, PRIMARY KEY ("deviceId", "day"));
            CREATE TABLE IF NOT EXISTS "journal" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "question" TEXT NOT NULL, "answeredYes" INTEGER NOT NULL, "notes" TEXT, "numericValue" DOUBLE, PRIMARY KEY ("deviceId", "day", "question"));"#).unwrap();
        for i in 0..hr_rows {
            c.execute("INSERT OR IGNORE INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, 60)", [1_700_000_000 + i]).unwrap();
        }
        c.execute("INSERT OR REPLACE INTO dailyMetric VALUES ('my-whoop', '2026-12-01', ?1)", [recovery]).unwrap();
        c.execute("INSERT OR IGNORE INTO journal VALUES ('my-whoop', '2026-12-01', 'Alcohol', 0, NULL, NULL)", []).unwrap();
    }

    #[test]
    fn first_import_copies_and_counts_match() {
        let d = tmp();
        let src = d.join("noop.sqlite");
        fake_noop(&src, 50, 70.0);
        let before = std::fs::read(&src).unwrap();
        let r = import_core(&src, &d.join("health"), false, Some(u64::MAX), 1).unwrap();
        assert_eq!(r.mode, "copy");
        assert!(r.ok);
        let hr = r.tables.iter().find(|t| t.name == "hrSample").unwrap();
        assert_eq!((hr.source_rows, hr.amara_rows), (50, 50));
        assert_eq!(std::fs::read(&src).unwrap(), before, "the NOOP store must not change");
        assert!(last_report(&d.join("health")).unwrap().ok);
        assert!(std::fs::read_dir(d.join("health")).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().starts_with(".import-staging")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn rerun_is_idempotent_and_merges_new_rows_and_newer_scores() {
        let d = tmp();
        let src = d.join("noop.sqlite");
        let health = d.join("health");
        fake_noop(&src, 10, 50.0);
        import_core(&src, &health, false, Some(u64::MAX), 1).unwrap();
        fake_noop(&src, 25, 80.0); // NOOP kept syncing and rescored the day
        let r = import_core(&src, &health, false, Some(u64::MAX), 2).unwrap();
        assert_eq!(r.mode, "merge");
        assert!(r.ok);
        let hr = r.tables.iter().find(|t| t.name == "hrSample").unwrap();
        assert_eq!((hr.source_rows, hr.amara_rows, hr.missing), (25, 25, 0));
        let again = import_core(&src, &health, false, Some(u64::MAX), 3).unwrap();
        assert_eq!(again.tables, r.tables);
        let c = Connection::open(health.join("whoop.sqlite")).unwrap();
        let rec: f64 = c.query_row("SELECT recovery FROM dailyMetric", [], |r| r.get(0)).unwrap();
        assert_eq!(rec, 80.0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn amara_owned_rows_are_never_overwritten() {
        let d = tmp();
        let src = d.join("noop.sqlite");
        let health = d.join("health");
        fake_noop(&src, 1, 50.0);
        import_core(&src, &health, false, Some(u64::MAX), 1).unwrap();
        Connection::open(health.join("whoop.sqlite")).unwrap().execute("UPDATE dailyMetric SET recovery = 99", []).unwrap();
        import_core(&src, &health, true, Some(u64::MAX), 2).unwrap();
        let rec: f64 = Connection::open(health.join("whoop.sqlite")).unwrap().query_row("SELECT recovery FROM dailyMetric", [], |r| r.get(0)).unwrap();
        assert_eq!(rec, 99.0);
        let _ = std::fs::remove_dir_all(d);
    }

    /// Real-data check, run by hand only: `NOOP_IMPORT_SRC=<copy of NOOP's store> NOOP_IMPORT_HEALTH=<scratch dir>
    /// cargo test --lib real_import -- --ignored --nocapture`. Prints table names and row counts only.
    #[test]
    #[ignore]
    fn real_import() {
        let src = PathBuf::from(std::env::var("NOOP_IMPORT_SRC").unwrap());
        let health = PathBuf::from(std::env::var("NOOP_IMPORT_HEALTH").unwrap());
        for round in 0..2 {
            let t = std::time::Instant::now();
            let r = import_core(&src, &health, false, free_bytes(&health.parent().unwrap()), round).unwrap();
            println!("round {round}: mode={} ok={} secs={}", r.mode, r.ok, t.elapsed().as_secs());
            for x in &r.tables {
                println!("  {:<22} source={:>9} amara={:>9} missing={}", x.name, x.source_rows, x.amara_rows, x.missing);
            }
        }
    }

    #[test]
    fn refuses_without_space_or_source() {
        let d = tmp();
        let src = d.join("noop.sqlite");
        assert!(import_core(&src, &d.join("health"), false, Some(u64::MAX), 1).is_err());
        fake_noop(&src, 1, 1.0);
        assert!(import_core(&src, &d.join("health"), false, Some(10), 1).unwrap_err().contains("disk space"));
        assert!(import_core(&src, &d.join("health"), false, None, 1).is_err());
        let _ = std::fs::remove_dir_all(d);
    }
}
