//! NOOP pages that sit on top of the health store: Stress, Health Monitor + illness watch, Lab Book, lift
//! log, manual workouts, journal logging, hydration and caffeine logs, and file imports (Apple Health
//! export, Hevy/Liftosaur, GPX/TCX/FIT, lab CSV). The math and parsers are NOOP's own code, run in the
//! `noop-score` helper; plain reads and writes are SQL on Amara's store (`<data>/health/whoop.sqlite`).
//! Nothing here touches NOOP's own database, the strap, or the network.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

use super::score;

const NO_STORE: &str = "Amara's health store isn't set up yet. Import NOOP history first (Settings › Health data).";
pub const JOURNAL_DEVICE: &str = "noop-journal";

pub(crate) fn store_path() -> PathBuf {
    score::health_dir().join("whoop.sqlite")
}

pub(crate) fn open_store() -> Result<Connection, String> {
    let p = store_path();
    if !p.is_file() {
        return Err(NO_STORE.into());
    }
    let c = super::store::open_rw(&p).map_err(|_| "Amara's health store couldn't be opened.".to_string())?;
    c.execute_batch(DERIVED_DDL).map_err(|_| "Amara's health store couldn't be prepared.".to_string())?;
    Ok(c)
}

fn helper_json(args: Vec<std::ffi::OsString>) -> Result<Value, String> {
    let store = store_path();
    if !store.is_file() {
        return Err(NO_STORE.into());
    }
    let home = dirs::home_dir().unwrap_or_default();
    if score::is_noop_store(&store, super::super::noop::resolve_noop_source().ok().as_deref(), &home) {
        return Err("Refusing to use NOOP's own database.".into());
    }
    let bin = score::helper_path().ok_or("The scoring helper is not installed in this build.")?;
    let mut a: Vec<std::ffi::OsString> = Vec::with_capacity(args.len() + 2);
    a.push(args[0].clone());
    a.push("--store".into());
    a.push(store.into());
    a.extend(args.into_iter().skip(1));
    let prefs = score::health_dir().join("noop-settings.json");
    if prefs.is_file() {
        a.push("--prefs".into());
        a.push(prefs.into());
    }
    let out = score::run_raw(&bin, &a).map_err(str::to_string)?;
    parse_last_json(&out).ok_or_else(|| "The helper gave no result.".to_string())
}

pub(crate) fn parse_last_json(out: &str) -> Option<Value> {
    out.lines().rev().find_map(|l| serde_json::from_str::<Value>(l.trim()).ok().filter(Value::is_object))
}

pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|_| "That couldn't run.".to_string())?
}

/// NOOP's daytime stress for a local day (default today): hourly levels, peak, high-stress minutes.
#[tauri::command]
#[specta::specta]
pub async fn whoop_stress(day: Option<String>) -> Result<Value, String> {
    blocking(move || {
        let mut a: Vec<std::ffi::OsString> = vec!["stress".into()];
        if let Some(d) = day.filter(|d| valid_day(d)) {
            a.push("--day".into());
            a.push(d.into());
        }
        helper_json(a)
    })
    .await
}

/// NOOP's illness watch (IllnessSignalEngine): level, the signals that fired, plain copy.
#[tauri::command]
#[specta::specta]
pub async fn whoop_illness() -> Result<Value, String> {
    blocking(|| helper_json(vec!["illness".into()])).await
}

/// NOOP's Sleep-tab extras: debt ledger with nap credit, hours vs needed, naps, body clock, consistency.
#[tauri::command]
#[specta::specta]
pub async fn whoop_sleep_extras() -> Result<Value, String> {
    blocking(|| helper_json(vec!["metrics".into()])).await
}

pub(crate) fn valid_day(d: &str) -> bool {
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()
}

// ── Health Monitor (engine outputs in metricSeries) ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MonitorPoint {
    pub day: String,
    pub value: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HealthMonitor {
    pub fitness_age: Vec<MonitorPoint>,
    pub vo2max: Vec<MonitorPoint>,
    pub body_age: Vec<MonitorPoint>,
    pub vitality: Vec<MonitorPoint>,
    pub sleep_performance: Vec<MonitorPoint>,
}

