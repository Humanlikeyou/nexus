//! Amara's alerts on Telegram (decision 0089, Taisun 2026-12-10: "anytime I get a notification for anything from the
//! application ... Amara messages me on telegram about the notification" and "if I get a buzz that's not from
//! something I'm doing ... I want Amara to send me a message on telegram telling me what the buzz was for";
//! then "Yes no quiet hours").
//!
//! - Every buzz Amara starts on her own (smart wake, the inactivity nudge, a Lucid cue, a health notice's wrist
//!   alert) is written to Activity with its reason and sent to Telegram as one line. Buzzes he starts (Buzz strap,
//!   Done, a double-tap, breathing and session cues) are not reported.
//! - Every Mac notification the app shows (the health notices) also goes to Telegram.
//!
//! Sent through Amara's own Telegram bot to his own chat with her: `TELEGRAM_BOT_TOKEN` and
//! `TELEGRAM_HOME_CHANNEL` read from `~/.hermes/.env` on each send (read-only, never logged, never stored here).
//! The only host is `api.telegram.org`, already used by the app. This path is his explicit exception to
//! NEXUS_OUTBOUND_DISABLED (0089); local-only (navy) mode still blocks it, and his switch in Settings ›
//! Notifications turns it off. Nothing here logs a token, a chat id or message text.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SETTINGS_FILE: &str = "amara_alerts.json";
const HOST: &str = "api.telegram.org";
const MAX_TEXT: usize = 600;
/// The same line twice inside this window is sent once (a notice and its buzz, a retried event).
const DEDUPE_S: i64 = 10 * 60;
/// Network failures retry after these waits (a phone hotspot drops for minutes at a time).
const RETRY_WAITS_S: [u64; 4] = [30, 120, 300, 900];

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AlertSettings {
    /// Send Amara's notices and buzz reasons to Telegram.
    pub telegram: bool,
}

impl Default for AlertSettings {
    fn default() -> Self {
        Self { telegram: false }
    }
}

fn settings_path(data: &Path) -> PathBuf {
    data.join(SETTINGS_FILE)
}

pub(crate) fn load_settings_in(data: &Path) -> AlertSettings {
    std::fs::read(settings_path(data))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_settings_in(data: &Path, s: AlertSettings) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(&s)
        .map_err(|_| "Couldn't save the alert settings.".to_string())?;
    crate::app_paths::write_private(&settings_path(data), json)
        .map_err(|_| "Couldn't save the alert settings.".to_string())
}

/// What a buzz was for. `reason` is the sentence Taisun reads.
#[derive(Debug, Clone, PartialEq)]
pub struct Buzz {
    pub kind: &'static str,
    pub title: &'static str,
    pub reason: String,
}

fn hm(ts: i64) -> String {
    use chrono::TimeZone;
    chrono::Local
        .timestamp_opt(ts, 0)
        .single()
        .map(|t| t.format("%H:%M").to_string())
        .unwrap_or_default()
}

pub fn smart_wake(at: i64) -> Buzz {
    Buzz { kind: "smart_wake", title: "Smart wake", reason: format!("That buzz was your smart wake. Your heart rate showed light sleep inside your wake window, so I woke you at {}.", hm(at)) }
}

pub fn inactivity(minutes: Option<i64>) -> Buzz {
    let still = match minutes {
        Some(m) if m > 0 => format!("you've been still for {m} minutes"),
        _ => "you've been still for a while".to_string(),
    };
    Buzz {
        kind: "inactivity",
        title: "Move nudge",
        reason: format!("That buzz: {still}. Stand up and move for a minute or two."),
    }
}

pub fn lucid_cue(title: &str) -> Buzz {
    Buzz { kind: "lucid", title: "Lucid cue", reason: format!("That buzz was a Lucid Mode cue ({}). You're likely in REM sleep: it's a gentle signal to notice you're dreaming.", title.trim_end_matches('.')) }
}

