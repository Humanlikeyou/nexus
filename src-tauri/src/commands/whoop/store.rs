//! Amara's own health store: `<data>/health/whoop.sqlite`, in NOOP's schema (same tables, same keys), so
//! the imported NOOP history and Amara's own strap sync live in one file every existing reader
//! (`noop.rs`, `noop_query`, `strap_night`) already understands.
//!
//! Writes are idempotent (`INSERT OR IGNORE` on NOOP's primary keys). One history chunk is one
//! transaction: samples plus the raw frames (`rawBatch`), committed BEFORE the strap is acked, so an
//! interrupted sync never loses data the strap has already trimmed.

use super::protocol::HistSecond;
use rusqlite::{params, Connection};
use std::path::Path;
use std::time::Duration;

/// NOOP's DDL for every table Amara's sync writes (copied from NOOP's GRDB schema as it exists in the
/// store). `IF NOT EXISTS`, so an imported store keeps NOOP's own definitions.
pub const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS "device" ("id" TEXT PRIMARY KEY, "mac" TEXT, "name" TEXT, "firstSeen" INTEGER, "lastSeen" INTEGER);
CREATE TABLE IF NOT EXISTS "hrSample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "bpm" INTEGER NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "event" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "kind" TEXT NOT NULL, "payloadJSON" TEXT NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("deviceId", "ts", "kind"));
CREATE TABLE IF NOT EXISTS "battery" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "soc" DOUBLE, "mv" INTEGER, "synced" INTEGER NOT NULL DEFAULT 0, "charging" BOOLEAN, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "rawBatch" ("batchId" TEXT PRIMARY KEY, "deviceId" TEXT NOT NULL, "capturedAt" INTEGER NOT NULL, "deviceClockRef" INTEGER NOT NULL, "wallClockRef" INTEGER NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "frameCount" INTEGER NOT NULL, "byteSize" INTEGER NOT NULL, "framesBlob" BLOB NOT NULL, "syncedAt" INTEGER);
CREATE TABLE IF NOT EXISTS "cursors" ("name" TEXT PRIMARY KEY, "value" INTEGER);
CREATE TABLE IF NOT EXISTS "spo2Sample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "red" INTEGER NOT NULL, "ir" INTEGER NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "skinTempSample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "raw" INTEGER NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, "aux1Raw" INTEGER, "aux2Raw" INTEGER, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "respSample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "raw" INTEGER NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "gravitySample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "x" DOUBLE NOT NULL, "y" DOUBLE NOT NULL, "z" DOUBLE NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, "dynAccel" DOUBLE, PRIMARY KEY ("deviceId", "ts"));
CREATE TABLE IF NOT EXISTS "rrInterval" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "rrMs" INTEGER NOT NULL, "seq" INTEGER NOT NULL DEFAULT 0, "synced" INTEGER NOT NULL DEFAULT 0, "ord" INTEGER, "srcChannel" INTEGER, "tsSuspect" INTEGER, PRIMARY KEY ("deviceId", "ts", "rrMs", "seq"));
"#;

