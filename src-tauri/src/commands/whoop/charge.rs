//! design-1202: NOOP's Charge reasons in Amara. The scoring helper (`noop-score score --detail`) prints,
//! for every day of a pass, the engine's own Charge confidence tier and its ordered "what shaped it"
//! driver list (IntelligenceView's By-Day card). Amara keeps them in its health folder
//! (`<data>/health/charge-detail.sqlite`, its own small store, so NOOP's schema copy is never altered) and
//! shows a day's reasons only while they explain the recovery that day actually shows: a row is stored
//! only when its recovery matches the store's scored recovery, and is re-checked on every read.
//!
//! Backfill (idempotent, once per Asia/Tokyo day while the app runs, or on request): a read-only snapshot
//! of the store Amara reads is scored in a private temporary copy (NOOP's own 21-day window, then a
//! 90-day pass for older days), the matching rows are upserted, and the copy is deleted. The real store
//! is never written; NOOP's live database is only ever opened read-only.

use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub const DETAIL_FILE: &str = "charge-detail.sqlite";
/// NOOP's post-sync window first (reproduces NOOP's stored recent days), then a longer pass for older days.
pub const PASSES: [u32; 2] = [21, 90];
/// Same tolerance the validation uses for recovery (validate.py).
const RECOVERY_TOL: f64 = 0.5;
static BACKFILL_RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChargeDriverRow {
    pub label: String,
    /// Signed contribution to the 0-100 Charge, in points.
    pub delta_points: i32,
    pub value_text: String,
    #[serde(default)]
    pub baseline_text: String,
    pub verdict: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkinTempRel {
    pub deviation_c: f64,
    /// cooler · typical · warmer (relative to the personal baseline).
    pub tier: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChargeDetail {
    pub day: String,
    #[serde(default)]
    pub recovery: Option<f64>,
    /// calibrating · building · solid (NOOP ScoreConfidence.charge).
    pub confidence: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub drivers: Vec<ChargeDriverRow>,
    #[serde(default)]
    pub skin_temp_rel: Option<SkinTempRel>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChargeDay {
    #[serde(flatten)]
    pub detail: ChargeDetail,
    /// The scoring pass (days) the row came from.
    pub window_days: u32,
    /// Still explains the recovery the store shows for that day.
    pub current: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BackfillReport {
    pub ok: bool,
    /// Rows written (new or refreshed) by this run.
    pub stored: u32,
    /// Days the helper scored but whose recovery did not match the stored score (not kept).
    pub skipped: u32,
    pub seconds: f64,
    #[serde(default)]
    pub error: Option<String>,
    /// Unix seconds when the run finished.
    pub at: i64,
    /// The Asia/Tokyo day of the run (one automatic run per day).
    #[serde(default)]
    pub jst_day: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChargeView {
    /// Newest first.
    pub days: Vec<ChargeDay>,
    pub last: Option<BackfillReport>,
    pub running: bool,
    /// What the engine has learned (baselines and the skin-temperature anchor), read-only; None without a store.
    pub calibration: Option<super::calibration::Calibration>,
}

/// The helper's last JSON line that carries `"charge"`.
pub(crate) fn parse_charge(stdout: &str) -> Vec<ChargeDetail> {
    stdout
        .lines()
        .rev()
        .find_map(|l| {
            let v: serde_json::Value = serde_json::from_str(l.trim()).ok()?;
            serde_json::from_value::<Vec<ChargeDetail>>(v.get("charge")?.clone()).ok()
        })
        .unwrap_or_default()
}

pub(crate) fn recovery_matches(a: Option<f64>, b: Option<f64>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => (x - y).abs() <= RECOVERY_TOL,
        _ => false,
    }
}

pub(crate) fn open_detail(health: &Path) -> rusqlite::Result<Connection> {
    let c = Connection::open(health.join(DETAIL_FILE))?;
    c.busy_timeout(Duration::from_secs(5))?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS chargeDetail (
            day TEXT PRIMARY KEY NOT NULL, recovery REAL, confidence TEXT NOT NULL, source TEXT NOT NULL,
            drivers TEXT NOT NULL, skinDevC REAL, skinTier TEXT, windowDays INTEGER NOT NULL, scoredAt INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);",
    )?;
    Ok(c)
}

/// Scored recovery per day in a NOOP-schema store (`<device>-noop` rows, where NOOP and the helper write).
pub(crate) fn reference_recovery(store: &Connection, device: &str) -> HashMap<String, Option<f64>> {
    store
        .prepare("SELECT day, recovery FROM dailyMetric WHERE deviceId = ?1")
        .and_then(|mut s| {
            s.query_map(params![format!("{device}-noop")], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<f64>>(1)?)))?
                .collect::<rusqlite::Result<HashMap<_, _>>>()
        })
        .unwrap_or_default()
}

/// Upsert the rows that explain the stored score. Idempotent: the same pass gives the same rows.
pub(crate) fn store_details(detail: &Connection, rows: &[ChargeDetail], reference: &HashMap<String, Option<f64>>, window: u32, now: i64) -> (u32, u32) {
    let (mut stored, mut skipped) = (0, 0);
    for r in rows {
        let ok = reference.get(&r.day).is_some_and(|&s| recovery_matches(r.recovery, s));
        if !ok {
            skipped += 1;
            continue;
        }
        let drivers = serde_json::to_string(&r.drivers).unwrap_or_else(|_| "[]".into());
        let res = detail.execute(
            "INSERT INTO chargeDetail (day, recovery, confidence, source, drivers, skinDevC, skinTier, windowDays, scoredAt)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(day) DO UPDATE SET recovery = excluded.recovery, confidence = excluded.confidence, source = excluded.source,
               drivers = excluded.drivers, skinDevC = excluded.skinDevC, skinTier = excluded.skinTier,
               windowDays = excluded.windowDays, scoredAt = excluded.scoredAt",
            params![r.day, r.recovery, r.confidence, r.source, drivers, r.skin_temp_rel.as_ref().map(|s| s.deviation_c), r.skin_temp_rel.as_ref().map(|s| s.tier.clone()), window, now],
        );
        if res.is_ok() {
            stored += 1;
        }
    }
    (stored, skipped)
}

pub(crate) fn read_days(detail: &Connection, reference: &HashMap<String, Option<f64>>, limit: u32) -> Vec<ChargeDay> {
    detail
        .prepare("SELECT day, recovery, confidence, source, drivers, skinDevC, skinTier, windowDays FROM chargeDetail ORDER BY day DESC LIMIT ?1")
        .and_then(|mut s| {
            s.query_map(params![limit.clamp(1, 400)], |r| {
                let day: String = r.get(0)?;
                let recovery: Option<f64> = r.get(1)?;
                let drivers: String = r.get(4)?;
                let dev: Option<f64> = r.get(5)?;
                let tier: Option<String> = r.get(6)?;
                Ok(ChargeDay {
                    current: reference.get(&day).is_some_and(|&s| recovery_matches(recovery, s)),
                    detail: ChargeDetail {
                        day,
                        recovery,
                        confidence: r.get(2)?,
                        source: r.get(3)?,
                        drivers: serde_json::from_str(&drivers).unwrap_or_default(),
                        skin_temp_rel: dev.zip(tier).map(|(deviation_c, tier)| SkinTempRel { deviation_c, tier }),
                    },
                    window_days: r.get(7)?,
                })
            })?
            .collect()
        })
        .unwrap_or_default()
}

fn meta_get(c: &Connection, key: &str) -> Option<String> {
    c.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| r.get(0)).optional().ok().flatten()
}
pub(crate) fn last_backfill(health: &Path) -> Option<BackfillReport> {
    if !health.join(DETAIL_FILE).is_file() {
        return None;
    }
    let c = open_detail(health).ok()?;
    serde_json::from_str(&meta_get(&c, "lastBackfill")?).ok()
}