fn series(c: &Connection, key: &str) -> Vec<MonitorPoint> {
    let Ok(mut st) = c.prepare("SELECT day, value FROM metricSeries WHERE deviceId='my-whoop-noop' AND key=?1 ORDER BY day DESC LIMIT 90") else {
        return vec![];
    };
    let mut v: Vec<MonitorPoint> = st
        .query_map(params![key], |r| Ok(MonitorPoint { day: r.get(0)?, value: r.get(1)? }))
        .map(|it| it.flatten().collect())
        .unwrap_or_default();
    v.reverse();
    v
}

pub(crate) fn health_monitor_core(c: &Connection) -> HealthMonitor {
    HealthMonitor {
        fitness_age: series(c, "fitness_age"),
        vo2max: series(c, "vo2max_est"),
        body_age: series(c, "body_age"),
        vitality: series(c, "vitality"),
        sleep_performance: series(c, "sleep_performance"),
    }
}

/// Fitness age, VO2max estimate, body age and vitality as NOOP's engine wrote them.
#[tauri::command]
#[specta::specta]
pub async fn whoop_health_monitor() -> Result<HealthMonitor, String> {
    blocking(|| Ok(health_monitor_core(&open_store()?))).await
}

// ── Lab Book ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LabReading {
    pub id: String,
    pub marker_key: String,
    pub category: String,
    pub day: String,
    pub value: Option<f64>,
    pub value_text: Option<String>,
    pub unit: String,
    pub source: String,
    pub note: Option<String>,
}

/// NOOP's DDL (verbatim) for the derived tables these pages write, so a fresh store works too.
const DERIVED_DDL: &str = r#"CREATE TABLE IF NOT EXISTS "journal" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "question" TEXT NOT NULL, "answeredYes" INTEGER NOT NULL, "notes" TEXT, "numericValue" DOUBLE, PRIMARY KEY ("deviceId", "day", "question"));
CREATE TABLE IF NOT EXISTS "workout" ("deviceId" TEXT NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "sport" TEXT NOT NULL, "source" TEXT NOT NULL, "durationS" DOUBLE, "energyKcal" DOUBLE, "avgHr" INTEGER, "maxHr" INTEGER, "strain" DOUBLE, "distanceM" DOUBLE, "zonesJSON" TEXT, "notes" TEXT, "steps" INTEGER, PRIMARY KEY ("deviceId", "startTs", "sport"));
CREATE TABLE IF NOT EXISTS "metricSeries" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "key" TEXT NOT NULL, "value" DOUBLE NOT NULL, PRIMARY KEY ("deviceId", "day", "key"));"#;

const LAB_DDL: &str = r#"CREATE TABLE IF NOT EXISTS "labMarker" ("id" TEXT PRIMARY KEY, "deviceId" TEXT NOT NULL, "markerKey" TEXT NOT NULL, "category" TEXT NOT NULL, "day" TEXT NOT NULL, "takenAt" INTEGER NOT NULL, "value" DOUBLE, "valueText" TEXT, "unit" TEXT NOT NULL, "source" TEXT NOT NULL, "note" TEXT, "referenceText" TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_labMarker_natural" ON "labMarker"("deviceId", "markerKey", "takenAt", "source");"#;

pub(crate) fn lab_list(c: &Connection) -> Vec<LabReading> {
    let Ok(mut st) = c.prepare("SELECT id, markerKey, category, day, value, valueText, unit, source, note FROM labMarker ORDER BY takenAt DESC LIMIT 2000") else {
        return vec![];
    };
    st.query_map([], |r| {
        Ok(LabReading { id: r.get(0)?, marker_key: r.get(1)?, category: r.get(2)?, day: r.get(3)?, value: r.get(4)?, value_text: r.get(5)?, unit: r.get(6)?, source: r.get(7)?, note: r.get(8)? })
    })
    .map(|it| it.flatten().collect())
    .unwrap_or_default()
}

