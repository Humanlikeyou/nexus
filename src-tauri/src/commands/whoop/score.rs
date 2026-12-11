//! NOOP scoring inside Amara (Option A, Taisun 2026-12-02). Amara ships NOOP's own Swift scoring engine
//! as a hidden helper (`Contents/MacOS/noop-score`, source `src-tauri/sidecars/noop-score`) and runs it on
//! Amara's own health store, so recovery, strain, sleep stages, HRV, RHR, steps and skin temp are computed
//! from raw strap data exactly as NOOP computes them (validated 21/21 days, 28/28 nights bit-exact; see
//! the sidecar README). Results are written under `my-whoop-noop`, where NOOP writes them, so every
//! existing screen picks them up.
//!
//! Safety: the helper is only ever pointed at Amara's store. A path that is NOOP's live store, or inside
//! NOOP's OpenWhoop folder, is refused. No network (the helper has none; NEXUS_OUTBOUND_DISABLED=1 is
//! passed anyway), no UI, no Bluetooth. NOOP is PolyForm Noncommercial 1.0.0 (Copyright 2026 NoopApp).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const HELPER: &str = "noop-score";
const REPORT_FILE: &str = "last-score.json";
/// NOOP's own post-sync window.
pub const DEFAULT_DAYS: u32 = 21;
const MAX_DAYS: u32 = 4000;
const TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// One helper run at a time (scoring or the Charge-reasons backfill).
pub(crate) static RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScoreReport {
    pub ok: bool,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub days: u32,
    /// Computed (`my-whoop-noop`) daily rows in the store after the run.
    #[serde(default)]
    pub computed_rows: u32,
    /// Of those, rows with a recovery score.
    #[serde(default)]
    pub recovery_rows: u32,
    /// NOOP settings the helper loaded (profile, baselines, sleep flags).
    #[serde(default)]
    pub prefs: u32,
    #[serde(default)]
    pub seconds: f64,
    #[serde(default)]
    pub error: Option<String>,
    /// Unix seconds when the run finished (set by Amara).
    #[serde(default)]
    pub at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScoreStatus {
    /// The helper binary was found.
    pub available: bool,
    pub running: bool,
    pub last: Option<ScoreReport>,
}

impl ScoreReport {
    fn failed(msg: &str, days: u32) -> Self {
        ScoreReport { ok: false, version: None, days, computed_rows: 0, recovery_rows: 0, prefs: 0, seconds: 0.0, error: Some(msg.to_string()), at: 0 }
    }
}

/// Where the helper may live, in order: `NOOP_SCORE_BIN`, next to Amara's own executable (the bundle's
/// `Contents/MacOS`), then (debug builds) the staged sidecar and the SwiftPM build output.
pub(crate) fn helper_candidates(env_bin: Option<PathBuf>, exe_dir: Option<PathBuf>, manifest: &Path, debug: bool) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(p) = env_bin {
        v.push(p);
    }
    if let Some(d) = exe_dir {
        v.push(d.join(HELPER));
    }
    if debug {
        v.push(manifest.join("binaries").join(format!("{HELPER}-aarch64-apple-darwin")));
        v.push(manifest.join("sidecars/noop-score/.build/release").join(HELPER));
    }
    v
}

pub(crate) fn helper_path() -> Option<PathBuf> {
    let env_bin = std::env::var_os("NOOP_SCORE_BIN").map(PathBuf::from);
    let exe_dir = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf));
    helper_candidates(env_bin, exe_dir, Path::new(env!("CARGO_MANIFEST_DIR")), cfg!(debug_assertions))
        .into_iter()
        .find(|p| p.is_file())
}

/// True when `store` is NOOP's live database or anywhere in NOOP's OpenWhoop folder.
pub(crate) fn is_noop_store(store: &Path, noop_live: Option<&Path>, home: &Path) -> bool {
    // Canonicalise through symlinks (/var → /private/var); a missing file resolves via its folder.
    let canon = |p: &Path| {
        std::fs::canonicalize(p).unwrap_or_else(|_| match (p.parent(), p.file_name()) {
            (Some(d), Some(f)) => std::fs::canonicalize(d).map(|d| d.join(f)).unwrap_or_else(|_| p.to_path_buf()),
            _ => p.to_path_buf(),
        })
    };
    let s = canon(store);
    if let Some(n) = noop_live {
        if s == canon(n) {
            return true;
        }
    }
    let openwhoop = canon(&home.join("Library/Application Support/OpenWhoop"));
    s.starts_with(&openwhoop)
}

