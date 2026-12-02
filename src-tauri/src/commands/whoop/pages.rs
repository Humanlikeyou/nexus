//! The rest of NOOP's pages on Amara's own store (`<data>/health/whoop.sqlite`): a nap added by hand,
//! a workout's heart-rate trace, every metric key for Explore, CSV export, local backups, "Your data,
//! fused", editable settings and the Test Centre. Plain SQL and files only. Never NOOP's database, the
//! strap or the network.
//!
//! Written on the Linux box while the Mac was offline. The `*_core` functions have unit tests here;
//! the `#[tauri::command]` wrappers (dialogs, paths) still need a run on the Mac.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use super::features::{blocking, open_store, store_path, MonitorPoint};
use super::score;

const COMPUTED: &str = "my-whoop-noop";
const STRAP: &str = "my-whoop";

// ── Sleep: add a nap by hand (NOOP Repository.addManualNap, #508) ──

/// NOOP's rule (SleepEditGuard): the nap can't end in the future or invert. Stored under the computed
/// source as its own session with `userEdited = 1`, staged as one awake block until NOOP's staging
/// re-stages it from raw (the scoring helper's post-sync self-heal on the Mac). No-op if one already
/// starts at that second.
pub(crate) fn nap_add_core(c: &Connection, start: i64, end: i64, now: i64) -> Result<bool, String> {
    let end = end.min(now);
    if end <= start || end - start > 6 * 3600 || end - start < 10 * 60 {
        return Err("A nap is 10 minutes to 6 hours and can't end in the future.".into());
    }
    let stages = format!(r#"[{{"end":{end},"stage":"wake","start":{start}}}]"#);
    let n = c
        .execute(
            "INSERT OR IGNORE INTO sleepSession (deviceId, startTs, endTs, efficiency, restingHr, avgHrv, stagesJSON, userEdited, startTsAdjusted) VALUES (?1, ?2, ?3, NULL, NULL, NULL, ?4, 1, NULL)",
            params![COMPUTED, start, end, stages],
        )
        .map_err(|e| e.to_string())?;
    Ok(n == 1)
}

#[tauri::command]
#[specta::specta]
pub async fn noop_nap_add(start_ts: i64, end_ts: i64) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp();
    let added = blocking(move || nap_add_core(&open_store()?, start_ts, end_ts, now)).await?;
    if added {
        score::spawn_background(3);
    }
    Ok(added)
}

// ── Workouts: heart-rate trace ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HrPoint {
    pub ts: i64,
    pub bpm: f64,
}

/// Strap heart rate over a window, averaged into at most ~240 buckets (at least 5 s each).
pub(crate) fn hr_trace_core(c: &Connection, start: i64, end: i64) -> Result<Vec<HrPoint>, String> {
    if end <= start || end - start > 24 * 3600 {
        return Err("Pick a window under a day.".into());
    }
    let bucket = ((end - start) / 240).max(5);
    let mut st = c
        .prepare("SELECT (ts / ?3) * ?3 AS b, AVG(bpm) FROM hrSample WHERE deviceId = ?4 AND ts >= ?1 AND ts <= ?2 AND bpm > 0 GROUP BY b ORDER BY b")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map(params![start, end, bucket, STRAP], |r| Ok(HrPoint { ts: r.get(0)?, bpm: r.get(1)? }))
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_workout_hr(start_ts: i64, end_ts: i64) -> Result<Vec<HrPoint>, String> {
    blocking(move || hr_trace_core(&open_store()?, start_ts, end_ts)).await
}

// ── Explore: every metric NOOP stores ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MetricKeyInfo {
    pub key: String,
    /// "daily" (a dailyMetric column) or "series" (a metricSeries key)
    pub source: String,
    pub count: u32,
    pub last_day: Option<String>,
}

/// dailyMetric columns NOOP charts in its Metric Explorer (numbers only; raw sensor codes left out).
pub(crate) const DAILY_COLUMNS: &[&str] = &[
    "totalSleepMin", "efficiency", "deepMin", "remMin", "lightMin", "disturbances", "restingHr", "avgHrv", "recovery", "strain",
    "exerciseCount", "spo2Pct", "skinTempDevC", "respRateBpm", "steps", "activeKcalEst", "avgSdnn", "skinTempC",
];

