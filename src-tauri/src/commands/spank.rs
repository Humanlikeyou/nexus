//! Slap sound (Taisun 2026-12-11): "every time I slap my laptop it makes a moaning sound. Integrate that into
//! Amara OS so it works anytime I open the application, with an on and off switch in the settings."
//!
//! The sound is taigrr/spank (MIT, `/usr/local/bin/spank --sexy`). It reads the Apple Silicon accelerometer
//! through IOKit HID, which needs root, and this app never runs as root. So:
//! - this module only writes the user's choice to `<data_dir>/spank.json` (`{"enabled": bool}`, 0600, atomic);
//! - a root LaunchDaemon (`scripts/spank-guard/`, installed once by Taisun with sudo) runs spank only while
//!   that flag is on AND the Amara OS app is running, and stops it within ~2 s otherwise (quit, crash, off);
//! - the status reports whether that helper is installed and whether spank is running, so Settings can say
//!   "needs one-time setup" instead of a switch that silently does nothing.
//!
//! Nothing here starts a process or needs privileges. Off by default: a missing or malformed file is off.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub(crate) const FILE_NAME: &str = "spank.json";
pub(crate) const DAEMON_PLIST: &str = "/Library/LaunchDaemons/com.taisun.amara-spank.plist";
pub(crate) const SPANK_BIN: &str = "/usr/local/bin/spank";

#[derive(Serialize, Deserialize)]
struct Saved {
    enabled: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq, specta::Type)]
pub struct SpankStatus {
    /// The switch: the user's saved choice.
    pub enabled: bool,
    /// The root helper is installed (its LaunchDaemon plist exists).
    pub helper_installed: bool,
    /// spank itself is installed at /usr/local/bin/spank.
    pub spank_installed: bool,
    /// A spank process is running right now.
    pub running: bool,
}

fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

pub(crate) fn enabled_in(dir: &Path) -> bool {
    std::fs::read(path(dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Saved>(&b).ok())
        .map(|s| s.enabled)
        .unwrap_or(false)
}

fn store_in(dir: &Path, enabled: bool) -> Result<(), String> {
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    let body = serde_json::to_vec(&Saved { enabled }).map_err(|e| e.to_string())?;
    crate::app_paths::write_private(&tmp, body).map_err(|e| format!("Could not save: {e}"))?;
    std::fs::rename(&tmp, path(dir)).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not save: {e}")
    })
}

fn spank_running() -> bool {
    std::process::Command::new("/usr/bin/pgrep")
        .args(["-x", "spank"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

pub(crate) fn status_in(dir: &Path, helper: &Path, bin: &Path, running: bool) -> SpankStatus {
    SpankStatus {
        enabled: enabled_in(dir),
        helper_installed: helper.is_file(),
        spank_installed: bin.is_file(),
        running,
    }
}

fn status_now(dir: &Path) -> SpankStatus {
    status_in(
        dir,
        Path::new(DAEMON_PLIST),
        Path::new(SPANK_BIN),
        spank_running(),
    )
}

/// Read-only.
#[tauri::command]
#[specta::specta]
pub async fn spank_status() -> Result<SpankStatus, String> {
    let dir = crate::app_paths::data_dir();
    tokio::task::spawn_blocking(move || status_now(&dir))
        .await
        .map_err(|e| e.to_string())
}

/// The Settings switch. Saves the choice; the root helper acts on it within ~2 s.
#[tauri::command]
#[specta::specta]
pub async fn spank_set_enabled(enabled: bool) -> Result<SpankStatus, String> {
    let dir = crate::app_paths::data_dir();
    tokio::task::spawn_blocking(move || {
        store_in(&dir, enabled)?;
        Ok(status_now(&dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "nexus-spank-{tag}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn off_by_default_and_when_malformed() {
        let d = tmp("default");
        assert!(!enabled_in(&d));
        std::fs::write(path(&d), b"{not json").unwrap();
        assert!(!enabled_in(&d));
        std::fs::write(path(&d), br#"{"enabled": "yes"}"#).unwrap();
        assert!(!enabled_in(&d), "only a real boolean turns it on");
    }

    #[test]
    fn switch_round_trips_and_writes_what_the_helper_reads() {
        let d = tmp("roundtrip");
        store_in(&d, true).unwrap();
        assert!(enabled_in(&d));
        // The root helper greps for `"enabled":true`; keep the bytes in that shape.
        assert_eq!(
            std::fs::read_to_string(path(&d)).unwrap(),
            r#"{"enabled":true}"#
        );
        store_in(&d, false).unwrap();
        assert!(!enabled_in(&d));
        assert!(
            !d.join(format!("{FILE_NAME}.tmp")).exists(),
            "no temp file left behind"
        );
    }

    #[test]
    fn status_reports_missing_helper_and_binary() {
        let d = tmp("status");
        let s = status_in(&d, &d.join("no.plist"), &d.join("no-spank"), false);
        assert_eq!(
            s,
            SpankStatus {
                enabled: false,
                helper_installed: false,
                spank_installed: false,
                running: false
            }
        );
        std::fs::write(d.join("h.plist"), b"x").unwrap();
        std::fs::write(d.join("spank"), b"x").unwrap();
        store_in(&d, true).unwrap();
        let s = status_in(&d, &d.join("h.plist"), &d.join("spank"), true);
        assert_eq!(
            s,
            SpankStatus {
                enabled: true,
                helper_installed: true,
                spank_installed: true,
                running: true
            }
        );
    }
}