/// The helper prints one JSON line; take the last line that parses.
pub(crate) fn parse_report(stdout: &str, days: u32) -> ScoreReport {
    stdout
        .lines()
        .rev()
        .find_map(|l| serde_json::from_str::<ScoreReport>(l.trim()).ok())
        .unwrap_or_else(|| ScoreReport::failed("The scoring helper gave no result.", days))
}

/// Run the helper with `args` (blocking) and return its stdout, or a plain error.
pub(crate) fn run_raw(bin: &Path, args: &[std::ffi::OsString]) -> Result<String, &'static str> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", dirs::home_dir().unwrap_or_default())
        .env("NEXUS_OUTBOUND_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|_| "The scoring helper could not start.")?;
    // Drain stdout on a thread so a large result can't fill the pipe and stall the helper.
    let mut so = child.stdout.take().ok_or("The scoring helper could not start.")?;
    let reader = std::thread::spawn(move || {
        use std::io::Read;
        let mut out = String::new();
        let _ = so.read_to_string(&mut out);
        out
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() > TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Scoring took too long and was stopped.");
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(250)),
            Err(_) => return Err("The scoring helper stopped unexpectedly."),
        }
    }
    reader.join().map_err(|_| "The scoring helper gave no result.")
}

/// The report plus the engine's Charge confidence and reasons for the same pass (`--detail`).
fn run_helper(bin: &Path, store: &Path, prefs: Option<&Path>, days: u32) -> (ScoreReport, Vec<super::charge::ChargeDetail>) {
    let mut args: Vec<std::ffi::OsString> = vec!["score".into(), "--store".into(), store.into(), "--days".into(), days.to_string().into(), "--detail".into()];
    if let Some(p) = prefs {
        args.push("--prefs".into());
        args.push(p.into());
    }
    match run_raw(bin, &args) {
        Ok(out) => (parse_report(&out, days), super::charge::parse_charge(&out)),
        Err(e) => (ScoreReport::failed(e, days), vec![]),
    }
}

/// Score `days` of Amara's store at `health/whoop.sqlite` and save the report next to it.
pub(crate) fn score_store(health: &Path, days: u32, now: i64) -> ScoreReport {
    let days = days.clamp(1, MAX_DAYS);
    let store = health.join("whoop.sqlite");
    let home = dirs::home_dir().unwrap_or_default();
    let noop_live = super::super::noop::resolve_noop_source().ok();
    if is_noop_store(&store, noop_live.as_deref(), &home) {
        return ScoreReport::failed("Refusing to score NOOP's own database.", days);
    }
    if !store.is_file() {
        return ScoreReport::failed("Amara has no health store yet. Import NOOP history first.", days);
    }
    let Some(bin) = helper_path() else {
        return ScoreReport::failed("The scoring helper is not installed in this build.", days);
    };
    if RUNNING.swap(true, Ordering::SeqCst) {
        return ScoreReport::failed("Scoring is already running.", days);
    }
    let prefs = health.join("noop-settings.json");
    let (mut r, charge) = run_helper(&bin, &store, prefs.is_file().then_some(prefs.as_path()), days);
    RUNNING.store(false, Ordering::SeqCst);
    r.at = now;
    // The reasons from this pass explain the scores it just wrote; keep the ones that match the store.
    if r.ok && !charge.is_empty() {
        if let (Ok(src), Ok(detail)) = (super::super::noop::open_store(&store), super::charge::open_detail(health)) {
            let reference = super::charge::reference_recovery(&src, "my-whoop");
            let _ = super::charge::store_details(&detail, &charge, &reference, days, now);
        }
    }
    if let Ok(t) = serde_json::to_string_pretty(&r) {
        let _ = std::fs::write(health.join(REPORT_FILE), t);
    }
    super::super::unified_log::log_line(
        "noop_score",
        super::super::unified_log::Level::Info,
        &format!("ok={} days={} rows={} recovery={} secs={:.0}", r.ok, r.days, r.computed_rows, r.recovery_rows, r.seconds),
    );
    r
}

pub(crate) fn last_report(health: &Path) -> Option<ScoreReport> {
    serde_json::from_str(&std::fs::read_to_string(health.join(REPORT_FILE)).ok()?).ok()
}

pub(crate) fn health_dir() -> PathBuf {
    crate::app_paths::data_dir().join("health")
}

/// Score in the background (after a strap offload). Silent if a run is already going.
pub(crate) fn spawn_background(days: u32) {
    std::thread::spawn(move || {
        let health = health_dir();
        let r = score_store(&health, days, chrono::Utc::now().timestamp());
        if r.ok && days < DEFAULT_DAYS {
            morning_backfill(&health);
        }
    });
}