/// Does the store hold days imported from a WHOOP export (`importSource`, whoop/export.rs)?
fn has_export_days(c: &Connection) -> bool {
    c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='importSource')", [], |r| r.get::<_, bool>(0)).unwrap_or(false)
}

/// Daily values for Trends: the computed rows, plus days imported from a WHOOP export (stored under the strap id)
/// that have no computed row. The strap and NOOP's scores always win a day; with no export imported this is the
/// computed rows alone.
fn daily_src(c: &Connection, col: &str) -> String {
    let base = format!(r#"SELECT day, "{col}" AS v FROM dailyMetric WHERE deviceId = '{COMPUTED}'"#);
    if !has_export_days(c) {
        return base;
    }
    format!(
        r#"{base} UNION ALL SELECT d.day, d."{col}" FROM dailyMetric d WHERE d.deviceId = '{STRAP}'
           AND EXISTS (SELECT 1 FROM importSource i WHERE i.kind = 'dailyMetric' AND i.source = 'whoop-export' AND i.deviceId = d.deviceId AND i.k1 = d.day)
           AND NOT EXISTS (SELECT 1 FROM dailyMetric k WHERE k.deviceId = '{COMPUTED}' AND k.day = d.day)"#
    )
}

fn series_src(c: &Connection) -> String {
    let base = format!("SELECT day, key, value FROM metricSeries WHERE deviceId = '{COMPUTED}'");
    if !has_export_days(c) {
        return base;
    }
    format!(
        "{base} UNION ALL SELECT s.day, s.key, s.value FROM metricSeries s WHERE s.deviceId = '{STRAP}'
           AND EXISTS (SELECT 1 FROM importSource i WHERE i.kind = 'dailyMetric' AND i.source = 'whoop-export' AND i.deviceId = s.deviceId AND i.k1 = s.day)
           AND NOT EXISTS (SELECT 1 FROM metricSeries k WHERE k.deviceId = '{COMPUTED}' AND k.day = s.day AND k.key = s.key)"
    )
}

pub(crate) fn metric_catalog_core(c: &Connection) -> Result<Vec<MetricKeyInfo>, String> {
    let mut out = Vec::new();
    for col in DAILY_COLUMNS {
        let sql = format!("SELECT COUNT(v), MAX(CASE WHEN v IS NOT NULL THEN day END) FROM ({})", daily_src(c, col));
        let (n, last): (u32, Option<String>) = c.query_row(&sql, [], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
        if n > 0 {
            out.push(MetricKeyInfo { key: (*col).into(), source: "daily".into(), count: n, last_day: last });
        }
    }
    let mut st = c
        .prepare(&format!("SELECT key, COUNT(*), MAX(day) FROM ({}) GROUP BY key ORDER BY key", series_src(c)))
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map([], |r| Ok(MetricKeyInfo { key: r.get(0)?, source: "series".into(), count: r.get(1)?, last_day: r.get(2)? }))
        .map_err(|e| e.to_string())?;
    out.extend(rows.filter_map(Result::ok));
    Ok(out)
}

pub(crate) fn metric_any_core(c: &Connection, key: &str, source: &str, days: u32) -> Result<Vec<MonitorPoint>, String> {
    let days = days.clamp(7, 3650) as i64;
    let map = |r: &rusqlite::Row| Ok(MonitorPoint { day: r.get(0)?, value: r.get(1)? });
    let mut v: Vec<MonitorPoint> = match source {
        "daily" if DAILY_COLUMNS.contains(&key) => {
            let sql = format!("SELECT day, v FROM ({}) WHERE v IS NOT NULL ORDER BY day DESC LIMIT ?1", daily_src(c, key));
            let mut st = c.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = st.query_map(params![days], map).map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        }
        "series" => {
            let sql = format!("SELECT day, value FROM ({}) WHERE key = ?1 ORDER BY day DESC LIMIT ?2", series_src(c));
            let mut st = c.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = st.query_map(params![key, days], map).map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        }
        _ => return Err("Unknown metric.".into()),
    };
    v.reverse();
    Ok(v)
}

#[tauri::command]
#[specta::specta]
pub async fn noop_metric_catalog() -> Result<Vec<MetricKeyInfo>, String> {
    blocking(|| metric_catalog_core(&open_store()?)).await
}

#[tauri::command]
#[specta::specta]
pub async fn noop_metric_any(key: String, source: String, days: Option<u32>) -> Result<Vec<MonitorPoint>, String> {
    blocking(move || metric_any_core(&open_store()?, &key, &source, days.unwrap_or(365))).await
}

// ── Trends: CSV export to a file the user picks ──

pub(crate) fn safe_csv(text: &str) -> Result<(), String> {
    if text.len() > 20_000_000 || !text.is_char_boundary(text.len()) {
        return Err("That export is too big.".into());
    }
    Ok(())
}

/// Save text (a CSV built on screen) to a file the user picks. Local only.
#[tauri::command]
#[specta::specta]
pub async fn noop_save_csv(app: tauri::AppHandle, name: String, text: String) -> Result<Option<String>, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    safe_csv(&text)?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut d = app.dialog().file().set_title("Save CSV").set_file_name(&name).add_filter("CSV", &["csv"]);
        if let Some(w) = app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        d.blocking_save_file()
    })
    .await
    .map_err(|_| "The save dialog couldn't open.".to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    std::fs::write(&path, text).map_err(|_| "Couldn't write that file.".to_string())?;
    Ok(Some(path.display().to_string()))
}