pub(crate) fn jst_day(ts: i64) -> String {
    chrono::DateTime::from_timestamp(ts + 9 * 3600, 0).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// One automatic run per Asia/Tokyo day (a failed run counts too, so a broken helper isn't retried all day).
pub(crate) fn due(last: Option<&BackfillReport>, now: i64) -> bool {
    last.is_none_or(|l| l.jst_day != jst_day(now))
}

struct TempFiles(Vec<PathBuf>);
impl Drop for TempFiles {
    fn drop(&mut self) {
        for p in &self.0 {
            let _ = std::fs::remove_file(p);
            for s in ["-wal", "-shm", "-journal"] {
                let _ = std::fs::remove_file(format!("{}{s}", p.display()));
            }
        }
    }
}

fn bytes_with_wal(p: &Path) -> u64 {
    [p.to_path_buf(), PathBuf::from(format!("{}-wal", p.display()))].iter().filter_map(|f| std::fs::metadata(f).ok()).map(|m| m.len()).sum()
}

fn copy_in_one_step(from: &Connection, to: &mut Connection) -> rusqlite::Result<()> {
    use rusqlite::backup::StepResult;
    let b = Backup::new(from, to)?;
    for _ in 0..40 {
        match b.step(-1)? {
            StepResult::Done => return Ok(()),
            // Busy/locked: another connection holds a lock for a moment; More can't happen with -1.
            _ => std::thread::sleep(Duration::from_millis(250)),
        }
    }
    Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY), None))
}

