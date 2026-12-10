//! design-1202: Amara's health notices as macOS notifications (tauri-plugin-notification). Sent only while
//! Amara runs, by the renderer's notifier after it applies the per-notice switches and the "only when the
//! strap is worn" rule. Nothing is scheduled with the system and no LaunchAgent is installed. Each kind goes
//! out at most once per Asia/Tokyo day (a small record in the health folder), and only kinds Amara knows.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;
use tauri_plugin_notification::NotificationExt;

/// The notice ids Amara shows in Data & app › Notifications.
pub const KINDS: [&str; 8] = ["illness", "stress", "debt", "water", "battery", "batteryFull", "windDown", "strainTarget"];
const SENT_FILE: &str = "notified.json";
static LOCK: Mutex<()> = Mutex::new(());

fn clip(s: &str, max: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max {
        t.to_string()
    } else {
        format!("{}…", t.chars().take(max - 1).collect::<String>())
    }
}

/// Reads the per-day record, decides, and records the send when `send` succeeds. Returns whether it sent.
pub(crate) fn once_a_day(health: &Path, id: &str, now: i64, send: impl FnOnce() -> Result<(), String>) -> Result<bool, String> {
    if !KINDS.contains(&id) {
        return Err("Unknown notification.".into());
    }
    let _g = LOCK.lock().map_err(|_| "Notifications are busy.".to_string())?;
    let path = health.join(SENT_FILE);
    let mut sent: BTreeMap<String, String> = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let day = super::charge::jst_day(now);
    if sent.get(id) == Some(&day) {
        return Ok(false);
    }
    send()?;
    sent.insert(id.to_string(), day);
    std::fs::write(&path, serde_json::to_vec_pretty(&sent).unwrap_or_default()).map_err(|_| "The notification record could not be saved.".to_string())?;
    Ok(true)
}

/// Show one health notice as a Mac notification (at most once per kind per day). True when it was sent.
#[tauri::command]
#[specta::specta]
pub async fn health_notify(app: tauri::AppHandle, id: String, title: String, body: String) -> Result<bool, String> {
    let health = super::score::health_dir();
    super::super::noop_freeze::ensure_private_dir(&health)?;
    let (title, body) = (clip(&title, 80), clip(&body, 240));
    let sent = once_a_day(&health, &id, chrono::Utc::now().timestamp(), || {
        app.notification().builder().title(&title).body(&body).show().map_err(|_| "The Mac notification could not be shown.".to_string())
    })?;
    if sent {
        super::super::unified_log::log_line("health_notify", super::super::unified_log::Level::Info, &format!("sent kind={id}"));
        // Wrist alert (NOOP's master switch): one buzz on the strap too, when Amara owns and is linked to it.
        let buzzed = super::automations::wrist_alert();
        // Decision 0089: the notice (and what the buzz was for) goes to his Telegram chat with Amara too.
        super::super::amara_alerts::notice(&id, &title, &body, buzzed);
    }
    Ok(sent)
}

/// How recently the strap must have recorded heart rate to count as worn. NOOP owns the strap and banks its
/// data in batches (often 30–60 minutes apart), so "worn" here means "on the wrist within the last 90 minutes".
pub const WORN_WINDOW_SECS: i64 = 90 * 60;

#[derive(Debug, Clone, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StrapWorn {
    /// None when there is no store to read.
    pub worn: Option<bool>,
    /// Unix seconds of the newest heart-rate sample.
    pub last_hr_ts: Option<i64>,
}

pub(crate) fn strap_worn_in(conn: &rusqlite::Connection, device: &str, now: i64) -> StrapWorn {
    let last: Option<i64> = conn
        .query_row("SELECT MAX(ts) FROM hrSample WHERE deviceId = ?1 AND ts <= ?2 AND bpm > 0", rusqlite::params![device, now + 60], |r| r.get(0))
        .ok()
        .flatten();
    StrapWorn { worn: Some(last.is_some_and(|t| now - t <= WORN_WINDOW_SECS)), last_hr_ts: last }
}

/// For the "only when the strap is worn" rule. Reads only.
#[tauri::command]
#[specta::specta]
pub async fn noop_strap_worn() -> StrapWorn {
    tauri::async_runtime::spawn_blocking(|| {
        let now = chrono::Utc::now().timestamp();
        super::super::noop::current_store()
            .and_then(|(device, path)| super::super::noop::open_store(&path).ok().map(|c| strap_worn_in(&c, &device, now)))
            .unwrap_or(StrapWorn { worn: None, last_hr_ts: None })
    })
    .await
    .unwrap_or(StrapWorn { worn: None, last_hr_ts: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worn_means_heart_rate_in_the_last_90_minutes() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE hrSample (deviceId TEXT NOT NULL, ts INTEGER NOT NULL, bpm INTEGER NOT NULL, PRIMARY KEY (deviceId, ts));").unwrap();
        assert_eq!(strap_worn_in(&c, "d", 10_000), StrapWorn { worn: Some(false), last_hr_ts: None });
        c.execute("INSERT INTO hrSample VALUES ('d', 5000, 60), ('d', 9000, 0), ('x', 9990, 70)", []).unwrap();
        assert_eq!(strap_worn_in(&c, "d", 5000 + WORN_WINDOW_SECS), StrapWorn { worn: Some(true), last_hr_ts: Some(5000) });
        assert_eq!(strap_worn_in(&c, "d", 5001 + WORN_WINDOW_SECS).worn, Some(false));
    }

    #[test]
    fn once_per_kind_per_tokyo_day_and_only_known_kinds() {
        let d = std::env::temp_dir().join(format!("amara-notify-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let t = 1796169600; // 2026-12-02 09:00 JST
        let n = std::cell::Cell::new(0);
        let send = || { n.set(n.get() + 1); Ok(()) };
        assert!(once_a_day(&d, "windDown", t, send).unwrap());
        assert!(!once_a_day(&d, "windDown", t + 3600, || { n.set(n.get() + 1); Ok(()) }).unwrap());
        assert!(once_a_day(&d, "batteryFull", t + 3600, || { n.set(n.get() + 1); Ok(()) }).unwrap());
        assert!(once_a_day(&d, "windDown", t + 86_400, || { n.set(n.get() + 1); Ok(()) }).unwrap());
        assert_eq!(n.get(), 3);
        assert!(once_a_day(&d, "anything", t, || Ok(())).is_err());
        // A failed show is not recorded, so it is tried again next time.
        assert!(once_a_day(&d, "water", t, || Err("no".into())).is_err());
        assert!(once_a_day(&d, "water", t, || Ok(())).unwrap());
        assert_eq!(clip("  hello  ", 80), "hello");
        assert_eq!(clip(&"x".repeat(300), 240).chars().count(), 240);
        let _ = std::fs::remove_dir_all(&d);
    }
}