// ── Backup (local only): VACUUM INTO a dated copy beside the store ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub name: String,
    pub bytes: f64,
    pub modified: i64,
}

pub(crate) fn backup_dir(health: &Path) -> PathBuf {
    health.join("backups")
}

pub(crate) fn backup_core(c: &Connection, dir: &Path, stamp: &str) -> Result<BackupFile, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = format!("whoop-{stamp}.sqlite");
    let dest = dir.join(&name);
    if dest.exists() {
        return Err("A backup with that time already exists.".into());
    }
    c.execute("VACUUM INTO ?1", [dest.to_string_lossy()]).map_err(|e| e.to_string())?;
    let m = std::fs::metadata(&dest).map_err(|e| e.to_string())?;
    Ok(BackupFile { name, bytes: m.len() as f64, modified: chrono::Utc::now().timestamp() })
}

pub(crate) fn list_backups(dir: &Path) -> Vec<BackupFile> {
    let mut v: Vec<BackupFile> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_string_lossy().ends_with(".sqlite"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
            Some(BackupFile { name: e.file_name().to_string_lossy().into(), bytes: m.len() as f64, modified })
        })
        .collect();
    v.sort_by(|a, b| b.name.cmp(&a.name));
    v
}

#[tauri::command]
#[specta::specta]
pub async fn noop_backup_now() -> Result<BackupFile, String> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    blocking(move || backup_core(&open_store()?, &backup_dir(&score::health_dir()), &stamp)).await
}

#[tauri::command]
#[specta::specta]
pub async fn noop_backups() -> Vec<BackupFile> {
    list_backups(&backup_dir(&score::health_dir()))
}

// ── Your data, fused: what each source recorded on one day ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FusedRow {
    pub table: String,
    pub device_id: String,
    pub rows: u32,
}

const TS_TABLES: &[&str] = &["hrSample", "rrInterval", "spo2Sample", "skinTempSample", "respSample", "stepSample", "battery", "event", "workout", "sleepSession", "appleStepHour"];
const DAY_TABLES: &[&str] = &["dailyMetric", "metricSeries", "journal", "appleDaily", "labMarker", "scoreInputProvenance"];