/// Runs `helper` (the scoring binary) on a private copy of `source`; `run` lets tests stand in for it.
pub(crate) fn backfill_core(
    health: &Path,
    source: &Path,
    device: &str,
    prefs: Option<&Path>,
    free: Option<u64>,
    now: i64,
    run: &dyn Fn(&[std::ffi::OsString]) -> Result<String, String>,
) -> Result<BackfillReport, String> {
    let started = Instant::now();
    if !source.is_file() {
        return Err("No health store to read yet.".into());
    }
    let need = bytes_with_wal(source) + 512 * 1024 * 1024;
    match free {
        Some(f) if f >= need => {}
        Some(_) => return Err(format!("Not enough free disk space: the reasons need about {} GB free for a moment.", need / 1_000_000_000 + 1)),
        None => return Err("Free disk space could not be checked.".into()),
    }
    let tmp = health.join(format!(".charge-backfill-{}.sqlite", uuid::Uuid::new_v4()));
    let _cleanup = TempFiles(vec![tmp.clone()]);
    let reference = {
        let from = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|_| "The health store could not be opened read-only.".to_string())?;
        from.busy_timeout(Duration::from_secs(10)).ok();
        let mut to = Connection::open(&tmp).map_err(|_| "The temporary copy could not be created.".to_string())?;
        // One step (-1 = every page) holds a single read snapshot, so the strap app writing to its store
        // meanwhile can neither restart the copy nor be blocked by it (WAL).
        copy_in_one_step(&from, &mut to).map_err(|_| "Copying the health store failed.".to_string())?;
        // The scores the copy holds before the helper rewrites it: the same snapshot the app shows.
        reference_recovery(&to, device)
    };
    if reference.is_empty() {
        return Err("The health store has no scored days yet.".into());
    }
    let detail = open_detail(health).map_err(|_| "Amara's Charge store could not be opened.".to_string())?;
    let mut stored = 0;
    let mut done: HashMap<String, ()> = HashMap::new();
    let mut seen: HashMap<String, ()> = HashMap::new();
    for days in PASSES {
        let mut args: Vec<std::ffi::OsString> = vec!["score".into(), "--store".into(), tmp.clone().into(), "--days".into(), days.to_string().into(), "--device".into(), device.into(), "--detail".into()];
        if let Some(p) = prefs {
            args.push("--prefs".into());
            args.push(p.into());
        }
        let out = run(&args)?;
        // A later, longer pass never replaces a day the shorter (NOOP-identical) pass already explained.
        let rows: Vec<ChargeDetail> = parse_charge(&out).into_iter().filter(|r| !done.contains_key(&r.day)).collect();
        if rows.is_empty() && days == PASSES[0] {
            return Err("The scoring helper gave no Charge reasons (an older helper?).".into());
        }
        let (s, _) = store_details(&detail, &rows, &reference, days, now);
        for r in &rows {
            seen.insert(r.day.clone(), ());
            if reference.get(&r.day).is_some_and(|&v| recovery_matches(r.recovery, v)) {
                done.insert(r.day.clone(), ());
            }
        }
        stored += s;
    }
    // Days a pass couldn't match are only "skipped" if no pass explained them.
    let skipped = seen.keys().filter(|d| !done.contains_key(*d)).count() as u32;
    let report = BackfillReport { ok: true, stored, skipped, seconds: started.elapsed().as_secs_f64(), error: None, at: now, jst_day: jst_day(now) };
    let _ = detail.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('lastBackfill', ?1)", params![serde_json::to_string(&report).unwrap_or_default()]);
    Ok(report)
}

