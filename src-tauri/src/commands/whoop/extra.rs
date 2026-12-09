//! Read-only views of NOOP data Amara didn't read before: journal, Lucid dream events, battery history,
//! the store's table summary, and NOOP's settings (imported once into Amara, secrets excluded).
//! Every read goes through `noop::resolve_store_path` (Amara's own store once imported/owned).

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

fn open_ro(p: &Path) -> Result<Connection, String> {
    let c = Connection::open_with_flags(p, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|_| "The health store could not be opened.".to_string())?;
    c.busy_timeout(std::time::Duration::from_secs(2)).ok();
    Ok(c)
}

fn store() -> Result<PathBuf, String> {
    super::super::noop::resolve_store_path()
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntry {
    pub day: String,
    pub question: String,
    pub answered_yes: bool,
    pub notes: Option<String>,
    pub numeric_value: Option<f64>,
}

pub(crate) fn journal_in(p: &Path, days: u32) -> Result<Vec<JournalEntry>, String> {
    let c = open_ro(p)?;
    let mut st = c
        .prepare(
            "SELECT day, question, answeredYes, notes, numericValue FROM journal
             WHERE day >= date('now', ?1) ORDER BY day DESC, question LIMIT 20000",
        )
        .map_err(|_| "The journal is not in this store.".to_string())?;
    let rows = st
        .query_map(params![format!("-{} days", days.clamp(1, 3650))], |r| {
            Ok(JournalEntry {
                day: r.get(0)?,
                question: r.get(1)?,
                answered_yes: r.get::<_, i64>(2)? != 0,
                notes: r.get(3)?,
                numeric_value: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_journal(days: Option<u32>) -> Result<Vec<JournalEntry>, String> {
    let p = store()?;
    tauri::async_runtime::spawn_blocking(move || journal_in(&p, days.unwrap_or(90))).await.map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BatteryPoint {
    pub ts: i64,
    pub soc: Option<f64>,
    pub charging: Option<bool>,
}

pub(crate) fn battery_in(p: &Path, days: u32) -> Result<Vec<BatteryPoint>, String> {
    let c = open_ro(p)?;
    let since = chrono::Utc::now().timestamp() - days.clamp(1, 90) as i64 * 86_400;
    let mut st = c
        .prepare("SELECT ts, soc, charging FROM battery WHERE ts >= ?1 ORDER BY ts LIMIT 20000")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map([since], |r| Ok(BatteryPoint { ts: r.get(0)?, soc: r.get(1)?, charging: r.get(2)? }))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_battery_history(days: Option<u32>) -> Result<Vec<BatteryPoint>, String> {
    let p = store()?;
    tauri::async_runtime::spawn_blocking(move || battery_in(&p, days.unwrap_or(14))).await.map_err(|e| e.to_string())?
}

/// design-1202 round 2: one main sleep per night, for the bedtime-to-wake consistency bars.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SleepWindow {
    /// The Asia/Tokyo day the sleep ended on (the same day key as the hypnogram).
    pub day: String,
    /// Unix seconds; a user-adjusted start wins over the recorded one.
    pub start_ts: i64,
    pub end_ts: i64,
}

/// Shortest session counted as a night's main sleep; anything shorter is a nap and left out.
const MAIN_SLEEP_MIN_S: i64 = 3 * 3600;

pub(crate) fn sleep_windows_in(p: &Path, days: u32, now: i64) -> Result<Vec<SleepWindow>, String> {
    let c = open_ro(p)?;
    let since = now - (days.clamp(1, 90) as i64 + 1) * 86_400;
    let mut st = c
        .prepare("SELECT COALESCE(startTsAdjusted, startTs), endTs FROM sleepSession WHERE endTs >= ?1 AND endTs > COALESCE(startTsAdjusted, startTs) ORDER BY endTs LIMIT 2000")
        .map_err(|e| e.to_string())?;
    let rows: Vec<(i64, i64)> = st
        .query_map([since], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let jst = chrono::FixedOffset::east_opt(9 * 3600).expect("JST offset");
    let mut by_day: std::collections::BTreeMap<String, (i64, i64)> = std::collections::BTreeMap::new();
    for (start, end) in rows {
        if end - start < MAIN_SLEEP_MIN_S {
            continue;
        }
        let Some(t) = chrono::DateTime::from_timestamp(end, 0) else { continue };
        let day = t.with_timezone(&jst).format("%Y-%m-%d").to_string();
        let keep = by_day.get(&day).map_or(true, |(s, e)| end - start > e - s);
        if keep {
            by_day.insert(day, (start, end));
        }
    }
    let skip = by_day.len().saturating_sub(days.clamp(1, 90) as usize);
    Ok(by_day.into_iter().skip(skip).map(|(day, (start_ts, end_ts))| SleepWindow { day, start_ts, end_ts }).collect())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_sleep_windows(days: Option<u32>) -> Result<Vec<SleepWindow>, String> {
    let p = store()?;
    let now = chrono::Utc::now().timestamp();
    tauri::async_runtime::spawn_blocking(move || sleep_windows_in(&p, days.unwrap_or(14), now)).await.map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoreTable {
    pub name: String,
    /// Approximate (largest rowid): instant on the 7-million-row sample tables.
    pub rows: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoreSummary {
    /// "amara" when Amara reads its own store, "noop" while it still reads NOOP's.
    pub owner: String,
    pub bytes: i64,
    pub tables: Vec<StoreTable>,
}

pub(crate) fn summary_in(p: &Path, owner: &str) -> Result<StoreSummary, String> {
    let c = open_ro(p)?;
    let names: Vec<String> = {
        let mut st = c
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'grdb_migrations' ORDER BY name")
            .map_err(|e| e.to_string())?;
        let r = st.query_map([], |r| r.get(0)).map_err(|e| e.to_string())?;
        r.collect::<Result<_, _>>().map_err(|e| e.to_string())?
    };
    let mut tables = Vec::new();
    for n in names {
        // MAX(rowid) is instant on huge tables; WITHOUT ROWID tables fall back to count(*).
        let rows = c
            .query_row(&format!("SELECT COALESCE(MAX(rowid), 0) FROM \"{n}\""), [], |r| r.get(0))
            .or_else(|_| c.query_row(&format!("SELECT count(*) FROM \"{n}\""), [], |r| r.get(0)))
            .unwrap_or(0);
        tables.push(StoreTable { name: n, rows });
    }
    let bytes = std::fs::metadata(p).map(|m| m.len() as i64).unwrap_or(0);
    Ok(StoreSummary { owner: owner.into(), bytes, tables })
}

#[tauri::command]
#[specta::specta]
pub async fn noop_store_summary() -> Result<StoreSummary, String> {
    let p = store()?;
    let owner = if p == super::super::noop::amara_store_path() { "amara" } else { "noop" };
    tauri::async_runtime::spawn_blocking(move || summary_in(&p, owner)).await.map_err(|e| e.to_string())?
}

// ── Lucid dream events (NOOP's jsonl log) ──

#[derive(Debug, Clone, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LucidNight {
    pub session_id: String,
    pub sleep_onset: Option<i64>,
    pub cues: i64,
    pub rem_episodes: i64,
    pub arousals: i64,
    pub last_stop_reason: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LucidSummary {
    pub events: i64,
    pub cues_sent: i64,
    pub tests_sent: i64,
    pub nights: Vec<LucidNight>,
}

/// Lucid logs: Amara's imported copy first, then NOOP's own (read-only).
fn lucid_paths() -> Vec<PathBuf> {
    let mut v = vec![crate::app_paths::data_dir().join("health").join("lucid_dream_events.jsonl")];
    if let Some(h) = dirs::home_dir() {
        for d in ["com.noopapp.noop.lucid-preview", "com.noopapp.noop"] {
            v.push(h.join("Library/Application Support").join(d).join("lucid_dream_events.jsonl"));
        }
    }
    v
}

pub(crate) fn lucid_from(text: &str) -> LucidSummary {
    let mut s = LucidSummary::default();
    let mut nights: std::collections::BTreeMap<String, LucidNight> = Default::default();
    for line in text.lines() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
        s.events += 1;
        let ev = v.get("event").and_then(|e| e.as_str()).unwrap_or("");
        if ev == "manual_test_sent" {
            s.tests_sent += 1;
        }
        let Some(id) = v.get("sleepSessionID").and_then(|e| e.as_str()) else { continue };
        let n = nights.entry(id.to_string()).or_insert_with(|| LucidNight { session_id: id.into(), ..Default::default() });
        n.sleep_onset = v.get("sleepOnset").and_then(|x| x.as_i64()).or(n.sleep_onset);
        match ev {
            "cue_sent" => {
                n.cues += 1;
                s.cues_sent += 1;
            }
            "rem_episode_ended" => n.rem_episodes += 1,
            "probable_arousal" => n.arousals += 1,
            _ => {}
        }
        if let Some(r) = v.get("stopReason").and_then(|x| x.as_str()) {
            n.last_stop_reason = Some(r.into());
        }
    }
    let mut list: Vec<_> = nights.into_values().collect();
    list.sort_by(|a, b| b.sleep_onset.cmp(&a.sleep_onset));
    list.truncate(60);
    s.nights = list;
    s
}

#[tauri::command]
#[specta::specta]
pub async fn noop_lucid_summary() -> Result<LucidSummary, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let p = lucid_paths().into_iter().find(|p| p.is_file()).ok_or("No Lucid dream log yet.")?;
        let t = std::fs::read_to_string(p).map_err(|_| "The Lucid dream log could not be read.".to_string())?;
        Ok(lucid_from(&t))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── Lucid morning check-in (NOOP LucidDreamJournal): a local jsonl beside the Lucid log ──

/// One morning answer, in NOOP's LucidCheckIn shape (same field names), so the two journals read alike.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LucidCheckIn {
    #[serde(rename = "sessionID")]
    pub session_id: String,
    pub sleep_onset: i64,
    pub cues: i64,
    pub lucid: bool,
    pub woke_from_cue: Option<bool>,
    pub dream_recalled: bool,
    pub answered_at: i64,
}

/// NOOP LucidJournalTally.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LucidTally {
    pub nights: u32,
    pub cued_nights: u32,
    pub lucid_cued: u32,
    pub uncued_nights: u32,
    pub lucid_uncued: u32,
    pub woke_from_cue: u32,
    pub recalled: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LucidJournal {
    /// Newest first.
    pub check_ins: Vec<LucidCheckIn>,
    pub tally: LucidTally,
    /// The night a check-in now would be about: the newest Lucid-log night from the last 36 hours, else this morning.
    pub night_id: String,
    pub night_cues: i64,
    /// True when this morning's night already has an answer.
    pub answered: bool,
}

const LUCID_NIGHT_WINDOW_S: i64 = 36 * 3600;

pub(crate) fn tally(entries: &[LucidCheckIn]) -> LucidTally {
    let cued: Vec<_> = entries.iter().filter(|e| e.cues > 0).collect();
    let uncued: Vec<_> = entries.iter().filter(|e| e.cues == 0).collect();
    LucidTally {
        nights: entries.len() as u32,
        cued_nights: cued.len() as u32,
        lucid_cued: cued.iter().filter(|e| e.lucid).count() as u32,
        uncued_nights: uncued.len() as u32,
        lucid_uncued: uncued.iter().filter(|e| e.lucid).count() as u32,
        woke_from_cue: cued.iter().filter(|e| e.woke_from_cue == Some(true)).count() as u32,
        recalled: entries.iter().filter(|e| e.dream_recalled).count() as u32,
    }
}

fn journal_entries(path: &Path) -> Vec<LucidCheckIn> {
    let t = std::fs::read_to_string(path).unwrap_or_default();
    let mut by: std::collections::BTreeMap<String, LucidCheckIn> = Default::default();
    for e in t.lines().filter_map(|l| serde_json::from_str::<LucidCheckIn>(l).ok()) {
        by.insert(e.session_id.clone(), e); // a later answer for the same night replaces the earlier one
    }
    let mut v: Vec<_> = by.into_values().collect();
    v.sort_by(|a, b| b.answered_at.cmp(&a.answered_at));
    v
}

/// The night a check-in is about: (id, onset, cues).
pub(crate) fn current_night(lucid: Option<&LucidSummary>, now: i64) -> (String, i64, i64) {
    if let Some(n) = lucid.and_then(|s| s.nights.iter().find(|n| n.sleep_onset.is_some_and(|o| now - o <= LUCID_NIGHT_WINDOW_S && o <= now))) {
        return (n.session_id.clone(), n.sleep_onset.unwrap_or(now), n.cues);
    }
    let jst = chrono::FixedOffset::east_opt(9 * 3600).expect("JST");
    let day = chrono::DateTime::from_timestamp(now, 0).unwrap_or_default().with_timezone(&jst).date_naive();
    let midnight = day.and_hms_opt(0, 0, 0).and_then(|t| t.and_local_timezone(jst).single()).map(|t| t.timestamp()).unwrap_or(now);
    (format!("morning-{day}"), midnight, 0)
}

pub(crate) fn lucid_journal_in(journal: &Path, lucid: Option<&LucidSummary>, now: i64) -> LucidJournal {
    let check_ins = journal_entries(journal);
    let (night_id, _, night_cues) = current_night(lucid, now);
    LucidJournal { tally: tally(&check_ins), answered: check_ins.iter().any(|c| c.session_id == night_id), night_id, night_cues, check_ins: check_ins.into_iter().take(60).collect() }
}

/// Record this morning's answer (replacing an earlier answer for the same night). Local file only.
pub(crate) fn checkin_in(journal: &Path, lucid: Option<&LucidSummary>, lucid_dream: bool, woke_from_cue: Option<bool>, dream_recalled: bool, now: i64) -> Result<LucidJournal, String> {
    let (id, onset, cues) = current_night(lucid, now);
    let mut all = journal_entries(journal);
    all.retain(|e| e.session_id != id);
    all.push(LucidCheckIn { session_id: id, sleep_onset: onset, cues, lucid: lucid_dream, woke_from_cue: if cues > 0 { woke_from_cue } else { None }, dream_recalled, answered_at: now });
    all.sort_by_key(|e| e.answered_at);
    if let Some(d) = journal.parent() {
        std::fs::create_dir_all(d).map_err(|_| "The check-in couldn't be saved.".to_string())?;
    }
    let text: String = all.iter().filter_map(|e| serde_json::to_string(e).ok()).map(|l| l + "\n").collect();
    let tmp = journal.with_extension("jsonl.tmp");
    std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, journal)).map_err(|_| "The check-in couldn't be saved.".to_string())?;
    Ok(lucid_journal_in(journal, lucid, now))
}

fn lucid_journal_path() -> PathBuf {
    crate::app_paths::data_dir().join("health").join("lucid_dream_journal.jsonl")
}

fn lucid_now() -> Option<LucidSummary> {
    lucid_paths().into_iter().find(|p| p.is_file()).and_then(|p| std::fs::read_to_string(p).ok()).map(|t| lucid_from(&t))
}

/// Lucid morning check-ins and NOOP's tally.
#[tauri::command]
#[specta::specta]
pub async fn noop_lucid_journal() -> Result<LucidJournal, String> {
    let now = chrono::Utc::now().timestamp();
    tauri::async_runtime::spawn_blocking(move || lucid_journal_in(&lucid_journal_path(), lucid_now().as_ref(), now)).await.map_err(|e| e.to_string())
}

/// Save this morning's Lucid check-in (local file only).
#[tauri::command]
#[specta::specta]
pub async fn noop_lucid_checkin(lucid: bool, woke_from_cue: Option<bool>, dream_recalled: bool) -> Result<LucidJournal, String> {
    let now = chrono::Utc::now().timestamp();
    tauri::async_runtime::spawn_blocking(move || checkin_in(&lucid_journal_path(), lucid_now().as_ref(), lucid, woke_from_cue, dream_recalled, now)).await.map_err(|e| e.to_string())?
}

// ── NOOP settings (UserDefaults) → Amara, secrets excluded ──

const KEEP_PREFIXES: &[&str] = &[
    "lucidDream.", "behavior.", "inactivity.", "notif.", "biofeedback.", "profile.", "units.", "sleep.", "today.", "windDown.",
    "caffeine.", "journal.", "breathe.", "noop.hydration", "noopAutoDetectWorkouts", "noopPowerSaving",
    "clockFormatPreference", "theme.appearance", "chart.style", "selectedWhoopModel", "noopRhythm",
    // Scoring inputs the NOOP helper reads (baseline epochs, engine flags, dismissed spans).
    "noop.hrvBaselineEpoch", "noop.recoveryBaselineEpoch", "noopExperimentalSleepV2", "noopMotionAwareWake",
    "noopBanisterEffort", "noopStressPersonalBaseline", "noopHrvReadiness", "noopPuffinExperiments",
    "noopSpo2CandidateDisplay", "hrv.window", "effort.scale", "intelligence.", "day_cycle_onset_ts",
    "workouts.dismissedDetected",
    // The strap's firmware as NOOP last read it, shown read-only on Settings › Health data (NOOP #19 #20).
    "noop.lastFirmware",
];
const DENY_WORDS: &[&str] = &["ai.", "auth", "token", "secret", "password", "apikey", "api_key", "header", "baseurl"];

pub(crate) fn keep_key(k: &str) -> bool {
    let l = k.to_ascii_lowercase();
    KEEP_PREFIXES.iter().any(|p| k.starts_with(p)) && !DENY_WORDS.iter().any(|w| l.contains(w))
}

pub(crate) fn settings_from_plist(v: &plist::Value) -> serde_json::Map<String, serde_json::Value> {
    let mut out = serde_json::Map::new();
    if let Some(d) = v.as_dictionary() {
        for (k, val) in d {
            if !keep_key(k) || matches!(val, plist::Value::Data(_)) {
                continue;
            }
            // Dates (e.g. profile.dateOfBirth) travel as ISO-8601 text, which the scoring helper reads.
            if let plist::Value::Date(d) = val {
                out.insert(k.clone(), serde_json::Value::String(d.to_xml_format()));
                continue;
            }
            if let Ok(j) = serde_json::to_value(val) {
                out.insert(k.clone(), j);
            }
        }
    }
    out
}

fn settings_path() -> PathBuf {
    crate::app_paths::data_dir().join("health").join("noop-settings.json")
}

/// Copies NOOP's non-secret settings and the Lucid log into Amara's health folder. Reads only.
/// NOOP's preferences plist (the Lucid preview build first). Read only.
pub(crate) fn noop_prefs_plist(home: &Path) -> Option<PathBuf> {
    ["com.noopapp.noop.lucid-preview", "com.noopapp.noop"]
        .iter()
        .map(|d| home.join("Library/Preferences").join(format!("{d}.plist")))
        .find(|p| p.is_file())
}

/// Brings NOOP's Lucid log into Amara's without losing cues Amara recorded itself (it appends to the same
/// file once it owns the strap): a fresh copy when Amara has none, else NOOP's lines Amara doesn't have yet.
pub(crate) fn merge_lucid_log(src: &Path, dest: &Path) -> std::io::Result<()> {
    if !dest.exists() {
        return std::fs::copy(src, dest).map(|_| ());
    }
    let have: std::collections::HashSet<String> = std::fs::read_to_string(dest)?.lines().map(str::to_string).collect();
    let add: Vec<String> = std::fs::read_to_string(src)?.lines().filter(|l| !l.trim().is_empty() && !have.contains(*l)).map(str::to_string).collect();
    if add.is_empty() {
        return Ok(());
    }
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().append(true).open(dest)?;
    let ends_clean = std::fs::read(dest).map(|b| b.last().is_none_or(|c| *c == b'\n')).unwrap_or(true);
    if !ends_clean {
        writeln!(f)?;
    }
    for l in add {
        writeln!(f, "{l}")?;
    }
    Ok(())
}

pub(crate) fn import_settings_core(home: &Path, health: &Path) -> Result<usize, String> {
    let prefs = noop_prefs_plist(home).ok_or("NOOP's settings file was not found.")?;
    let v = plist::Value::from_file(&prefs).map_err(|_| "NOOP's settings could not be read.".to_string())?;
    let map = settings_from_plist(&v);
    std::fs::create_dir_all(health).map_err(|e| e.to_string())?;
    std::fs::write(health.join("noop-settings.json"), serde_json::to_vec_pretty(&map).unwrap_or_default()).map_err(|e| e.to_string())?;
    for d in ["com.noopapp.noop.lucid-preview", "com.noopapp.noop"] {
        let src = home.join("Library/Application Support").join(d).join("lucid_dream_events.jsonl");
        if src.is_file() {
            merge_lucid_log(&src, &health.join("lucid_dream_events.jsonl")).map_err(|e| e.to_string())?;
            break;
        }
    }
    Ok(map.len())
}

#[tauri::command]
#[specta::specta]
pub async fn noop_settings_import() -> Result<usize, String> {
    let home = dirs::home_dir().ok_or("No home folder.")?;
    let health = crate::app_paths::data_dir().join("health");
    tauri::async_runtime::spawn_blocking(move || import_settings_core(&home, &health)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn noop_settings() -> Result<std::collections::BTreeMap<String, serde_json::Value>, String> {
    let t = std::fs::read(settings_path()).map_err(|_| "NOOP's settings haven't been imported yet.".to_string())?;
    serde_json::from_slice(&t).map_err(|_| "The imported settings file is damaged.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lucid_checkin_follows_noops_journal() {
        let dir = std::env::temp_dir().join(format!("amara-lucid-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let j = dir.join("lucid_dream_journal.jsonl");
        let now = 1_796_256_000; // 2026-12-03 09:00 JST
        // No Lucid log: the check-in is about this morning, uncued.
        let empty = lucid_journal_in(&j, None, now);
        assert_eq!((empty.night_id.as_str(), empty.night_cues, empty.answered), ("morning-2026-12-03", 0, false));
        let a = checkin_in(&j, None, false, Some(true), true, now).unwrap();
        assert!(a.answered);
        assert_eq!(a.check_ins[0].woke_from_cue, None); // "a cue woke me" only applies to cued nights
        // A cued night in the Lucid log within 36 h is the night answered for; a second answer replaces the first.
        let log = LucidSummary { nights: vec![LucidNight { session_id: "S1".into(), sleep_onset: Some(now - 8 * 3600), cues: 2, ..Default::default() }], ..Default::default() };
        checkin_in(&j, Some(&log), false, Some(false), false, now + 60).unwrap();
        let b = checkin_in(&j, Some(&log), true, Some(true), true, now + 120).unwrap();
        assert_eq!(b.check_ins.len(), 2);
        assert_eq!(b.tally, LucidTally { nights: 2, cued_nights: 1, lucid_cued: 1, uncued_nights: 1, lucid_uncued: 0, woke_from_cue: 1, recalled: 2 });
        let line = std::fs::read_to_string(&j).unwrap();
        assert!(line.contains("\"sessionID\":\"S1\"") && line.contains("\"dreamRecalled\":true"), "{line}");
        // An old log night (over 36 h) is not "last night".
        assert_eq!(current_night(Some(&log), now + 40 * 3600).0, "morning-2026-12-05"); // Dec 5, 01:00 JST
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn secrets_never_cross_and_settings_do() {
        assert!(keep_key("lucidDream.enabled"));
        assert!(keep_key("profile.heightCm"));
        assert!(!keep_key("ai.customAuthHeader"));
        assert!(!keep_key("ai.provider"));
        assert!(!keep_key("noop.acceptedTermsAt"));
        assert!(keep_key("noop.hrvBaselineEpoch"));
        assert!(keep_key("intelligence.effortRescore.v313.done"));
        assert!(keep_key("selectedWhoopModel") && keep_key("noop.lastFirmware"));
        assert!(!keep_key("noop.lastSeenVersion") && !keep_key("alarm.lastArmDeviceId"));
        let mut d = plist::Dictionary::new();
        d.insert("lucidDream.enabled".into(), plist::Value::Boolean(true));
        d.insert("ai.customAuthHeader".into(), plist::Value::String("x".into()));
        d.insert("profile.waistCm".into(), plist::Value::Real(80.0));
        d.insert("today.blob".into(), plist::Value::Data(vec![1]));
        d.insert("profile.dateOfBirth".into(), plist::Value::Date(std::time::SystemTime::UNIX_EPOCH.into()));
        let m = settings_from_plist(&plist::Value::Dictionary(d));
        assert_eq!(m.len(), 3);
        assert_eq!(m["profile.dateOfBirth"], serde_json::json!("1970-01-01T00:00:00Z"));
        assert!(!m.contains_key("ai.customAuthHeader"));
    }

    #[test]
    fn lucid_log_summarises_nights() {
        let t = r#"{"event":"cue_sent","sleepSessionID":"1","sleepOnset":10,"timestamp":11}
{"event":"rem_episode_ended","sleepSessionID":"1","timestamp":12}
{"event":"probable_arousal","sleepSessionID":"2","sleepOnset":20,"stopReason":"strap not worn"}
{"event":"manual_test_sent","timestamp":3}
not json"#;
        let s = lucid_from(t);
        assert_eq!((s.events, s.cues_sent, s.tests_sent), (4, 1, 1));
        assert_eq!(s.nights[0].session_id, "2");
        assert_eq!(s.nights[1].cues, 1);
    }

    #[test]
    fn journal_battery_and_summary_read_a_store() {
        let d = std::env::temp_dir().join(format!("amara-extra-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("s.sqlite");
        let c = super::super::store::open_rw(&p).unwrap();
        c.execute_batch(r#"CREATE TABLE "journal" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "question" TEXT NOT NULL, "answeredYes" INTEGER NOT NULL, "notes" TEXT, "numericValue" DOUBLE, PRIMARY KEY ("deviceId", "day", "question"));"#).unwrap();
        c.execute("INSERT INTO journal VALUES ('my-whoop', date('now'), 'Caffeine', 1, NULL, 2.0)", []).unwrap();
        c.execute("INSERT INTO battery (deviceId, ts, soc) VALUES ('my-whoop', strftime('%s','now'), 55.0)", []).unwrap();
        drop(c);
        assert_eq!(journal_in(&p, 30).unwrap()[0].question, "Caffeine");
        assert_eq!(battery_in(&p, 1).unwrap()[0].soc, Some(55.0));
        let s = summary_in(&p, "amara").unwrap();
        assert!(s.tables.iter().any(|t| t.name == "journal" && t.rows == 1));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn sleep_windows_keep_one_main_sleep_per_wake_day() {
        let d = std::env::temp_dir().join(format!("amara-windows-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("s.sqlite");
        let c = super::super::store::open_rw(&p).unwrap();
        c.execute_batch(include_str!("testdata/noop-schema-min.sql")).unwrap();
        // 2026-10-27 23:30 JST → 2026-10-28 07:00 JST, a nap that day, the same night from a second source
        // (shorter), and the next night with a user-adjusted start.
        let n1 = 1_793_111_400_i64; // 2026-10-27 23:30 JST
        let ins = |dev: &str, s: i64, e: i64, adj: Option<i64>| {
            c.execute("INSERT INTO sleepSession (deviceId, startTs, endTs, userEdited, startTsAdjusted) VALUES (?1, ?2, ?3, 0, ?4)", params![dev, s, e, adj]).unwrap();
        };
        ins("my-whoop", n1, n1 + 27_000, None);
        ins("my-whoop-noop", n1 + 600, n1 + 26_000, None);
        ins("my-whoop", n1 + 50_000, n1 + 53_600, None); // 1 h nap
        ins("my-whoop", n1 + 86_400, n1 + 86_400 + 25_000, Some(n1 + 86_400 - 1_800));
        drop(c);
        let w = sleep_windows_in(&p, 14, n1 + 3 * 86_400).unwrap();
        assert_eq!(w.len(), 2);
        assert_eq!(w[0], SleepWindow { day: "2026-10-28".into(), start_ts: n1, end_ts: n1 + 27_000 });
        assert_eq!(w[1].day, "2026-10-29");
        assert_eq!(w[1].start_ts, n1 + 86_400 - 1_800);
        assert_eq!(sleep_windows_in(&p, 1, n1 + 3 * 86_400).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn lucid_log_import_keeps_amaras_own_cues() {
        let d = std::env::temp_dir().join(format!("amara-lucid-merge-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let (src, dest) = (d.join("noop.jsonl"), d.join("amara.jsonl"));
        std::fs::write(&src, "{\"event\":\"cue_sent\",\"n\":1}\n").unwrap();
        merge_lucid_log(&src, &dest).unwrap();
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "{\"event\":\"cue_sent\",\"n\":1}\n");
        std::fs::write(&dest, "{\"event\":\"cue_sent\",\"n\":1}\n{\"event\":\"cue_sent\",\"amara\":true}").unwrap();
        std::fs::write(&src, "{\"event\":\"cue_sent\",\"n\":1}\n{\"event\":\"cue_sent\",\"n\":2}\n").unwrap();
        merge_lucid_log(&src, &dest).unwrap();
        let t = std::fs::read_to_string(&dest).unwrap();
        assert_eq!(t.lines().collect::<Vec<_>>(), vec!["{\"event\":\"cue_sent\",\"n\":1}", "{\"event\":\"cue_sent\",\"amara\":true}", "{\"event\":\"cue_sent\",\"n\":2}"]);
        let _ = std::fs::remove_dir_all(&d);
    }
}