pub(crate) fn fused_day_core(c: &Connection, day: &str, tz_offset_s: i64) -> Result<Vec<FusedRow>, String> {
    if !super::features::valid_day(day) {
        return Err("Pick a day.".into());
    }
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|e| e.to_string())?;
    let start = d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() - tz_offset_s;
    let end = start + 86_400;
    let mut out = Vec::new();
    for t in TS_TABLES.iter().chain(DAY_TABLES) {
        let exists: Option<String> = c.query_row("SELECT name FROM sqlite_master WHERE type='table' AND name=?1", [t], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
        if exists.is_none() {
            continue;
        }
        let ts_col = if *t == "workout" || *t == "sleepSession" { "startTs" } else { "ts" };
        let sql = if TS_TABLES.contains(t) {
            format!(r#"SELECT deviceId, COUNT(*) FROM "{t}" WHERE "{ts_col}" >= ?1 AND "{ts_col}" < ?2 GROUP BY deviceId"#)
        } else {
            format!(r#"SELECT deviceId, COUNT(*) FROM "{t}" WHERE day = ?3 GROUP BY deviceId"#)
        };
        let mut st = c.prepare(&sql).map_err(|e| e.to_string())?;
        let p = if TS_TABLES.contains(t) { params![start, end] } else { params![day] };
        // ?3 only exists in the day query, so bind it as ?1 there.
        let sql_fix;
        let mut st2;
        let rows = if TS_TABLES.contains(t) {
            st.query_map(p, |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?))).map_err(|e| e.to_string())?.filter_map(Result::ok).collect::<Vec<_>>()
        } else {
            sql_fix = sql.replace("?3", "?1");
            st2 = c.prepare(&sql_fix).map_err(|e| e.to_string())?;
            st2.query_map(params![day], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?))).map_err(|e| e.to_string())?.filter_map(Result::ok).collect()
        };
        out.extend(rows.into_iter().map(|(device_id, rows)| FusedRow { table: (*t).into(), device_id, rows }));
    }
    Ok(out)
}

#[tauri::command]
#[specta::specta]
pub async fn noop_fused_day(day: String) -> Result<Vec<FusedRow>, String> {
    blocking(move || fused_day_core(&open_store()?, &day, 9 * 3600)).await
}

// ── Settings: edit Amara's copy of NOOP's settings where NOOP lets the user ──

/// Keys NOOP's Settings screen lets the user change (profile, units, notifications, sleep, lucid).
/// Secrets never pass: `extra::keep_key` must also accept the key.
pub(crate) const EDITABLE_PREFIXES: &[&str] = &["profile.", "units.", "notif.", "sleep.", "lucidDream.", "strain.", "hydration.", "caffeine."];

