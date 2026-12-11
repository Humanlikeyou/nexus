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

// ── Not sleep (Taisun 2026-12-11: "21:16–23:09 ... I was most likely just in the bed watching YouTube") ──

/// NOOP's own suppression list (WhoopStore `DismissedSleepSpans`): "start:end" tokens. The scoring helper loads
/// noop-settings.json into its defaults, so a session overlapping a token is never written again on a rescore.
pub const DISMISSED_KEY: &str = "sleep.dismissedSessions";
const DISMISSED_CAP: usize = 500;

/// Pure: the token list after marking (or, with `undo`, unmarking) one span. Newest kept when over the cap.
pub fn dismiss_tokens(current: &[String], start: i64, end: i64, undo: bool) -> Vec<String> {
    let t = format!("{start}:{end}");
    let mut out: Vec<String> = current.iter().filter(|x| **x != t).cloned().collect();
    if !undo {
        out.push(t);
    }
    if out.len() > DISMISSED_CAP {
        let end_of = |s: &String| s.split(':').nth(1).and_then(|e| e.parse::<i64>().ok()).unwrap_or(0);
        out.sort_by_key(|s| std::cmp::Reverse(end_of(s)));
        out.truncate(DISMISSED_CAP);
    }
    out
}

/// One detected sleep (night or nap) under the computed source.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DaySleep {
    pub start_ts: i64,
    pub end_ts: i64,
    /// Added by hand (a nap he entered) rather than detected.
    pub edited: bool,
}