/// When a morning backfill last ran (unix s); it may run again after BACKFILL_EVERY_S.
static BACKFILLED: std::sync::Mutex<i64> = std::sync::Mutex::new(0);
const BACKFILL_EVERY_S: i64 = 15 * 60;

/// Pure: after a short (Lucid) pass, run the full pass when this morning's wake day has its sleep but no
/// recovery, between 04:00 and 13:59 local, at most every 15 minutes (07:57 wiped it again after one backfill). Taisun 2026-12-11: the 07:22 two-day pass (Lucid's
/// night window) wrote no recovery over today and yesterday, and nothing re-scored them until 11:00.
pub fn backfill_due(local_hour: u32, has_sleep: bool, has_recovery: bool, ran_recently: bool) -> bool {
    (4..14).contains(&local_hour) && has_sleep && !has_recovery && !ran_recently
}

fn morning_backfill(health: &Path) {
    let now = chrono::Local::now();
    let today = now.format("%Y-%m-%d").to_string();
    let hour = chrono::Timelike::hour(&now);
    let row: Option<(bool, bool)> = super::super::noop::open_store(&health.join("whoop.sqlite")).ok().and_then(|c| {
        c.query_row(
            "SELECT totalSleepMin IS NOT NULL, recovery IS NOT NULL FROM dailyMetric WHERE deviceId = 'my-whoop-noop' AND day = ?1",
            [&today],
            |r| Ok((r.get::<_, bool>(0)?, r.get::<_, bool>(1)?)),
        )
        .ok()
    });
    let Some((has_sleep, has_recovery)) = row else { return };
    let now_s = chrono::Utc::now().timestamp();
    let mut last = BACKFILLED.lock().unwrap_or_else(|e| e.into_inner());
    if !backfill_due(hour, has_sleep, has_recovery, now_s - *last < BACKFILL_EVERY_S) {
        return;
    }
    *last = now_s;
    drop(last);
    super::super::unified_log::log_line("noop_score", super::super::unified_log::Level::Info, "morning backfill: full pass for today's recovery");
    let _ = score_store(health, DEFAULT_DAYS, chrono::Utc::now().timestamp());
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DebtNight {
    pub day: String,
    pub slept_min: f64,
    pub delta_min: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DayValue {
    pub day: String,
    pub value: f64,
}

/// NOOP's sleep debt ledger and sleep consistency, computed by NOOP's own code in the helper.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SleepDebtReport {
    pub ok: bool,
    /// Personal sleep need (minutes) the ledger measures against.
    #[serde(default)]
    pub need_min: f64,
    /// Current debt (minutes, 0 = on target).
    #[serde(default)]
    pub debt_min: f64,
    #[serde(default)]
    pub nights: Vec<DebtNight>,
    #[serde(default)]
    pub debt_series: Vec<DayValue>,
    /// 0–1, from the last 28 nights; null under 3 nights.
    #[serde(default)]
    pub consistency: Option<f64>,
    #[serde(default)]
    pub consistency_nights: u32,
    #[serde(default)]
    pub error: Option<String>,
}

pub(crate) fn parse_debt(stdout: &str) -> Option<SleepDebtReport> {
    stdout.lines().rev().find_map(|l| serde_json::from_str::<SleepDebtReport>(l.trim()).ok())
}

/// Sleep debt and consistency from Amara's store (read only), using NOOP's SleepDebt ledger.
#[tauri::command]
#[specta::specta]
pub async fn whoop_sleep_debt() -> Result<SleepDebtReport, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let store = health_dir().join("whoop.sqlite");
        let home = dirs::home_dir().unwrap_or_default();
        let noop_live = super::super::noop::resolve_noop_source().ok();
        if is_noop_store(&store, noop_live.as_deref(), &home) || !store.is_file() {
            return Err("Amara has no health store yet.".to_string());
        }
        let bin = helper_path().ok_or("The scoring helper is not installed in this build.")?;
        let out = run_raw(&bin, &["metrics".into(), "--store".into(), store.into()]).map_err(str::to_string)?;
        parse_debt(&out).ok_or_else(|| "The scoring helper gave no result.".to_string())
    })
    .await
    .map_err(|_| "Sleep debt could not be worked out.".to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn whoop_score_status() -> ScoreStatus {
    ScoreStatus { available: helper_path().is_some(), running: RUNNING.load(Ordering::SeqCst), last: last_report(&health_dir()) }
}

/// Recompute NOOP's scores from raw data in Amara's own store (default: NOOP's 21-day window).
#[tauri::command]
#[specta::specta]
pub async fn whoop_score_now(days: Option<u32>) -> Result<ScoreReport, String> {
    let days = days.unwrap_or(DEFAULT_DAYS);
    tauri::async_runtime::spawn_blocking(move || score_store(&health_dir(), days, chrono::Utc::now().timestamp()))
        .await
        .map_err(|_| "Scoring could not run.".to_string())
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_short_pass_that_leaves_the_morning_without_recovery_gets_one_full_pass() {
        // Taisun 2026-12-11 07:22: sleep in, recovery empty after Lucid's 2-day pass.
        assert!(backfill_due(7, true, false, false));
        assert!(!backfill_due(7, true, true, false)); // recovery already there
        assert!(!backfill_due(7, false, false, false)); // the night isn't in yet
        assert!(!backfill_due(7, true, false, true)); // not twice within 15 minutes
        assert!(!backfill_due(2, true, false, false)); // never in the middle of the night (Lucid needs short passes)
        assert!(!backfill_due(14, true, false, false));
    }
    use super::*;

    #[test]
    fn parses_the_helper_line() {
        let out = "noise\n{\"ok\":true,\"version\":\"1.0.0\",\"days\":21,\"computedRows\":21,\"recoveryRows\":20,\"prefs\":45,\"diagnostics\":180,\"seconds\":90.5}\n";
        let r = parse_report(out, 21);
        assert!(r.ok);
        assert_eq!((r.computed_rows, r.recovery_rows, r.prefs), (21, 20, 45));
        let bad = parse_report("", 7);
        assert!(!bad.ok && bad.days == 7 && bad.error.is_some());
        let err = parse_report("{\"ok\":false,\"error\":\"store not found\"}", 21);
        assert_eq!(err.error.as_deref(), Some("store not found"));
    }

    #[test]
    fn parses_sleep_debt() {
        let out = r#"{"consistency":0.82,"consistencyNights":28,"debtMin":55.2,"debtSeries":[{"day":"2026-12-02","value":55.2}],"needMin":508,"nights":[{"day":"2026-12-02","sleptMin":450,"deltaMin":-58}],"ok":true}"#;
        let r = parse_debt(out).unwrap();
        assert!(r.ok && r.nights.len() == 1 && r.debt_series[0].value == 55.2);
        assert_eq!(r.consistency, Some(0.82));
        let none = parse_debt(r#"{"ok":true,"consistency":null}"#).unwrap();
        assert_eq!(none.consistency, None);
    }

    #[test]
    fn refuses_noop_store() {
        let home = std::env::temp_dir().join(format!("amara-score-{}", uuid::Uuid::new_v4()));
        let ow = home.join("Library/Application Support/OpenWhoop");
        std::fs::create_dir_all(&ow).unwrap();
        let live = ow.join("whoop.sqlite");
        std::fs::write(&live, b"x").unwrap();
        assert!(is_noop_store(&live, Some(&live), home.as_path()));
        assert!(is_noop_store(&ow.join("other.sqlite"), None, home.as_path()));
        let amara = home.as_path().join("amara/health/whoop.sqlite");
        assert!(!is_noop_store(&amara, Some(&live), home.as_path()));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn helper_lookup_order() {
        let m = Path::new("/m");
        let v = helper_candidates(Some("/e/noop-score".into()), Some("/app/Contents/MacOS".into()), m, true);
        assert_eq!(v[0], PathBuf::from("/e/noop-score"));
        assert_eq!(v[1], PathBuf::from("/app/Contents/MacOS/noop-score"));
        assert_eq!(v.len(), 4);
        assert_eq!(helper_candidates(None, None, m, false).len(), 0);
    }

    #[test]
    fn missing_store_is_reported_not_created() {
        let d = std::env::temp_dir().join(format!("amara-score-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let r = score_store(&d, 21, 0);
        assert!(!r.ok);
        assert!(!d.join("whoop.sqlite").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Real run: NOOP_SCORE_HEALTH=<dir holding a COPY whoop.sqlite> cargo test real_score -- --ignored
    #[test]
    #[ignore]
    fn real_score() {
        let h = PathBuf::from(std::env::var("NOOP_SCORE_HEALTH").expect("NOOP_SCORE_HEALTH"));
        // Same settings path the app uses: NOOP's non-secret prefs → <health>/noop-settings.json.
        super::super::extra::import_settings_core(&dirs::home_dir().unwrap(), &h).expect("settings");
        let r = score_store(&h, DEFAULT_DAYS, 1);
        assert!(r.ok, "{r:?}");
        assert!(r.computed_rows > 0);
    }
}