pub fn open_rw(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.execute_batch(SCHEMA)?;
    Ok(conn)
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Banked {
    pub hr: usize,
    pub rr: usize,
    pub other: usize,
}

/// Bank one history chunk and its raw frames in ONE transaction. Returns what was new.
pub fn bank_chunk(
    conn: &mut Connection,
    device_id: &str,
    seconds: &[HistSecond],
    frames: &[Vec<u8>],
    now: i64,
) -> rusqlite::Result<Banked> {
    let tx = conn.transaction()?;
    let mut b = Banked::default();
    {
        let mut hr = tx.prepare_cached("INSERT OR IGNORE INTO hrSample (deviceId, ts, bpm) VALUES (?1, ?2, ?3)")?;
        let mut rr = tx.prepare_cached(
            "INSERT OR IGNORE INTO rrInterval (deviceId, ts, rrMs, seq, ord) VALUES (?1, ?2, ?3, ?4, ?4)",
        )?;
        let mut gr = tx.prepare_cached("INSERT OR IGNORE INTO gravitySample (deviceId, ts, x, y, z) VALUES (?1, ?2, ?3, ?4, ?5)")?;
        let mut sp = tx.prepare_cached("INSERT OR IGNORE INTO spo2Sample (deviceId, ts, red, ir) VALUES (?1, ?2, ?3, ?4)")?;
        let mut sk = tx.prepare_cached("INSERT OR IGNORE INTO skinTempSample (deviceId, ts, raw) VALUES (?1, ?2, ?3)")?;
        let mut re = tx.prepare_cached("INSERT OR IGNORE INTO respSample (deviceId, ts, raw) VALUES (?1, ?2, ?3)")?;
        for s in seconds {
            if let Some(bpm) = s.bpm {
                b.hr += hr.execute(params![device_id, s.ts, bpm])?;
            }
            for (i, v) in s.rr_ms.iter().enumerate() {
                b.rr += rr.execute(params![device_id, s.ts, v, i as i64])?;
            }
            if let Some((x, y, z)) = s.gravity {
                b.other += gr.execute(params![device_id, s.ts, x, y, z])?;
            }
            if let Some((r, i)) = s.spo2 {
                b.other += sp.execute(params![device_id, s.ts, r, i])?;
            }
            if let Some(v) = s.skin_temp_raw {
                b.other += sk.execute(params![device_id, s.ts, v])?;
            }
            if let Some(v) = s.resp_raw {
                b.other += re.execute(params![device_id, s.ts, v])?;
            }
        }
    }
    if !frames.is_empty() {
        let blob: Vec<u8> = frames.concat();
        let start = seconds.iter().map(|s| s.ts).min().unwrap_or(now);
        let end = seconds.iter().map(|s| s.ts).max().unwrap_or(now);
        tx.execute(
            "INSERT OR IGNORE INTO rawBatch (batchId, deviceId, capturedAt, deviceClockRef, wallClockRef, startTs, endTs, frameCount, byteSize, framesBlob)
             VALUES (?1, ?2, ?3, ?4, ?3, ?5, ?6, ?7, ?8, ?9)",
            params![uuid::Uuid::new_v4().to_string(), device_id, now, end, start, end, frames.len() as i64, blob.len() as i64, blob],
        )?;
    }
    touch_device(&tx, device_id, now)?;
    tx.commit()?;
    Ok(b)
}

fn touch_device(conn: &Connection, device_id: &str, now: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO device (id, name, firstSeen, lastSeen) VALUES (?1, 'WHOOP 4.0', ?2, ?2)
         ON CONFLICT(id) DO UPDATE SET lastSeen = excluded.lastSeen",
        params![device_id, now],
    )?;
    Ok(())
}

pub fn bank_realtime(conn: &Connection, device_id: &str, ts: i64, bpm: i64) -> rusqlite::Result<usize> {
    conn.execute("INSERT OR IGNORE INTO hrSample (deviceId, ts, bpm) VALUES (?1, ?2, ?3)", params![device_id, ts, bpm])
}

/// Live beat-to-beat intervals from a realtime packet, banked the way history banks them (`seq` = the
/// beat's place in its second), so a later history offload of the same beats is a no-op.
pub fn bank_live_rr(conn: &Connection, device_id: &str, ts: i64, rr_ms: &[i64]) -> rusqlite::Result<usize> {
    let mut n = 0;
    for (i, rr) in rr_ms.iter().enumerate() {
        n += conn.execute(
            "INSERT OR IGNORE INTO rrInterval (deviceId, ts, rrMs, seq, ord) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![device_id, ts, rr, i as i64],
        )?;
    }
    Ok(n)
}

