//! Decision 0085 (Taisun, 2026-12-05: "Refresh on its own"): while NOOP still owns the strap, Amara's own
//! health store is refreshed from NOOP's store in the background, so Fitness (stress, the illness watch,
//! sleep extras, heart-rate traces, Trends, Lab Book …) keeps up without "Import again".
//!
//! Same read-only, merge-only `import::import_core` as the button: NOOP's files are never written. It runs
//! only after the first import (that stays Taisun's click behind the approval dialog), never once Amara
//! owns the strap, at most every `REFRESH_EVERY_S`, and never beside a manual import (`IMPORT_LOCK`).
//! `NOOP_AUTO_REFRESH=0` turns it off.

use std::sync::Mutex;
use std::time::Duration;

use super::import::{self, ImportReport};

/// Held by every import, manual or background, so two never run at once.
pub(crate) static IMPORT_LOCK: Mutex<()> = Mutex::new(());
/// Refresh when the last import finished this long ago (seconds).
pub(crate) const REFRESH_EVERY_S: i64 = 3 * 3600;
const FIRST_CHECK_S: u64 = 90;
const CHECK_EVERY_S: u64 = 30 * 60;

/// Due when Amara's store exists, Amara doesn't own the strap, and the last import is old enough (or unknown).
pub(crate) fn due(
    last: Option<&ImportReport>,
    now: i64,
    store_exists: bool,
    amara_owns: bool,
) -> bool {
    store_exists && !amara_owns && last.is_none_or(|r| now - r.finished_at >= REFRESH_EVERY_S)
}

pub(crate) fn start_background() {
    if std::env::var("NOOP_AUTO_REFRESH").is_ok_and(|v| v == "0") {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(FIRST_CHECK_S));
        loop {
            refresh_if_due();
            std::thread::sleep(Duration::from_secs(CHECK_EVERY_S));
        }
    });
}

fn refresh_if_due() {
    let data = crate::app_paths::data_dir();
    let health = data.join("health");
    let now = chrono::Utc::now().timestamp();
    let owns = super::sync::amara_owns(&data);
    if !due(
        import::last_report(&health).as_ref(),
        now,
        health.join("whoop.sqlite").is_file(),
        owns,
    ) {
        return;
    }
    let Ok(src) = super::super::noop::resolve_noop_source() else {
        return;
    };
    let Ok(_guard) = IMPORT_LOCK.try_lock() else {
        return;
    };
    let line = match import::import_core(&src, &health, owns, import::free_bytes(&health), now) {
        Ok(r) => format!("auto mode={} ok={} tables={}", r.mode, r.ok, r.tables.len()),
        Err(e) => format!("auto failed: {}", e.chars().take(160).collect::<String>()),
    };
    super::super::unified_log::log_line(
        "noop_import",
        super::super::unified_log::Level::Info,
        &line,
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(at: i64) -> ImportReport {
        ImportReport {
            mode: "merge".into(),
            ok: true,
            finished_at: at,
            source_bytes: 0,
            tables: vec![],
        }
    }

    #[test]
    fn due_only_after_the_first_import_while_noop_owns_the_strap_and_old_enough() {
        let now = 1_000_000;
        assert!(
            !due(None, now, false, false),
            "no store yet: the first import stays a click"
        );
        assert!(due(None, now, true, false), "store but no report: refresh");
        assert!(
            !due(Some(&report(now - 60)), now, true, false),
            "just imported"
        );
        assert!(
            due(Some(&report(now - REFRESH_EVERY_S)), now, true, false),
            "old enough"
        );
        assert!(
            !due(Some(&report(now - REFRESH_EVERY_S * 4)), now, true, true),
            "Amara owns the strap: never"
        );
    }
}