fn record_failure(health: &Path, msg: &str, now: i64) -> BackfillReport {
    let r = BackfillReport { ok: false, error: Some(msg.to_string()), at: now, jst_day: jst_day(now), ..Default::default() };
    if let Ok(c) = open_detail(health) {
        let _ = c.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('lastBackfill', ?1)", params![serde_json::to_string(&r).unwrap_or_default()]);
    }
    r
}

/// The whole backfill against the store the app reads now. Never runs beside a scoring pass.
pub(crate) fn backfill_now(now: i64) -> BackfillReport {
    let health = super::score::health_dir();
    if super::super::noop_freeze::ensure_private_dir(&health).is_err() {
        return BackfillReport { ok: false, error: Some("Amara's health folder could not be prepared.".into()), at: now, jst_day: jst_day(now), ..Default::default() };
    }
    let Some((device, source)) = super::super::noop::current_store() else {
        return record_failure(&health, "No health store to read yet.", now);
    };
    let Some(bin) = super::score::helper_path() else {
        return record_failure(&health, "The scoring helper is not installed in this build.", now);
    };
    if BACKFILL_RUNNING.swap(true, Ordering::SeqCst) {
        return BackfillReport { ok: false, error: Some("Already filling in.".into()), at: now, jst_day: jst_day(now), ..Default::default() };
    }
    if super::score::RUNNING.swap(true, Ordering::SeqCst) {
        BACKFILL_RUNNING.store(false, Ordering::SeqCst);
        return BackfillReport { ok: false, error: Some("Scoring is running; try again shortly.".into()), at: now, jst_day: jst_day(now), ..Default::default() };
    }
    // NOOP's non-secret settings: Amara's copy if imported, else read NOOP's plist into a temporary file.
    let saved = health.join("noop-settings.json");
    let tmp_prefs = health.join(format!(".charge-prefs-{}.json", uuid::Uuid::new_v4()));
    let _cleanup = TempFiles(vec![tmp_prefs.clone()]);
    let prefs = if saved.is_file() {
        Some(saved)
    } else {
        dirs::home_dir()
            .and_then(|h| super::extra::noop_prefs_plist(&h))
            .and_then(|p| plist::Value::from_file(p).ok())
            .map(|v| super::extra::settings_from_plist(&v))
            .and_then(|m| std::fs::write(&tmp_prefs, serde_json::to_vec(&m).unwrap_or_default()).ok())
            .map(|_| tmp_prefs.clone())
    };
    let run = |a: &[std::ffi::OsString]| super::score::run_raw(&bin, a).map_err(str::to_string);
    let r = backfill_core(&health, &source, &device, prefs.as_deref(), super::import::free_bytes(&health), now, &run)
        .unwrap_or_else(|e| record_failure(&health, &e, now));
    super::score::RUNNING.store(false, Ordering::SeqCst);
    BACKFILL_RUNNING.store(false, Ordering::SeqCst);
    super::super::unified_log::log_line(
        "noop_charge",
        super::super::unified_log::Level::Info,
        &format!("backfill ok={} stored={} skipped={} secs={:.0}", r.ok, r.stored, r.skipped, r.seconds),
    );
    r
}

/// In-app only: three minutes after launch, then every six hours, fill in today's reasons once.
/// `NOOP_CHARGE_BACKFILL=0` turns it off.
pub(crate) fn start_background() {
    if std::env::var("NOOP_CHARGE_BACKFILL").is_ok_and(|v| v == "0") {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(180));
        loop {
            let now = chrono::Utc::now().timestamp();
            if due(last_backfill(&super::score::health_dir()).as_ref(), now) && super::score::helper_path().is_some() {
                let _ = backfill_now(now);
            }
            std::thread::sleep(Duration::from_secs(6 * 3600));
        }
    });
}

