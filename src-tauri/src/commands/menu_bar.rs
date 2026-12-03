//! Live heart rate on Amara's one menu-bar icon (NOOP #60). While Amara runs, every 10 s, the icon's title
//! shows the current bpm from `live_heart_rate` (the same reader and 2-minute rule as Home) and goes blank
//! when the reading is stale. Read-only; nothing runs while the app is closed; no LaunchAgent, no login item.
//! The tray menu's "Open Fitness" / "Open Today" emit `OPEN_ROUTE_EVENT` with one of `ROUTE_KEYS`.

use super::noop::LiveHeartRate;
use std::time::Duration;
use tauri::{Emitter, Manager};

pub const TRAY_ID: &str = "amara";
pub const OPEN_ROUTE_EVENT: &str = "amara://open-route";
/// The only routes the tray may open; the console maps each to its page.
pub const ROUTE_KEYS: [&str; 2] = ["fitness", "today"];
const REFRESH: Duration = Duration::from_secs(10);
/// Home's rule: a reading older than this isn't live (matches `noop::LIVE_HR_MAX_AGE_SECS`).
const MAX_AGE_S: i64 = 120;

/// The menu-bar text for a reading at `now`: "♥ 62", or `None` (no text) when there's no current reading.
pub(crate) fn title_for(hr: Option<&LiveHeartRate>, now: i64) -> Option<String> {
    let hr = hr?;
    let age = now - hr.at;
    ((-60..=MAX_AGE_S).contains(&age) && (30..=240).contains(&hr.bpm)).then(|| format!("♥ {}", hr.bpm))
}

pub(crate) fn tooltip_for(title: Option<&str>) -> String {
    match title {
        Some(t) => format!("Amara OS · live heart rate {} bpm", t.trim_start_matches("♥ ")),
        None => "Amara OS".into(),
    }
}

/// Shows the main window and asks the console to open a route (only one of `ROUTE_KEYS`).
pub fn open_route(app: &tauri::AppHandle, key: &str) {
    if !ROUTE_KEYS.contains(&key) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(OPEN_ROUTE_EVENT, key);
}

/// Starts the 10 s refresh once, from app setup. Updates the title only when it changes.
pub fn start(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last: Option<Option<String>> = None;
        loop {
            let hr = super::noop::live_heart_rate().await;
            let title = title_for(hr.as_ref(), chrono::Utc::now().timestamp());
            if last.as_ref() != Some(&title) {
                if let Some(tray) = app.tray_by_id(TRAY_ID) {
                    let _ = tray.set_title(title.as_deref());
                    let _ = tray.set_tooltip(Some(tooltip_for(title.as_deref())));
                }
                last = Some(title);
            }
            tokio::time::sleep(REFRESH).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hr(bpm: u16, at: i64) -> LiveHeartRate {
        LiveHeartRate { bpm, at, trace: vec![] }
    }

    #[test]
    fn shows_bpm_only_while_the_reading_is_live() {
        let now = 1_800_000_000;
        assert_eq!(title_for(Some(&hr(62, now - 5)), now).as_deref(), Some("♥ 62"));
        assert_eq!(title_for(Some(&hr(62, now - 120)), now).as_deref(), Some("♥ 62"));
        assert_eq!(title_for(Some(&hr(62, now - 121)), now), None, "older than 2 minutes: blank, like Home");
        assert_eq!(title_for(Some(&hr(62, now + 600)), now), None, "a future stamp isn't live");
        assert_eq!(title_for(Some(&hr(12, now)), now), None);
        assert_eq!(title_for(None, now), None);
    }

    #[test]
    fn tooltip_names_the_reading_or_just_the_app() {
        assert_eq!(tooltip_for(Some("♥ 62")), "Amara OS · live heart rate 62 bpm");
        assert_eq!(tooltip_for(None), "Amara OS");
    }

    #[test]
    fn only_two_routes_can_be_opened() {
        assert_eq!(ROUTE_KEYS, ["fitness", "today"]);
    }
}