pub(crate) fn settings_set_core(path: &Path, key: &str, value: serde_json::Value) -> Result<(), String> {
    if !EDITABLE_PREFIXES.iter().any(|p| key.starts_with(p)) || !super::extra::keep_key(key) {
        return Err("That setting can't be changed here.".into());
    }
    if !(value.is_boolean() || value.is_number() || value.is_string() || value.is_null()) {
        return Err("Settings are plain values.".into());
    }
    let mut map: serde_json::Map<String, serde_json::Value> = std::fs::read(path).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default();
    if value.is_null() {
        map.remove(key);
    } else {
        map.insert(key.into(), value);
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&map).unwrap_or_default()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_settings_set(key: String, value: serde_json::Value) -> Result<(), String> {
    let p = score::health_dir().join("noop-settings.json");
    blocking(move || settings_set_core(&p, &key, value)).await
}

// ── Test Centre: checks Amara can run on its own store ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

const NEEDED_TABLES: &[&str] = &["hrSample", "rrInterval", "dailyMetric", "sleepSession", "workout", "metricSeries", "journal"];

pub(crate) fn test_centre_core(c: &Connection) -> Vec<CheckResult> {
    let mut out = Vec::new();
    let ic: String = c.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).unwrap_or_else(|e| e.to_string());
    out.push(CheckResult { name: "Store integrity".into(), ok: ic == "ok", detail: ic });
    for t in NEEDED_TABLES {
        let n: Result<i64, _> = c.query_row(&format!(r#"SELECT COUNT(*) FROM (SELECT 1 FROM "{t}" LIMIT 1)"#), [], |r| r.get(0));
        out.push(CheckResult { name: format!("Table {t}"), ok: n.is_ok(), detail: match n { Ok(1) => "has rows".into(), Ok(_) => "empty".into(), Err(_) => "missing".into() } });
    }
    let last: Option<String> = c.query_row("SELECT MAX(day) FROM dailyMetric WHERE deviceId = ?1", [COMPUTED], |r| r.get(0)).ok().flatten();
    out.push(CheckResult { name: "Latest scored day".into(), ok: last.is_some(), detail: last.unwrap_or_else(|| "none".into()) });
    out
}

#[tauri::command]
#[specta::specta]
pub async fn noop_test_centre() -> Result<Vec<CheckResult>, String> {
    let helper = score::helper_path().is_some();
    let store = store_path().is_file();
    let mut v = vec![
        CheckResult { name: "Scoring helper bundled".into(), ok: helper, detail: if helper { "found".into() } else { "missing".into() } },
        CheckResult { name: "Health store".into(), ok: store, detail: if store { "found".into() } else { "not imported yet".into() } },
        CheckResult { name: "Strap sync switch".into(), ok: true, detail: if super::sync::STRAP_SYNC_ENABLED { "on".into() } else { "off (NOOP owns the strap)".into() } },
    ];
    if store {
        v.extend(blocking(|| Ok(test_centre_core(&open_store()?))).await?);
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TmpDir(PathBuf);
    impl TmpDir {
        fn path(&self) -> &Path { &self.0 }
    }
    impl Drop for TmpDir {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }
    fn tmp() -> TmpDir {
        let d = std::env::temp_dir().join(format!("amara-pages-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        TmpDir(d)
    }

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("testdata/noop-schema-min.sql")).unwrap();
        c
    }

    #[test]
    fn nap_follows_noops_guard_and_is_idempotent() {
        let c = db();
        let now = 1_764_650_000;
        assert!(nap_add_core(&c, now - 3600, now - 1800, now).unwrap());
        assert!(!nap_add_core(&c, now - 3600, now - 1800, now).unwrap());
        assert!(nap_add_core(&c, now - 60, now + 3600, now).is_err()); // clamps to now → 1 min, too short
        let (dev, edited, stages): (String, i64, String) = c.query_row("SELECT deviceId, userEdited, stagesJSON FROM sleepSession", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((dev.as_str(), edited), (COMPUTED, 1));
        assert_eq!(stages, format!(r#"[{{"end":{},"stage":"wake","start":{}}}]"#, now - 1800, now - 3600));
    }

    #[test]
    fn hr_trace_buckets_strap_samples() {
        let c = db();
        for i in 0..600 {
            c.execute("INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, ?2)", params![1000 + i, 100 + (i % 2)]).unwrap();
        }
        c.execute("INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('other', 1001, 200)", []).unwrap();
        let t = hr_trace_core(&c, 1000, 1600).unwrap();
        assert_eq!(t.len(), 120);
        assert!(t.iter().all(|p| (p.bpm - 100.4).abs() < 0.61));
        assert!(hr_trace_core(&c, 10, 5).is_err());
    }

    #[test]
    fn catalog_and_series() {
        let c = db();
        c.execute("INSERT INTO dailyMetric (deviceId, day, recovery, steps) VALUES ('my-whoop-noop','2026-11-30',60,8000),('my-whoop-noop','2026-12-01',70,NULL)", []).unwrap();
        c.execute("INSERT INTO metricSeries (deviceId, day, key, value) VALUES ('my-whoop-noop','2026-12-01','vo2max_est',44)", []).unwrap();
        let cat = metric_catalog_core(&c).unwrap();
        let keys: Vec<_> = cat.iter().map(|k| (k.key.as_str(), k.count)).collect();
        assert_eq!(keys, vec![("recovery", 2), ("steps", 1), ("vo2max_est", 1)]);
        let s = metric_any_core(&c, "recovery", "daily", 30).unwrap();
        assert_eq!(s.iter().map(|p| p.value).collect::<Vec<_>>(), vec![60.0, 70.0]);
        assert_eq!(metric_any_core(&c, "vo2max_est", "series", 30).unwrap().len(), 1);
        assert!(metric_any_core(&c, "x; DROP TABLE dailyMetric", "daily", 30).is_err());
    }

    #[test]
    fn trends_include_imported_whoop_export_days_but_computed_rows_win() {
        let c = db();
        c.execute_batch(
            "CREATE TABLE importSource (kind TEXT NOT NULL, deviceId TEXT NOT NULL, k1 TEXT NOT NULL, k2 TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, digest TEXT NOT NULL, importedAt INTEGER NOT NULL, PRIMARY KEY (kind, deviceId, k1, k2));
             INSERT INTO dailyMetric (deviceId, day, recovery) VALUES ('my-whoop-noop','2026-11-30',60),('my-whoop','2026-11-30',99),('my-whoop','2026-11-01',40),('my-whoop','2026-10-31',30),('my-whoop','2026-10-30',20);
             INSERT INTO importSource VALUES ('dailyMetric','my-whoop','2026-11-30','','whoop-export','x',1),('dailyMetric','my-whoop','2026-11-01','','whoop-export','x',1),('dailyMetric','my-whoop','2026-10-31','','whoop-export','x',1);
             INSERT INTO metricSeries (deviceId, day, key, value) VALUES ('my-whoop','2026-11-01','hrv',70),('my-whoop','2026-10-30','hrv',50),('my-whoop-noop','2026-11-30','hrv',65);",
        )
        .unwrap();
        // 11-30: the computed 60 wins over the import's 99; 11-01 and 10-31 are imported; 10-30 was not imported by the export
        let s = metric_any_core(&c, "recovery", "daily", 30).unwrap();
        assert_eq!(s.iter().map(|p| (p.day.as_str(), p.value)).collect::<Vec<_>>(), vec![("2026-10-31", 30.0), ("2026-11-01", 40.0), ("2026-11-30", 60.0)]);
        assert_eq!(metric_any_core(&c, "hrv", "series", 30).unwrap().len(), 2);
        let cat = metric_catalog_core(&c).unwrap();
        assert!(cat.iter().any(|k| k.key == "recovery" && k.count == 3 && k.last_day.as_deref() == Some("2026-11-30")));
    }

    #[test]
    fn backup_makes_a_readable_copy() {
        let dir = tmp();
        let p = dir.path().join("whoop.sqlite");
        let c = Connection::open(&p).unwrap();
        c.execute_batch(include_str!("testdata/noop-schema-min.sql")).unwrap();
        c.execute("INSERT INTO journal (deviceId, day, question, answeredYes) VALUES ('noop-journal','2026-12-01','Alcohol',1)", []).unwrap();
        let b = backup_core(&c, &backup_dir(dir.path()), "20261202-160000").unwrap();
        assert!(backup_core(&c, &backup_dir(dir.path()), "20261202-160000").is_err());
        let copy = Connection::open(backup_dir(dir.path()).join(&b.name)).unwrap();
        let n: i64 = copy.query_row("SELECT COUNT(*) FROM journal", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert_eq!(list_backups(&backup_dir(dir.path())).len(), 1);
    }

    #[test]
    fn fused_day_counts_each_source() {
        let c = db();
        let day_start = chrono::NaiveDate::from_ymd_opt(2026, 12, 1).unwrap().and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() - 9 * 3600;
        c.execute("INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, 60), ('my-whoop', ?2, 61), ('my-whoop', ?3, 62)", params![day_start, day_start + 10, day_start + 86_400]).unwrap();
        c.execute("INSERT INTO dailyMetric (deviceId, day) VALUES ('my-whoop-noop','2026-12-01'),('apple-health','2026-12-01')", []).unwrap();
        let f = fused_day_core(&c, "2026-12-01", 9 * 3600).unwrap();
        assert!(f.contains(&FusedRow { table: "hrSample".into(), device_id: "my-whoop".into(), rows: 2 }));
        assert_eq!(f.iter().filter(|r| r.table == "dailyMetric").count(), 2);
    }

    #[test]
    fn settings_edit_only_allowed_keys() {
        let dir = tmp();
        let p = dir.path().join("noop-settings.json");
        std::fs::write(&p, r#"{"profile.heightCm":170}"#).unwrap();
        settings_set_core(&p, "profile.heightCm", serde_json::json!(172)).unwrap();
        settings_set_core(&p, "units.metric", serde_json::json!(true)).unwrap();
        assert!(settings_set_core(&p, "ai.customAuthHeader", serde_json::json!("x")).is_err());
        assert!(settings_set_core(&p, "profile.apiToken", serde_json::json!("x")).is_err());
        assert!(settings_set_core(&p, "profile.list", serde_json::json!([1])).is_err());
        let m: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(m["profile.heightCm"], 172);
        assert_eq!(m["units.metric"], true);
    }

    #[test]
    fn test_centre_reports_tables() {
        let c = db();
        let r = test_centre_core(&c);
        assert!(r[0].ok);
        assert!(r.iter().any(|x| x.name == "Table hrSample" && x.detail == "empty"));
        assert!(r.iter().any(|x| x.name == "Latest scored day" && !x.ok));
    }
}