/// Intelligence card: each day's Charge confidence and reasons, newest first, checked against the store.
#[tauri::command]
#[specta::specta]
pub async fn noop_charge_detail(days: Option<u32>) -> Result<ChargeView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let health = super::score::health_dir();
        let last = last_backfill(&health);
        let running = BACKFILL_RUNNING.load(Ordering::SeqCst);
        let store = super::super::noop::current_store()
            .and_then(|(device, path)| super::super::noop::open_store(&path).ok().map(|c| (device, c)));
        let prefs = health.join("noop-settings.json");
        let prefs = prefs.is_file().then_some(prefs.as_path());
        let now = chrono::Utc::now().timestamp();
        let calibration = store.as_ref().map(|(device, c)| super::calibration::calibration_in(c, device, prefs, now));
        if !health.join(DETAIL_FILE).is_file() {
            return ChargeView { days: vec![], last, running, calibration };
        }
        let reference = store.as_ref().map(|(device, c)| reference_recovery(c, device)).unwrap_or_default();
        let days = open_detail(&health).map(|c| read_days(&c, &reference, days.unwrap_or(14))).unwrap_or_default();
        ChargeView { days, last, running, calibration }
    })
    .await
    .map_err(|_| "Charge reasons could not be read.".to_string())
}

/// "Fill in reasons" on the Intelligence card. Reads only; the real store is never written.
#[tauri::command]
#[specta::specta]
pub async fn noop_charge_backfill() -> Result<BackfillReport, String> {
    tauri::async_runtime::spawn_blocking(|| backfill_now(chrono::Utc::now().timestamp()))
        .await
        .map_err(|_| "Charge reasons could not be filled in.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TmpDir(PathBuf);
    impl TmpDir {
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TmpDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn tmp(tag: &str) -> TmpDir {
        let d = std::env::temp_dir().join(format!("amara-charge-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        TmpDir(d)
    }

    fn store(path: &Path, rows: &[(&str, Option<f64>)]) {
        let c = Connection::open(path).unwrap();
        c.execute_batch("CREATE TABLE dailyMetric (deviceId TEXT NOT NULL, day TEXT NOT NULL, recovery REAL, PRIMARY KEY (deviceId, day));").unwrap();
        for (d, r) in rows {
            c.execute("INSERT INTO dailyMetric (deviceId, day, recovery) VALUES ('my-whoop-noop', ?1, ?2)", params![d, r]).unwrap();
        }
        c.execute("INSERT INTO dailyMetric (deviceId, day, recovery) VALUES ('my-whoop', '2026-11-30', 99)", []).unwrap();
    }
    fn line(rows: &[(&str, Option<f64>, &str)]) -> String {
        let charge: Vec<serde_json::Value> = rows
            .iter()
            .map(|(d, r, c)| serde_json::json!({"day": d, "recovery": r, "confidence": c, "source": "computed",
                "drivers": [{"label": "Heart-rate variability", "deltaPoints": 12, "valueText": "62 ms", "baselineText": "55 ms baseline", "verdict": "above baseline, supporting recovery"}],
                "skinTempRel": {"deviationC": 0.2, "tier": "typical"}}))
            .collect();
        format!("diag\n{}\n", serde_json::json!({"ok": true, "days": 21, "computedRows": 2, "recoveryRows": 2, "charge": charge}))
    }

    #[test]
    fn parses_the_detail_line_and_ignores_others() {
        let rows = parse_charge(&line(&[("2026-12-01", Some(71.0), "solid")]));
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].drivers[0].delta_points, 12);
        assert_eq!(rows[0].skin_temp_rel.as_ref().map(|s| s.tier.as_str()), Some("typical"));
        assert!(parse_charge("{\"ok\":true,\"days\":21}").is_empty());
        // The plain score report still parses as before with the extra field present.
        assert!(super::super::score::parse_report(&line(&[("2026-12-01", Some(71.0), "solid")]), 21).ok);
    }

    #[test]
    fn only_rows_that_explain_the_stored_score_are_kept_and_reruns_are_idempotent() {
        let dir = tmp("keep");
        let src = dir.path().join("whoop.sqlite");
        store(&src, &[("2026-11-29", Some(60.0)), ("2026-11-30", Some(70.0)), ("2026-12-01", None)]);
        let health = dir.path().join("health");
        std::fs::create_dir_all(&health).unwrap();
        let calls = std::cell::RefCell::new(Vec::new());
        let run = |a: &[std::ffi::OsString]| {
            let days = a[a.iter().position(|x| x == "--days").unwrap() + 1].to_string_lossy().to_string();
            assert!(a.iter().any(|x| x == "--detail"));
            // The helper must only ever see the private copy, never the source store.
            let store = PathBuf::from(&a[2]);
            assert!(store.starts_with(&health) && store != src);
            calls.borrow_mut().push(days.clone());
            Ok(if days == "21" {
                line(&[("2026-11-30", Some(70.2), "solid"), ("2026-12-01", None, "calibrating")])
            } else {
                line(&[("2026-11-29", Some(64.0), "building"), ("2026-11-30", Some(68.0), "solid")])
            })
        };
        let r = backfill_core(&health, &src, "my-whoop", None, Some(u64::MAX), 1796169600, &run).unwrap();
        assert_eq!(*calls.borrow(), vec!["21", "90"]);
        assert_eq!((r.ok, r.stored), (true, 2));
        let c = open_detail(&health).unwrap();
        let reference = reference_recovery(&Connection::open(&src).unwrap(), "my-whoop");
        let days = read_days(&c, &reference, 14);
        assert_eq!(days.iter().map(|d| (d.detail.day.as_str(), d.window_days, d.current)).collect::<Vec<_>>(), vec![("2026-12-01", 21, true), ("2026-11-30", 21, true)]);
        // Same input, same rows.
        backfill_core(&health, &src, "my-whoop", None, Some(u64::MAX), 1796169600, &run).unwrap();
        assert_eq!(read_days(&c, &reference, 14), days);
        // No temporary copy is left behind.
        assert!(std::fs::read_dir(&health).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().starts_with(".charge-backfill")));
        // A later rescoring that moves the score makes the old reasons not current.
        Connection::open(&src).unwrap().execute("UPDATE dailyMetric SET recovery = 50 WHERE deviceId = 'my-whoop-noop' AND day = '2026-11-30'", []).unwrap();
        let moved = reference_recovery(&Connection::open(&src).unwrap(), "my-whoop");
        assert!(!read_days(&c, &moved, 14).iter().find(|d| d.detail.day == "2026-11-30").unwrap().current);
        assert_eq!(last_backfill(&health).map(|l| l.jst_day), Some("2026-12-02".into()));
    }

    #[test]
    fn refuses_without_space_or_scores_and_runs_once_a_day() {
        let dir = tmp("refuse");
        let src = dir.path().join("whoop.sqlite");
        store(&src, &[]);
        let run = |_: &[std::ffi::OsString]| -> Result<String, String> { panic!("must not run") };
        assert!(backfill_core(dir.path(), &src, "my-whoop", None, Some(1), 0, &run).unwrap_err().contains("disk space"));
        assert!(backfill_core(dir.path(), &src, "my-whoop", None, Some(u64::MAX), 0, &run).unwrap_err().contains("no scored days"));
        let last = BackfillReport { jst_day: jst_day(1796169600), ..Default::default() };
        assert!(!due(Some(&last), 1796169600 + 3600));
        assert!(due(Some(&last), 1796169600 + 86_400));
        assert!(due(None, 0));
        assert!(recovery_matches(Some(70.0), Some(70.4)) && !recovery_matches(Some(70.0), Some(71.0)) && !recovery_matches(None, Some(1.0)));
    }

    /// Real-data check, run by hand only: `NOOP_CHARGE_SRC=<copy of NOOP's store> NOOP_CHARGE_HEALTH=<scratch dir>
    /// NOOP_SCORE_BIN=<helper> [NOOP_CHARGE_PREFS=<prefs.json>] cargo test --lib real_backfill -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_backfill() {
        let src = PathBuf::from(std::env::var("NOOP_CHARGE_SRC").unwrap());
        let health = PathBuf::from(std::env::var("NOOP_CHARGE_HEALTH").unwrap());
        let bin = PathBuf::from(std::env::var("NOOP_SCORE_BIN").unwrap());
        let prefs = std::env::var("NOOP_CHARGE_PREFS").ok().map(PathBuf::from);
        let run = |a: &[std::ffi::OsString]| super::super::score::run_raw(&bin, a).map_err(str::to_string);
        let now = chrono::Utc::now().timestamp();
        for round in 0..2 {
            let r = backfill_core(&health, &src, "my-whoop", prefs.as_deref(), super::super::import::free_bytes(&health), now, &run).unwrap();
            let c = open_detail(&health).unwrap();
            let reference = reference_recovery(&Connection::open_with_flags(&src, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap(), "my-whoop");
            let days = read_days(&c, &reference, 400);
            println!("round {round}: stored={} skipped={} secs={:.0} rows={} current={} withDrivers={}", r.stored, r.skipped, r.seconds, days.len(), days.iter().filter(|d| d.current).count(), days.iter().filter(|d| !d.detail.drivers.is_empty()).count());
        }
    }
}