/// Every computed sleep that ended inside [from, to).
pub(crate) fn sleeps_between_core(c: &Connection, from: i64, to: i64) -> Result<Vec<DaySleep>, String> {
    let mut st = c
        .prepare("SELECT startTs, endTs, COALESCE(userEdited, 0) FROM sleepSession WHERE deviceId = ?1 AND endTs >= ?2 AND endTs < ?3 ORDER BY startTs")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map(params![COMPUTED, from, to], |r| Ok(DaySleep { start_ts: r.get(0)?, end_ts: r.get(1)?, edited: r.get::<_, i64>(2)? != 0 }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Mark a detected sleep as not sleep: remember the span in NOOP's suppression list and remove the stored row.
/// `undo` forgets the span; the next rescore brings the session back from raw data.
pub(crate) fn not_sleep_core(c: &Connection, settings: &Path, start: i64, end: i64, undo: bool) -> Result<(), String> {
    if end <= start || end - start > 18 * 3600 {
        return Err("That isn't a sleep Amara can change.".into());
    }
    let current: Vec<String> = std::fs::read(settings)
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.get(DISMISSED_KEY).cloned())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    // A list, so not through settings_set_core (plain values only); same atomic write, other keys kept.
    let mut map: serde_json::Map<String, serde_json::Value> = std::fs::read(settings).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default();
    map.insert(DISMISSED_KEY.into(), serde_json::json!(dismiss_tokens(&current, start, end, undo)));
    let tmp = settings.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&map).unwrap_or_default()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, settings).map_err(|e| e.to_string())?;
    if !undo {
        c.execute("DELETE FROM sleepSession WHERE deviceId = ?1 AND startTs = ?2 AND endTs = ?3", params![COMPUTED, start, end])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The sleeps that ended on a Tokyo day ("YYYY-MM-DD"), naps included.
#[tauri::command]
#[specta::specta]
pub async fn whoop_sleeps_on(day: String) -> Result<Vec<DaySleep>, String> {
    let d = chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").map_err(|_| "That isn't a day.".to_string())?;
    let from = d.and_hms_opt(0, 0, 0).map(|t| t.and_utc().timestamp() - 9 * 3600).unwrap_or(0);
    blocking(move || sleeps_between_core(&open_store()?, from, from + 86_400)).await
}

/// "Not sleep" on a detected sleep (or Undo). Rescores so the day's totals follow.
#[tauri::command]
#[specta::specta]
pub async fn whoop_not_sleep(start_ts: i64, end_ts: i64, undo: bool) -> Result<(), String> {
    let settings = score::health_dir().join("noop-settings.json");
    blocking(move || not_sleep_core(&open_store()?, &settings, start_ts, end_ts, undo)).await?;
    score::spawn_background(score::DEFAULT_DAYS);
    Ok(())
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

// ── Raw data collector (NOOP #21): what `rawBatch` holds, and a bounded CSV of its newest window ──
//
// Reads only. The frames were banked on offload (`store::bank_chunk`) or came in with the NOOP import.
// Live 100 Hz motion capture talks to the strap and is not built here (needs Taisun's written OK).

/// Longest window one export covers (NOOP's collector records bounded sessions too).
pub(crate) const RAW_MAX_MINUTES: u32 = 360;
/// Frame bytes one export carries; hex doubles it, which stays under `safe_csv`'s 20 MB.
pub(crate) const RAW_MAX_BYTES: i64 = 6_000_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RawExport {
    /// The CSV text, one row per batch, oldest first. Empty window: header only.
    pub csv: String,
    pub batches: i64,
    pub frames: i64,
    pub bytes: f64,
    pub from_ts: i64,
    pub to_ts: i64,
    /// End of the last batch in the CSV (where a cut-short export stopped); `from_ts` when empty.
    pub covered_to: i64,
    /// True when the byte cap stopped the export before the window's end.
    pub truncated: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RawFrames {
    pub batches: i64,
    pub frames: i64,
    pub bytes: f64,
    pub first_ts: Option<i64>,
    pub last_ts: Option<i64>,
    pub last_captured_at: Option<i64>,
    pub export: Option<RawExport>,
}

/// One CSV cell: quoted when needed, and a leading = + - @ is defused so spreadsheets don't run it.
fn csv_cell(s: &str) -> String {
    let s = if s.starts_with(['=', '+', '-', '@']) { format!("'{s}") } else { s.to_string() };
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn utc(ts: i64) -> String {
    chrono::DateTime::from_timestamp(ts, 0).map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string()).unwrap_or_default()
}

pub(crate) fn raw_frames_core(c: &Connection, minutes: Option<u32>) -> Result<RawFrames, String> {
    let err = |_| "The raw frames couldn't be read.".to_string();
    let mut out = c
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(frameCount), 0), COALESCE(SUM(byteSize), 0), MIN(startTs), MAX(endTs), MAX(capturedAt) FROM rawBatch",
            [],
            |r| Ok(RawFrames { batches: r.get(0)?, frames: r.get(1)?, bytes: r.get::<_, i64>(2)? as f64, first_ts: r.get(3)?, last_ts: r.get(4)?, last_captured_at: r.get(5)?, export: None }),
        )
        .map_err(err)?;
    let (Some(m), Some(last)) = (minutes, out.last_ts) else { return Ok(out) };
    let from = last - i64::from(m.clamp(1, RAW_MAX_MINUTES)) * 60;
    let mut ex = RawExport { csv: "batch_id,device_id,captured_at_utc,start_utc,end_utc,start_ts,end_ts,frame_count,byte_size,frames_hex\n".into(), from_ts: from, to_ts: last, covered_to: from, ..Default::default() };
    let mut st = c
        .prepare("SELECT batchId, deviceId, capturedAt, startTs, endTs, frameCount, byteSize, framesBlob FROM rawBatch WHERE endTs >= ?1 AND startTs <= ?2 ORDER BY startTs, batchId")
        .map_err(err)?;
    let mut rows = st.query(params![from, last]).map_err(err)?;
    while let Some(r) = rows.next().map_err(err)? {
        let blob: Vec<u8> = r.get(7).map_err(err)?;
        if ex.batches > 0 && ex.bytes as i64 + blob.len() as i64 > RAW_MAX_BYTES {
            ex.truncated = true;
            break;
        }
        let (id, dev): (String, String) = (r.get(0).map_err(err)?, r.get(1).map_err(err)?);
        let (cap, start, end, frames, size): (i64, i64, i64, i64, i64) = (r.get(2).map_err(err)?, r.get(3).map_err(err)?, r.get(4).map_err(err)?, r.get(5).map_err(err)?, r.get(6).map_err(err)?);
        let hex: String = blob.iter().map(|b| format!("{b:02x}")).collect();
        ex.csv.push_str(&format!("{},{},{},{},{},{start},{end},{frames},{size},{hex}\n", csv_cell(&id), csv_cell(&dev), utc(cap), utc(start), utc(end)));
        ex.batches += 1;
        ex.frames += frames;
        ex.bytes += blob.len() as f64;
        ex.covered_to = ex.covered_to.max(end);
    }
    safe_csv(&ex.csv)?;
    out.export = Some(ex);
    Ok(out)
}

/// Settings › Health data › Checks › Raw data collector: what `rawBatch` holds and, with `minutes`, a
/// CSV of that much of the newest raw data (capped at 6 hours and 6 MB of frames). Read-only.
#[tauri::command]
#[specta::specta]
pub async fn noop_raw_frames(minutes: Option<u32>) -> Result<RawFrames, String> {
    let p = store_path();
    if !p.is_file() {
        return Ok(RawFrames::default());
    }
    blocking(move || {
        let c = Connection::open_with_flags(&p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|_| "Amara's health store couldn't be opened.".to_string())?;
        let _ = c.busy_timeout(std::time::Duration::from_secs(5));
        let has: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='rawBatch')", [], |r| r.get(0)).unwrap_or(false);
        if !has {
            return Ok(RawFrames::default());
        }
        raw_frames_core(&c, minutes)
    })
    .await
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
pub(crate) const EDITABLE_PREFIXES: &[&str] = &["profile.", "units.", "notif.", "sleep.", "lucidDream.", "strain.", "hydration.", "caffeine.", "inactivity.", "behavior.", "biofeedback."];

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

    #[test]
    fn not_sleep_remembers_the_span_removes_the_row_and_undo_forgets_it() {
        let dir = tmp();
        let settings = dir.0.join("noop-settings.json");
        std::fs::write(&settings, r#"{"sleep.need": 480}"#).unwrap();
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE sleepSession (deviceId TEXT, startTs INTEGER, endTs INTEGER, efficiency REAL, restingHr REAL, avgHrv REAL, stagesJSON TEXT, userEdited INTEGER, startTsAdjusted INTEGER);").unwrap();
        // His Dec 10 evening: 21:16-23:09 in bed watching YouTube, then the real night.
        c.execute("INSERT INTO sleepSession VALUES ('my-whoop-noop', 1796904984, 1796911794, NULL, NULL, NULL, NULL, 0, NULL)", []).unwrap();
        c.execute("INSERT INTO sleepSession VALUES ('my-whoop-noop', 1796915125, 1796941298, NULL, NULL, NULL, NULL, 0, NULL)", []).unwrap();
        assert_eq!(sleeps_between_core(&c, 1796900000, 1796950000).unwrap().len(), 2);
        not_sleep_core(&c, &settings, 1796904984, 1796911794, false).unwrap();
        let left = sleeps_between_core(&c, 1796900000, 1796950000).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].start_ts, 1796915125);
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&settings).unwrap()).unwrap();
        assert_eq!(v[DISMISSED_KEY], serde_json::json!(["1796904984:1796911794"]));
        assert_eq!(v["sleep.need"], 480, "other settings kept");
        not_sleep_core(&c, &settings, 1796904984, 1796911794, true).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&std::fs::read(&settings).unwrap()).unwrap();
        assert_eq!(v[DISMISSED_KEY], serde_json::json!([]));
        assert!(not_sleep_core(&c, &settings, 10, 5, false).is_err());
        assert_eq!(dismiss_tokens(&["1:2".into()], 1, 2, false), vec!["1:2".to_string()], "no duplicate");
    }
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

    fn raw_db(batches: &[(&str, i64, i64, usize)]) -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(super::super::store::SCHEMA).unwrap();
        for (id, start, end, n) in batches {
            let blob = vec![0xABu8; *n];
            c.execute(
                "INSERT INTO rawBatch (batchId, deviceId, capturedAt, deviceClockRef, wallClockRef, startTs, endTs, frameCount, byteSize, framesBlob) VALUES (?1, 'my-whoop', ?3, ?3, ?2, ?2, ?3, 2, ?4, ?5)",
                params![id, start, end, *n as i64, blob],
            )
            .unwrap();
        }
        c
    }

    #[test]
    fn raw_frames_summarise_and_say_when_empty() {
        let empty = raw_frames_core(&raw_db(&[]), Some(60)).unwrap();
        assert_eq!((empty.batches, empty.frames, empty.last_ts), (0, 0, None));
        assert!(empty.export.is_none(), "no data, no export");
        let c = raw_db(&[("a", 1_000, 1_600, 4), ("b", 1_600, 2_200, 6)]);
        let s = raw_frames_core(&c, None).unwrap();
        assert_eq!((s.batches, s.frames, s.bytes, s.first_ts, s.last_ts, s.last_captured_at), (2, 4, 10.0, Some(1_000), Some(2_200), Some(2_200)));
        assert!(s.export.is_none(), "a summary never carries frames");
    }

    #[test]
    fn raw_export_covers_only_the_newest_window_oldest_first() {
        let c = raw_db(&[("old", 0, 600, 3), ("mid", 7_000, 7_600, 2), ("new", 7_600, 7_800, 1)]);
        let ex = raw_frames_core(&c, Some(15)).unwrap().export.unwrap();
        assert_eq!((ex.from_ts, ex.to_ts, ex.batches, ex.frames, ex.bytes, ex.truncated), (6_900, 7_800, 2, 4, 3.0, false));
        assert_eq!(ex.covered_to, 7_800);
        let lines: Vec<&str> = ex.csv.lines().collect();
        assert_eq!(lines[0], "batch_id,device_id,captured_at_utc,start_utc,end_utc,start_ts,end_ts,frame_count,byte_size,frames_hex");
        assert_eq!(lines[1], "mid,my-whoop,1970-01-01T02:06:40Z,1970-01-01T01:56:40Z,1970-01-01T02:06:40Z,7000,7600,2,2,abab");
        assert!(lines[2].starts_with("new,") && lines[2].ends_with(",ab"));
        assert_eq!(lines.len(), 3);
        // The window is capped at 6 hours however much is asked for.
        let all = raw_frames_core(&c, Some(100_000)).unwrap().export.unwrap();
        assert_eq!(all.from_ts, 7_800 - i64::from(RAW_MAX_MINUTES) * 60);
        assert_eq!(all.batches, 3);
    }

    #[test]
    fn raw_export_stops_at_the_byte_cap_and_says_so() {
        let half = (RAW_MAX_BYTES / 2 + 1) as usize;
        let c = raw_db(&[("a", 100, 200, half), ("b", 200, 300, half), ("c", 300, 400, 1)]);
        let ex = raw_frames_core(&c, Some(60)).unwrap().export.unwrap();
        assert!(ex.truncated);
        assert_eq!((ex.batches, ex.covered_to), (1, 200));
        assert!(ex.csv.len() < 20_000_000);
    }

    #[test]
    fn raw_csv_cells_are_quoted_and_defused() {
        assert_eq!(csv_cell("my-whoop"), "my-whoop");
        assert_eq!(csv_cell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
        assert_eq!(csv_cell("a,\"b\""), "\"a,\"\"b\"\"\"");
    }
}