pub(crate) fn lab_add_core(c: &Connection, day: &str, marker: &str, value: f64, unit: &str, note: Option<&str>) -> Result<(), String> {
    if !valid_day(day) || marker.trim().is_empty() || !value.is_finite() {
        return Err("Enter a date, a marker name and a number.".into());
    }
    c.execute_batch(LAB_DDL).map_err(|e| e.to_string())?;
    let key: String = marker.trim().to_lowercase().chars().map(|ch| if ch.is_alphanumeric() { ch } else { '_' }).collect();
    let taken = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").unwrap().and_hms_opt(12, 0, 0).unwrap().and_utc().timestamp();
    c.execute(
        "INSERT OR REPLACE INTO labMarker (id, deviceId, markerKey, category, day, takenAt, value, valueText, unit, source, note, referenceText) VALUES (?1, 'my-whoop', ?2, 'other', ?3, ?4, ?5, NULL, ?6, 'manual', ?7, NULL)",
        params![format!("{key}-{taken}-manual"), key, day, taken, value, unit.trim(), note],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_lab_book() -> Result<Vec<LabReading>, String> {
    blocking(|| Ok(lab_list(&open_store()?))).await
}

#[tauri::command]
#[specta::specta]
pub async fn noop_lab_add(day: String, marker: String, value: f64, unit: String, note: Option<String>) -> Result<Vec<LabReading>, String> {
    blocking(move || {
        let c = open_store()?;
        lab_add_core(&c, &day, &marker, value, &unit, note.as_deref())?;
        Ok(lab_list(&c))
    })
    .await
}

// ── Lift log ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LiftEntry {
    pub start_ts: i64,
    pub end_ts: i64,
    pub sport: String,
    pub source: String,
    pub notes: Option<String>,
    pub sets: u32,
    pub volume_kg: f64,
}

pub(crate) fn lift_log_core(c: &Connection) -> Vec<LiftEntry> {
    let mut out: Vec<LiftEntry> = Vec::new();
    if let Ok(mut st) = c.prepare(
        "SELECT s.startTs, COALESCE(s.endTs, s.startTs), s.sport, 'lift-log', s.note, COUNT(t.id), COALESCE(SUM(COALESCE(t.weightKg,0)*COALESCE(t.reps,0)),0)
         FROM liftSession s LEFT JOIN liftSet t ON t.sessionId = s.id AND t.isWarmup = 0 GROUP BY s.id ORDER BY s.startTs DESC LIMIT 500",
    ) {
        out.extend(st.query_map([], |r| Ok(LiftEntry { start_ts: r.get(0)?, end_ts: r.get(1)?, sport: r.get(2)?, source: r.get(3)?, notes: r.get(4)?, sets: r.get::<_, i64>(5)? as u32, volume_kg: r.get(6)? })).map(|it| it.flatten().collect::<Vec<_>>()).unwrap_or_default());
    }
    if let Ok(mut st) = c.prepare("SELECT startTs, endTs, sport, source, notes FROM workout WHERE deviceId='lifting' OR source IN ('hevy','liftosaur','lifting') ORDER BY startTs DESC LIMIT 500") {
        out.extend(st.query_map([], |r| Ok(LiftEntry { start_ts: r.get(0)?, end_ts: r.get(1)?, sport: r.get(2)?, source: r.get(3)?, notes: r.get(4)?, sets: 0, volume_kg: 0.0 })).map(|it| it.flatten().collect::<Vec<_>>()).unwrap_or_default());
    }
    out.sort_by(|a, b| b.start_ts.cmp(&a.start_ts));
    out
}

#[tauri::command]
#[specta::specta]
pub async fn noop_lift_log() -> Result<Vec<LiftEntry>, String> {
    blocking(|| Ok(lift_log_core(&open_store()?))).await
}

// ── Manual workouts (NOOP: deviceId = strap id, source "manual"; the engine scores them) ──

pub(crate) fn add_workout_core(c: &Connection, start: i64, end: i64, sport: &str, kcal: Option<f64>, avg_hr: Option<i64>, notes: Option<&str>) -> Result<(), String> {
    let sport = sport.trim();
    if end <= start || end - start > 24 * 3600 || sport.is_empty() || sport.len() > 60 {
        return Err("Check the start, end and sport.".into());
    }
    c.execute(
        "INSERT OR REPLACE INTO workout (deviceId, startTs, endTs, sport, source, durationS, energyKcal, avgHr, maxHr, strain, distanceM, zonesJSON, notes, steps) VALUES ('my-whoop', ?1, ?2, ?3, 'manual', ?4, ?5, ?6, NULL, NULL, NULL, NULL, ?7, NULL)",
        params![start, end, sport, (end - start) as f64, kcal, avg_hr, notes],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Log a workout by hand (NOOP's ManualWorkoutSheet). Scores are refreshed in the background.
#[tauri::command]
#[specta::specta]
pub async fn noop_workout_add(start_ts: i64, end_ts: i64, sport: String, kcal: Option<f64>, avg_hr: Option<i64>, notes: Option<String>) -> Result<(), String> {
    blocking(move || add_workout_core(&open_store()?, start_ts, end_ts, &sport, kcal, avg_hr, notes.as_deref())).await?;
    score::spawn_background(3);
    Ok(())
}

// ── Journal logging (NOOP's native journal: deviceId "noop-journal") ──

pub(crate) fn journal_log_core(c: &Connection, day: &str, question: &str, yes: bool, value: Option<f64>, notes: Option<&str>) -> Result<(), String> {
    if !valid_day(day) || question.trim().is_empty() || question.len() > 120 {
        return Err("Pick a day and a question.".into());
    }
    c.execute(
        "INSERT OR REPLACE INTO journal (deviceId, day, question, answeredYes, notes, numericValue) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![JOURNAL_DEVICE, day, question.trim(), yes as i64, notes, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_journal_log(day: String, question: String, yes: bool, value: Option<f64>, notes: Option<String>) -> Result<(), String> {
    blocking(move || journal_log_core(&open_store()?, &day, &question, yes, value, notes.as_deref())).await
}

// ── Hydration and caffeine (NOOP keeps these in UserDefaults; Amara keeps a JSON log beside the store) ──

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IntakeEntry {
    pub ts: i64,
    /// "water" (ml) or "caffeine" (mg)
    pub kind: String,
    pub amount: Option<f64>,
}

fn intake_path(health: &Path) -> PathBuf {
    health.join("intake-log.json")
}

pub(crate) fn intake_read(health: &Path) -> Vec<IntakeEntry> {
    std::fs::read(intake_path(health)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub(crate) fn intake_add_core(health: &Path, e: IntakeEntry) -> Result<Vec<IntakeEntry>, String> {
    if !matches!(e.kind.as_str(), "water" | "caffeine") || e.amount.is_some_and(|a| !(0.0..=5000.0).contains(&a)) {
        return Err("That amount doesn't look right.".into());
    }
    let mut v = intake_read(health);
    v.push(e);
    v.sort_by(|a, b| b.ts.cmp(&a.ts));
    v.truncate(5000);
    std::fs::create_dir_all(health).map_err(|e| e.to_string())?;
    std::fs::write(intake_path(health), serde_json::to_vec(&v).unwrap()).map_err(|e| e.to_string())?;
    Ok(v)
}

#[tauri::command]
#[specta::specta]
pub async fn noop_intake_log() -> Vec<IntakeEntry> {
    intake_read(&score::health_dir())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_intake_add(kind: String, amount: Option<f64>) -> Result<Vec<IntakeEntry>, String> {
    intake_add_core(&score::health_dir(), IntakeEntry { ts: chrono::Utc::now().timestamp(), kind, amount })
}

// ── File imports (offline; NOOP's parsers) ──

pub(crate) fn import_kind_ok(kind: &str) -> Option<(&'static str, &'static [&'static str])> {
    match kind {
        "apple-health" => Some(("Choose your Apple Health export (export.zip or export.xml)", &["zip", "xml"])),
        "lifting" => Some(("Choose a Hevy CSV or Liftosaur JSON export", &["csv", "json"])),
        "activity" => Some(("Choose a GPX, TCX or FIT workout file", &["gpx", "tcx", "fit"])),
        "labs" => Some(("Choose a lab markers CSV", &["csv"])),
        _ => None,
    }
}

/// Pick a file and import it with NOOP's own parser into Amara's store. Nothing is uploaded.
#[tauri::command]
#[specta::specta]
pub async fn noop_import_file(app: tauri::AppHandle, kind: String) -> Result<Value, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let (title, exts) = import_kind_ok(&kind).ok_or("Unknown import.")?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut d = app.dialog().file().set_title(title).add_filter("Export", exts);
        if let Some(w) = app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        d.blocking_pick_file()
    })
    .await
    .map_err(|_| "The file picker couldn't open.".to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(serde_json::json!({"ok": false, "cancelled": true}));
    };
    let r = blocking(move || helper_json(vec!["import".into(), "--kind".into(), kind.into(), "--file".into(), path.into()])).await?;
    if r.get("ok").and_then(Value::as_bool) == Some(true) {
        score::spawn_background(score::DEFAULT_DAYS);
    }
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(super::super::store::SCHEMA).unwrap();
        c.execute_batch(DERIVED_DDL).unwrap();
        c
    }

    #[test]
    fn journal_and_workout_writes_validate() {
        let c = mem();
        journal_log_core(&c, "2026-12-02", "Caffeine", true, Some(2.0), None).unwrap();
        journal_log_core(&c, "2026-12-02", "Caffeine", false, None, Some("none")).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM journal WHERE deviceId='noop-journal'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        assert!(journal_log_core(&c, "12/02", "x", true, None, None).is_err());
        add_workout_core(&c, 1000, 4600, "Running", Some(300.0), None, None).unwrap();
        assert!(add_workout_core(&c, 10, 5, "Running", None, None, None).is_err());
        let src: String = c.query_row("SELECT source FROM workout", [], |r| r.get(0)).unwrap();
        assert_eq!(src, "manual");
    }

    #[test]
    fn lab_book_round_trip() {
        let c = mem();
        lab_add_core(&c, "2026-11-01", "LDL Cholesterol", 95.0, "mg/dL", None).unwrap();
        lab_add_core(&c, "2026-11-01", "LDL Cholesterol", 97.0, "mg/dL", None).unwrap();
        let l = lab_list(&c);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].marker_key, "ldl_cholesterol");
        assert_eq!(l[0].value, Some(97.0));
        assert!(lab_add_core(&c, "bad", "x", 1.0, "", None).is_err());
    }

    #[test]
    fn monitor_and_lifts_tolerate_empty_or_missing_tables() {
        let c = mem();
        c.execute("INSERT INTO metricSeries (deviceId, day, key, value) VALUES ('my-whoop-noop','2026-11-28','fitness_age',31.5)", []).unwrap();
        let m = health_monitor_core(&c);
        assert_eq!(m.fitness_age.len(), 1);
        assert!(m.vo2max.is_empty());
        let bare = Connection::open_in_memory().unwrap();
        assert!(lift_log_core(&bare).is_empty());
        assert!(lab_list(&bare).is_empty());
    }

    #[test]
    fn intake_log_appends_and_validates() {
        let d = std::env::temp_dir().join(format!("amara-intake-{}", uuid::Uuid::new_v4()));
        let v = intake_add_core(&d, IntakeEntry { ts: 1, kind: "water".into(), amount: Some(250.0) }).unwrap();
        assert_eq!(v.len(), 1);
        assert!(intake_add_core(&d, IntakeEntry { ts: 2, kind: "beer".into(), amount: None }).is_err());
        assert_eq!(intake_read(&d).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn helper_output_and_inputs() {
        assert_eq!(parse_last_json("x\n{\"ok\":true}\n").unwrap()["ok"], true);
        assert!(parse_last_json("[1]").is_none());
        assert!(valid_day("2026-12-02") && !valid_day("2026-13-02"));
        assert!(import_kind_ok("apple-health").is_some() && import_kind_ok("mi-band").is_none());
    }
}