/// A user-started raw motion recording (realtime type-43 frames) as one `rawBatch` row, so the Raw data
/// collector lists and exports it. Nothing is banked for an empty recording.
pub fn bank_raw_recording(conn: &Connection, device_id: &str, start: i64, end: i64, frames: &[Vec<u8>], now: i64) -> rusqlite::Result<usize> {
    if frames.is_empty() {
        return Ok(0);
    }
    let blob: Vec<u8> = frames.concat();
    conn.execute(
        "INSERT OR IGNORE INTO rawBatch (batchId, deviceId, capturedAt, deviceClockRef, wallClockRef, startTs, endTs, frameCount, byteSize, framesBlob)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?4, ?6, ?7, ?8)",
        params![format!("motion-{}", uuid::Uuid::new_v4()), device_id, now, end, start, frames.len() as i64, blob.len() as i64, blob],
    )
}

pub fn bank_battery(conn: &Connection, device_id: &str, ts: i64, soc: f64, mv: Option<i64>, charging: Option<bool>) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT OR IGNORE INTO battery (deviceId, ts, soc, mv, charging) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![device_id, ts, soc, mv, charging],
    )
}

pub fn bank_event(conn: &Connection, device_id: &str, ts: i64, kind: u8) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT OR IGNORE INTO event (deviceId, ts, kind, payloadJSON) VALUES (?1, ?2, ?3, '{}')",
        params![device_id, ts, format!("event_{kind}")],
    )
}

pub fn set_cursor(conn: &Connection, name: &str, value: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO cursors (name, value) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
        params![name, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sec(ts: i64) -> HistSecond {
        HistSecond {
            ts,
            bpm: Some(60),
            rr_ms: vec![1000, 1000],
            gravity: Some((0.0, 0.0, 1.0)),
            skin_contact: Some(1),
            spo2: Some((1, 2)),
            skin_temp_raw: Some(826),
            resp_raw: Some(3000),
        }
    }

    #[test]
    fn live_beats_and_motion_recordings_bank_once() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        assert_eq!(bank_live_rr(&c, "my-whoop", 1_800_000_000, &[812, 820]).unwrap(), 2);
        assert_eq!(bank_live_rr(&c, "my-whoop", 1_800_000_000, &[812, 820]).unwrap(), 0, "same beats twice");
        assert_eq!(bank_raw_recording(&c, "my-whoop", 10, 70, &[], 80).unwrap(), 0);
        assert_eq!(bank_raw_recording(&c, "my-whoop", 10, 70, &[vec![0xAA, 1], vec![0xAA, 2, 3]], 80).unwrap(), 1);
        let (id, start, end, frames, size): (String, i64, i64, i64, i64) =
            c.query_row("SELECT batchId, startTs, endTs, frameCount, byteSize FROM rawBatch", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).unwrap();
        assert!(id.starts_with("motion-"));
        assert_eq!((start, end, frames, size), (10, 70, 2, 5));
    }

    #[test]
    fn chunk_is_idempotent_and_keeps_raw_frames() {
        let dir = std::env::temp_dir().join(format!("amara-whoop-store-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut c = open_rw(&dir.join("whoop.sqlite")).unwrap();
        let s = [sec(1_700_000_000), sec(1_700_000_001)];
        let first = bank_chunk(&mut c, "my-whoop", &s, &[vec![0xAA, 1, 2]], 1_700_000_100).unwrap();
        assert_eq!(first, Banked { hr: 2, rr: 4, other: 8 });
        let again = bank_chunk(&mut c, "my-whoop", &s, &[], 1_700_000_200).unwrap();
        assert_eq!(again, Banked::default());
        let raw: i64 = c.query_row("SELECT count(*) FROM rawBatch", [], |r| r.get(0)).unwrap();
        assert_eq!(raw, 1);
        let seen: i64 = c.query_row("SELECT lastSeen FROM device WHERE id='my-whoop'", [], |r| r.get(0)).unwrap();
        assert_eq!(seen, 1_700_000_200);
        let _ = std::fs::remove_dir_all(dir);
    }
}