/// A health notice's Telegram line; `buzzed` when the wrist alert went with it.
pub fn notice_text(title: &str, body: &str, buzzed: bool) -> String {
    let mut t = format!("{}\n{}", title.trim(), body.trim());
    if buzzed {
        t.push_str("\n(That's what the buzz on your strap was for.)");
    }
    t
}

fn clip(s: &str) -> String {
    if s.chars().count() <= MAX_TEXT {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(MAX_TEXT - 1).collect::<String>())
    }
}

/// Telegram bot tokens are `<digits>:<35ish url-safe chars>`; anything else is not used.
pub fn plausible_token(t: &str) -> bool {
    let Some((id, rest)) = t.split_once(':') else {
        return false;
    };
    !id.is_empty()
        && id.len() <= 20
        && id.chars().all(|c| c.is_ascii_digit())
        && (20..=80).contains(&rest.len())
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// The home channel may list several targets; the first plain chat id is his DM with Amara.
pub fn first_chat(v: &str) -> Option<String> {
    v.split(',')
        .map(str::trim)
        .find(|c| {
            !c.is_empty()
                && c.len() <= 32
                && c.trim_start_matches('-')
                    .chars()
                    .all(|ch| ch.is_ascii_digit())
        })
        .map(str::to_string)
}

/// Token and chat from Hermes's env text.
pub fn target_from_env(env: &str) -> Option<(String, String)> {
    let token = super::terrence_runtime_bridge::env_value(env, "TELEGRAM_BOT_TOKEN")?;
    let chat = first_chat(&super::terrence_runtime_bridge::env_value(
        env,
        "TELEGRAM_HOME_CHANNEL",
    )?)?;
    plausible_token(&token).then_some((token, chat))
}

/// Recent lines (hash, unix s) for the dedupe window.
static RECENT: Mutex<Vec<(u64, i64)>> = Mutex::new(Vec::new());

fn hash(s: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

/// True the first time `text` is seen inside the window (and records it).
pub(crate) fn first_in_window(recent: &mut Vec<(u64, i64)>, text: &str, now: i64) -> bool {
    recent.retain(|(_, t)| now - *t < DEDUPE_S);
    let h = hash(text);
    if recent.iter().any(|(x, _)| *x == h) {
        return false;
    }
    recent.push((h, now));
    true
}

/// Whether a line may go out now: his switch on, and not in local-only mode.
pub fn may_send(settings: AlertSettings, local_only: bool) -> bool {
    settings.telegram && !local_only
}

fn log(level: super::unified_log::Level, msg: &str) {
    super::unified_log::log_line("amara_alerts", level, msg);
}

enum SendError {
    /// May succeed later (network).
    Retry,
    /// Won't succeed by retrying (not configured, refused).
    Stop(&'static str),
}

async fn post(text: &str) -> Result<(), SendError> {
    let env_path = dirs::home_dir()
        .unwrap_or_default()
        .join(".hermes")
        .join(".env");
    let env = tokio::fs::read_to_string(&env_path)
        .await
        .map_err(|_| SendError::Stop("Hermes settings unreadable"))?;
    let (token, chat) = target_from_env(&env).ok_or(SendError::Stop(
        "Amara's Telegram bot isn't set up in Hermes",
    ))?;
    let client = super::shared::http::builder(super::shared::http::HttpSpec {
        timeout: Some(std::time::Duration::from_secs(20)),
        connect_timeout: Some(std::time::Duration::from_secs(8)),
        ..Default::default()
    })
    .build()
    .map_err(|_| SendError::Retry)?;
    let url = format!("https://{HOST}/bot{token}/sendMessage");
    let resp = client
        .post(&url)
        .json(&serde_json::json!({ "chat_id": chat, "text": text }))
        .send()
        .await
        .map_err(|_| SendError::Retry)?;
    let status = resp.status();
    if status.is_success() {
        Ok(())
    } else if status.as_u16() == 429 || status.is_server_error() {
        Err(SendError::Retry)
    } else {
        Err(SendError::Stop("Telegram refused the message"))
    }
}

/// Send one line to his Telegram chat with Amara, in the background, retrying network failures.
pub(crate) fn send(kind: &'static str, text: String) {
    let data = crate::app_paths::data_dir();
    if !may_send(load_settings_in(&data), super::telegram::local_only_on()) {
        return;
    }
    let text = clip(&text);
    let now = chrono::Utc::now().timestamp();
    let fresh = RECENT
        .lock()
        .map(|mut r| first_in_window(&mut r, &text, now))
        .unwrap_or(true);
    if !fresh {
        return;
    }
    tauri::async_runtime::spawn(async move {
        for (attempt, wait) in std::iter::once(0).chain(RETRY_WAITS_S).enumerate() {
            if wait > 0 {
                tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
                if !may_send(
                    load_settings_in(&crate::app_paths::data_dir()),
                    super::telegram::local_only_on(),
                ) {
                    return;
                }
            }
            match post(&text).await {
                Ok(()) => {
                    log(
                        super::unified_log::Level::Info,
                        &format!("telegram sent kind={kind} attempt={}", attempt + 1),
                    );
                    return;
                }
                Err(SendError::Stop(why)) => {
                    log(
                        super::unified_log::Level::Warn,
                        &format!("telegram not sent kind={kind}: {why}"),
                    );
                    return;
                }
                Err(SendError::Retry) => log(
                    super::unified_log::Level::Warn,
                    &format!("telegram retry kind={kind} after attempt {}", attempt + 1),
                ),
            }
        }
        log(
            super::unified_log::Level::Warn,
            &format!("telegram gave up kind={kind}"),
        );
    });
}

/// A buzz Amara started: Activity gets its reason, and Telegram gets the line.
pub(crate) fn buzz(b: Buzz) {
    let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let _ = super::continuity::store_activity_entry(super::continuity::ActivityEntry {
        id: format!("buzz-{now_ms}-{}", b.kind),
        entry_type: "strap_buzz".into(),
        name: format!("Strap buzz · {}", b.title),
        status: "complete".into(),
        started_at: now_ms,
        completed_at: now_ms,
        duration_ms: 0,
        detail: Some(b.reason.clone()),
        outcome: Some("success".into()),
    });
    log(
        super::unified_log::Level::Info,
        &format!("buzz kind={}", b.kind),
    );
    send(b.kind, b.reason);
}

/// A Mac notification the app just showed: Telegram gets it too.
pub(crate) fn notice(id: &str, title: &str, body: &str, buzzed: bool) {
    let kind: &'static str = match id {
        "illness" => "notice_illness",
        "stress" => "notice_stress",
        "debt" => "notice_debt",
        "water" => "notice_water",
        "battery" => "notice_battery",
        "batteryFull" => "notice_battery_full",
        "windDown" => "notice_wind_down",
        "strainTarget" => "notice_strain_target",
        _ => "notice",
    };
    if buzzed {
        let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        let _ = super::continuity::store_activity_entry(super::continuity::ActivityEntry {
            id: format!("buzz-{now_ms}-{kind}"),
            entry_type: "strap_buzz".into(),
            name: format!("Strap buzz · {}", title.trim()),
            status: "complete".into(),
            started_at: now_ms,
            completed_at: now_ms,
            duration_ms: 0,
            detail: Some(body.trim().to_string()),
            outcome: Some("success".into()),
        });
    }
    send(kind, notice_text(title, body, buzzed));
}

#[tauri::command]
#[specta::specta]
pub async fn amara_alerts_get() -> AlertSettings {
    load_settings_in(&crate::app_paths::data_dir())
}

#[tauri::command]
#[specta::specta]
pub async fn amara_alerts_set(settings: AlertSettings) -> Result<AlertSettings, String> {
    let data = crate::app_paths::data_dir();
    save_settings_in(&data, settings)?;
    log(
        super::unified_log::Level::Info,
        &format!(
            "telegram alerts {}",
            if settings.telegram { "on" } else { "off" }
        ),
    );
    Ok(settings)
}

/// One test line to his chat, now (Settings › Notifications › Send a test).
#[tauri::command]
#[specta::specta]
pub async fn amara_alerts_test() -> Result<(), String> {
    if !may_send(
        load_settings_in(&crate::app_paths::data_dir()),
        super::telegram::local_only_on(),
    ) {
        return Err("Turn on Telegram alerts first (and leave local-only mode).".into());
    }
    match post("Test from Amara OS: your notices and strap buzzes will show up here.").await {
        Ok(()) => Ok(()),
        Err(SendError::Retry) => {
            Err("Telegram couldn't be reached. Check the Mac's connection and try again.".into())
        }
        Err(SendError::Stop(why)) => Err(format!("{why}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOK: &str = "123456789:FAKE_TELEGRAM_NOT_REAL_xxxxxxxxxxxxxx";

    #[test]
    fn target_comes_from_hermes_env_and_rejects_junk() {
        let env = format!(
            "OTHER=1\nTELEGRAM_BOT_TOKEN=\"{TOK}\"\nexport TELEGRAM_HOME_CHANNEL=5458044186\n"
        );
        assert_eq!(
            target_from_env(&env),
            Some((TOK.to_string(), "5458044186".to_string()))
        );
        assert_eq!(
            first_chat(" @group , -100123, 42"),
            Some("-100123".to_string())
        );
        assert_eq!(
            target_from_env("TELEGRAM_BOT_TOKEN=not-a-token\nTELEGRAM_HOME_CHANNEL=1"),
            None
        );
        assert_eq!(target_from_env(&format!("TELEGRAM_BOT_TOKEN={TOK}")), None);
        assert!(!plausible_token("123:short"));
    }

    #[test]
    fn off_by_default_on_only_by_his_switch_and_never_in_local_only() {
        let d = std::env::temp_dir().join(format!("amara-alerts-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&d);
        let _ = std::fs::remove_file(d.join(SETTINGS_FILE));
        assert!(!may_send(load_settings_in(&d), false));
        save_settings_in(&d, AlertSettings { telegram: true }).unwrap();
        assert!(may_send(load_settings_in(&d), false));
        assert!(!may_send(load_settings_in(&d), true));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_same_line_goes_once_in_ten_minutes() {
        let mut r = Vec::new();
        assert!(first_in_window(&mut r, "a", 1000));
        assert!(!first_in_window(&mut r, "a", 1000 + 599));
        assert!(first_in_window(&mut r, "b", 1000 + 599));
        assert!(first_in_window(&mut r, "a", 1000 + 600));
    }

    #[test]
    fn every_buzz_says_what_it_was_for() {
        assert!(inactivity(Some(52)).reason.contains("still for 52 minutes"));
        assert!(inactivity(None).reason.contains("still for a while"));
        assert!(smart_wake(1_796_900_000)
            .reason
            .starts_with("That buzz was your smart wake."));
        assert!(lucid_cue("Lucid cue 2 of 3 sent to your band")
            .reason
            .contains("Lucid cue 2 of 3"));
        assert_eq!(
            notice_text(" Time to wind down ", "Start from 23:00.", true),
            "Time to wind down\nStart from 23:00.\n(That's what the buzz on your strap was for.)"
        );
        assert_eq!(notice_text("Title", "Body", false), "Title\nBody");
    }

    #[test]
    fn long_lines_are_clipped_on_a_char_boundary() {
        let s = "é".repeat(MAX_TEXT + 10);
        let c = clip(&s);
        assert_eq!(c.chars().count(), MAX_TEXT);
        assert!(c.ends_with('…'));
    }
}
