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

// ── Today's catch-up (Taisun 2026-12-09: "stress … change by the minutes if data says") ──
//
// The 3-hour merge above keeps history; Stress needs today's newest heart rate, R-R and motion. This copies
// only rows newer than Amara's newest (at most the last `TAIL_WINDOW_S`) for those three tables. NOOP's store
// is opened READ_ONLY and read by primary-key range (deviceId, ts), so a call costs a few index seeks; NOOP's
// files are never written. Same gates as the merge: Amara's store exists, Amara doesn't own the strap, and
// never beside an import (`IMPORT_LOCK`).

/// The tables today's stress and the Deep Timeline read (all keyed (deviceId, ts, …)).
pub(crate) const TAIL_TABLES: &[&str] = &[
    "hrSample",
    "rrInterval",
    "gravitySample",
    "skinTempSample",
    "spo2Sample",
    "respSample",
    "battery",
];
/// Never reach back further than this (a stale store is the 3-hour merge's job).
pub(crate) const TAIL_WINDOW_S: i64 = 36 * 3600;

/// Copy rows newer than `dest`'s newest per table for `device`. Returns rows added.
pub(crate) fn tail_core(
    src: &std::path::Path,
    dest: &std::path::Path,
    device: &str,
    now: i64,
) -> Result<usize, String> {
    use rusqlite::{types::Value, Connection, OpenFlags};
    let from = Connection::open_with_flags(
        src,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|_| "The NOOP store could not be opened read-only.".to_string())?;
    from.busy_timeout(Duration::from_secs(2)).ok();
    let mut to = Connection::open(dest)
        .map_err(|_| "Amara's health store could not be opened.".to_string())?;
    to.busy_timeout(Duration::from_secs(5)).ok();
    let cols_of = |c: &Connection, t: &str| -> Result<Vec<String>, String> {
        let mut st = c
            .prepare(&format!("PRAGMA table_info(\"{t}\")"))
            .map_err(|e| e.to_string())?;
        let rows = st
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    };
    let tx = to.transaction().map_err(|e| e.to_string())?;
    let mut added = 0usize;
    for t in TAIL_TABLES {
        let dest_cols = cols_of(&tx, t)?;
        if dest_cols.is_empty() {
            continue;
        }
        let cols: Vec<String> = cols_of(&from, t)?
            .into_iter()
            .filter(|c| dest_cols.contains(c))
            .collect();
        if !cols.iter().any(|c| c == "ts") || !cols.iter().any(|c| c == "deviceId") {
            continue;
        }
        let newest: Option<i64> = tx
            .query_row(
                &format!("SELECT max(ts) FROM \"{t}\" WHERE deviceId = ?1"),
                [device],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let since = newest.unwrap_or(0).max(now - TAIL_WINDOW_S);
        let list = cols
            .iter()
            .map(|c| format!("\"{c}\""))
            .collect::<Vec<_>>()
            .join(", ");
        let marks = (1..=cols.len())
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let mut read = from
            .prepare(&format!(
                "SELECT {list} FROM \"{t}\" WHERE deviceId = ?1 AND ts > ?2 ORDER BY ts"
            ))
            .map_err(|e| e.to_string())?;
        let mut write = tx
            .prepare(&format!(
                "INSERT OR IGNORE INTO \"{t}\" ({list}) VALUES ({marks})"
            ))
            .map_err(|e| e.to_string())?;
        let mut rows = read
            .query(rusqlite::params![device, since])
            .map_err(|e| e.to_string())?;
        while let Some(r) = rows.next().map_err(|e| e.to_string())? {
            let vals: Vec<Value> = (0..cols.len())
                .map(|i| r.get::<_, Value>(i))
                .collect::<Result<_, _>>()
                .map_err(|e| e.to_string())?;
            added += write
                .execute(rusqlite::params_from_iter(vals))
                .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(added)
}

/// Bring today's heart rate, R-R and motion in Amara's store up to NOOP's. Returns rows added (0 when gated).
#[tauri::command]
#[specta::specta]
pub async fn whoop_today_tail() -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data = crate::app_paths::data_dir();
        let dest = data.join("health").join("whoop.sqlite");
        if !dest.is_file() || super::sync::amara_owns(&data) {
            return Ok(0);
        }
        let src = super::super::noop::resolve_noop_source()?;
        let home = dirs::home_dir().unwrap_or_default();
        if super::score::is_noop_store(&dest, Some(&src), &home) {
            return Err("Refusing to write NOOP's own database.".into());
        }
        let Ok(_guard) = IMPORT_LOCK.try_lock() else {
            return Ok(0);
        };
        let device = super::super::noop::device_id_from_environment();
        tail_core(&src, &dest, &device, chrono::Utc::now().timestamp())
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
    })
    .await
    .map_err(|_| "Today's readings could not be brought in.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tail_store(p: &std::path::Path, rows: &[(i64, i64)]) {
        let c = rusqlite::Connection::open(p).unwrap();
        c.execute_batch(
            "CREATE TABLE IF NOT EXISTS hrSample (deviceId TEXT NOT NULL, ts INTEGER NOT NULL, bpm INTEGER NOT NULL, synced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (deviceId, ts));
             CREATE TABLE IF NOT EXISTS rrInterval (deviceId TEXT NOT NULL, ts INTEGER NOT NULL, rrMs INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (deviceId, ts, rrMs, seq));",
        )
        .unwrap();
        for (ts, bpm) in rows {
            c.execute(
                "INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, ?2)",
                [ts, bpm],
            )
            .unwrap();
            c.execute(
                "INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('other', ?1, ?2)",
                [ts, bpm],
            )
            .unwrap();
        }
    }

    #[test]
    fn tail_copies_only_newer_rows_for_the_device_and_reruns_add_nothing() {
        let dir = std::env::temp_dir().join(format!("tail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (src, dest) = (dir.join("noop.sqlite"), dir.join("amara.sqlite"));
        let now = 1_800_000_000;
        tail_store(
            &src,
            &[
                (now - 300, 60),
                (now - 200, 61),
                (now - 100, 62),
                (now - TAIL_WINDOW_S - 10, 50),
            ],
        );
        tail_store(&dest, &[(now - 300, 60)]);
        // src opened read-only: its file must be byte-identical afterwards.
        let before = std::fs::read(&src).unwrap();
        assert_eq!(tail_core(&src, &dest, "my-whoop", now).unwrap(), 2);
        assert_eq!(std::fs::read(&src).unwrap(), before);
        let c = rusqlite::Connection::open(&dest).unwrap();
        let mine: i64 = c
            .query_row(
                "SELECT count(*) FROM hrSample WHERE deviceId='my-whoop'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let other: i64 = c
            .query_row(
                "SELECT count(*) FROM hrSample WHERE deviceId='other'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!((mine, other), (3, 1));
        assert_eq!(tail_core(&src, &dest, "my-whoop", now).unwrap(), 0);
        // gravitySample is missing on both sides: skipped, not an error.
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn tail_never_reaches_past_its_window_on_a_stale_store() {
        let dir = std::env::temp_dir().join(format!("tail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (src, dest) = (dir.join("noop.sqlite"), dir.join("amara.sqlite"));
        let now = 1_800_000_000;
        tail_store(&src, &[(now - TAIL_WINDOW_S - 10, 50), (now - 60, 70)]);
        tail_store(&dest, &[]);
        assert_eq!(tail_core(&src, &dest, "my-whoop", now).unwrap(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }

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
