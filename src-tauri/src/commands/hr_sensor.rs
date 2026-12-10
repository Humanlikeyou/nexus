//! Other heart-rate monitors (NOOP #23, decision 0072): one standard Bluetooth heart-rate sensor
//! (a Polar, Wahoo, Garmin or Coospo chest strap, an armband, a watch broadcasting heart rate) next to
//! the WHOOP strap. Taisun's device: "Taisun's Body Tracker".
//!
//! - Standard Heart Rate Service 0x180D / Heart Rate Measurement 0x2A37, plus the standard Battery Level
//!   0x2A19 when the sensor has it. Parsing follows NOOP's `StandardHeartRate.parse`
//!   (`Strand/BLE/StandardHeartRate.swift`): R-R from 1/1024 s to ms.
//! - Read-only: Amara subscribes and reads; it never writes to the sensor.
//! - Only on a button: Find, Connect, Disconnect, Forget. Nothing scans or connects in the background,
//!   and the link ends when Amara quits.
//! - Its own Bluetooth session, separate from the WHOOP link in `whoop::sync`: it never touches
//!   `STRAP_SYNC_ENABLED`, and a device advertising the WHOOP service (or named WHOOP) is never listed
//!   or connected here, even when it also broadcasts standard heart rate.
//! - Beats are kept in Amara's own health store under the device id `hr-sensor` (never `my-whoop`), so
//!   WHOOP charts and scores never mix in another sensor. Only when that store already exists.
//! Health values are never logged.

use super::whoop::protocol as whoop;
use btleplug::api::{Central, CharPropFlags, Manager as _, Peripheral as _, ScanFilter};
use btleplug::platform::{Manager, Peripheral};
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use uuid::Uuid;

pub const DEVICE_ID: &str = "hr-sensor";
const SAVED_FILE: &str = "hr-sensor.json";
const fn uuid16(short: u32) -> Uuid {
    Uuid::from_u128(((short as u128) << 96) | 0x0000_0000_0000_1000_8000_0080_5f9b_34fb)
}
pub const HR_SERVICE: Uuid = uuid16(0x180D);
pub const HR_MEASUREMENT: Uuid = uuid16(0x2A37);
pub const BATTERY_LEVEL: Uuid = uuid16(0x2A19);
const SCAN_FOR: Duration = Duration::from_secs(12);
const FOUND_MAX: usize = 12;
const NAME_MAX: usize = 40;
const RR_KEEP: usize = 12;
/// No reading for this long ends the session (sensor off, out of range, or taken off).
const IDLE_LIMIT: Duration = Duration::from_secs(30);
/// Longest one Bluetooth step may take (Taisun 2026-12-10: Find "just spins"). Without a limit a
/// Bluetooth call that never answers (no permission yet, a busy radio) held Find forever.
const BT_STEP: Duration = Duration::from_secs(8);
/// Reading one nearby device's details.
const BT_PEEK: Duration = Duration::from_secs(2);
pub const BT_SILENT: &str = "Bluetooth didn't answer. Check that Bluetooth is on and Amara is allowed to use it (System Settings › Privacy & Security › Bluetooth), then try again.";
pub const NOTHING_FOUND: &str = "No heart-rate monitors found. Wake the sensor (wear it, or press its button), keep it close and try again.";
pub const ONLY_WHOOP: &str = "Only your WHOOP was found. It connects in the WHOOP strap section above, and its heart rate already shows there.";

/// One Bluetooth step with a time limit: a step that never answers ends with a reason instead of spinning.
pub async fn bt<T, E>(step: impl std::future::Future<Output = Result<T, E>>, limit: Duration, err: &str) -> Result<T, String> {
    match tokio::time::timeout(limit, step).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(_)) => Err(err.to_string()),
        Err(_) => Err(BT_SILENT.to_string()),
    }
}

/// What Find says when nothing it can connect was found.
pub fn find_reason(found_any: bool, whoop_seen: bool) -> Option<&'static str> {
    match (found_any, whoop_seen) {
        (true, _) => None,
        (false, true) => Some(ONLY_WHOOP),
        (false, false) => Some(NOTHING_FOUND),
    }
}

// ── Pure parsing ──

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Contact {
    NotSupported,
    NotDetected,
    Detected,
}

impl Contact {
    fn as_str(self) -> &'static str {
        match self {
            Contact::NotSupported => "notSupported",
            Contact::NotDetected => "notDetected",
            Contact::Detected => "detected",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HrMeasurement {
    pub bpm: i64,
    pub rr_ms: Vec<i64>,
    pub contact: Contact,
}

/// Heart Rate Measurement (0x2A37): flags, then u8 or u16 bpm, an optional energy field, then R-R in 1/1024 s.
pub fn parse_hr_measurement(data: &[u8]) -> Option<HrMeasurement> {
    let flags = *data.first()?;
    let mut i = 1;
    let bpm = if flags & 0x01 != 0 {
        let v = u16::from_le_bytes([*data.get(i)?, *data.get(i + 1)?]) as i64;
        i += 2;
        v
    } else {
        let v = *data.get(i)? as i64;
        i += 1;
        v
    };
    if flags & 0x08 != 0 {
        i += 2; // energy expended
    }
    let mut rr_ms = Vec::new();
    if flags & 0x10 != 0 {
        while i + 1 < data.len() {
            let raw = u16::from_le_bytes([data[i], data[i + 1]]) as f64;
            rr_ms.push((raw / 1024.0 * 1000.0).round() as i64);
            i += 2;
        }
    }
    let contact = match (flags & 0x04 != 0, flags & 0x02 != 0) {
        (false, _) => Contact::NotSupported,
        (true, false) => Contact::NotDetected,
        (true, true) => Contact::Detected,
    };
    Some(HrMeasurement { bpm, rr_ms, contact })
}

/// Battery Level (0x2A19): one byte, 0–100.
pub fn parse_battery(data: &[u8]) -> Option<i64> {
    data.first().copied().filter(|v| *v <= 100).map(i64::from)
}

/// Plausible to show and keep: a bpm a person can have, and R-R between 300 and 2000 ms.
pub fn plausible(m: &HrMeasurement) -> (Option<i64>, Vec<i64>) {
    let bpm = (25..=240).contains(&m.bpm).then_some(m.bpm);
    (bpm, m.rr_ms.iter().copied().filter(|r| (300..=2000).contains(r)).collect())
}

/// The WHOOP strap has its own link and is never handled here, even when it broadcasts heart rate.
pub fn is_whoop(name: Option<&str>, services: &[Uuid]) -> bool {
    services.contains(&whoop::SERVICE) || name.is_some_and(|n| n.to_ascii_lowercase().contains("whoop"))
}

/// The advertised name, cleaned for display: no control characters, at most 40 characters.
pub fn display_name(advertised: Option<&str>) -> String {
    let clean: String = advertised.unwrap_or("").chars().filter(|c| !c.is_control()).take(NAME_MAX).collect();
    let clean = clean.trim();
    if clean.is_empty() { "Heart-rate monitor".into() } else { clean.into() }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FoundSensor {
    pub id: String,
    pub name: String,
    /// Signal strength in dBm (closer is higher), when the Mac reported it.
    pub rssi: Option<i16>,
}

/// Add or update a sensor in the list, closest (strongest signal) first, at most 12 (NOOP's `upsertByProximity`).
pub fn upsert_by_proximity(list: &mut Vec<FoundSensor>, s: FoundSensor) {
    match list.iter_mut().find(|x| x.id == s.id) {
        Some(x) => *x = s,
        None => list.push(s),
    }
    list.sort_by_key(|x| std::cmp::Reverse(x.rssi.unwrap_or(i16::MIN)));
    list.truncate(FOUND_MAX);
}

/// Keep the newest `RR_KEEP` intervals, oldest first.
pub fn push_rr(list: &mut Vec<i64>, rr: &[i64]) {
    list.extend_from_slice(rr);
    let extra = list.len().saturating_sub(RR_KEEP);
    list.drain(..extra);
}

// ── Saved sensor ──

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedSensor {
    pub id: String,
    pub name: String,
}

fn saved_path(data: &Path) -> PathBuf {
    data.join("health").join(SAVED_FILE)
}

pub fn read_saved(data: &Path) -> Option<SavedSensor> {
    let s: SavedSensor = serde_json::from_str(&std::fs::read_to_string(saved_path(data)).ok()?).ok()?;
    (!s.id.trim().is_empty()).then_some(s)
}

fn write_saved(data: &Path, s: &SavedSensor) -> Result<(), String> {
    let path = saved_path(data);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Amara couldn't save the sensor.".to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).unwrap_or_default()).map_err(|_| "Amara couldn't save the sensor.".to_string())?;
    std::fs::rename(&tmp, &path).map_err(|_| "Amara couldn't save the sensor.".to_string())
}

// ── Store ──

/// Keep one reading in Amara's store under `hr-sensor`. Idempotent per second.
pub fn bank_reading(conn: &rusqlite::Connection, ts: i64, bpm: Option<i64>, rr: &[i64]) -> rusqlite::Result<()> {
    if let Some(b) = bpm {
        super::whoop::store::bank_realtime(conn, DEVICE_ID, ts, b)?;
    }
    if !rr.is_empty() {
        super::whoop::store::bank_live_rr(conn, DEVICE_ID, ts, rr)?;
    }
    Ok(())
}

fn note_device(conn: &rusqlite::Connection, name: &str, now: i64) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT INTO device (id, name, firstSeen, lastSeen) VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, lastSeen = excluded.lastSeen",
        rusqlite::params![DEVICE_ID, name, now],
    )
}

/// Amara's own store, only if it already exists (created by the NOOP import or the strap link).
fn open_store(data: &Path) -> Option<rusqlite::Connection> {
    let path = data.join("health").join("whoop.sqlite");
    path.exists().then(|| super::whoop::store::open_rw(&path).ok()).flatten()
}

// ── Status ──

#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HrSensorStatus {
    /// idle | scanning | connecting | live | error
    pub state: String,
    /// What went wrong, in plain words.
    pub reason: Option<String>,
    pub saved: Option<SavedSensor>,
    /// Sensors the last Find saw, closest first. Never includes the WHOOP strap.
    pub found: Vec<FoundSensor>,
    pub connected_name: Option<String>,
    pub bpm: Option<i64>,
    /// When the newest reading arrived (unix seconds).
    pub at: Option<i64>,
    /// The newest beat-to-beat intervals in ms, oldest first (at most 12).
    pub rr_ms: Vec<i64>,
    /// Readings on this connection that carried beat-to-beat intervals.
    pub rr_beats: i64,
    pub battery_pct: Option<i64>,
    /// notSupported | notDetected | detected
    pub contact: Option<String>,
    /// Whether readings are kept in Amara's health store.
    pub keeping: bool,
}

static STATUS: LazyLock<Mutex<HrSensorStatus>> = LazyLock::new(|| Mutex::new(HrSensorStatus { state: "idle".into(), ..Default::default() }));
/// Bumped by Connect, Disconnect and Forget; a session ends when it no longer matches.
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn set(f: impl FnOnce(&mut HrSensorStatus)) {
    if let Ok(mut s) = STATUS.lock() {
        f(&mut s);
    }
}

fn snapshot(data: &Path) -> HrSensorStatus {
    let mut s = STATUS.lock().map(|s| s.clone()).unwrap_or_default();
    s.saved = read_saved(data);
    s
}

fn clear_live(s: &mut HrSensorStatus) {
    s.connected_name = None;
    s.bpm = None;
    s.at = None;
    s.rr_ms.clear();
    s.rr_beats = 0;
    s.battery_pct = None;
    s.contact = None;
    s.keeping = false;
}

// ── Bluetooth ──

async fn adapter() -> Result<btleplug::platform::Adapter, String> {
    let manager = bt(Manager::new(), BT_STEP, "Bluetooth is unavailable. Check that Bluetooth is on and Amara is allowed to use it.").await?;
    bt(manager.adapters(), BT_STEP, "This Mac has no Bluetooth adapter Amara can use.")
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| "This Mac has no Bluetooth adapter Amara can use.".to_string())
}

/// What a scan saw: the sensors it can list, the one asked for, and whether a WHOOP sending heart
/// rate was seen (it is never listed here).
struct Scan {
    found: Vec<FoundSensor>,
    hit: Option<Peripheral>,
    whoop_seen: bool,
}

/// Scan for standard heart-rate sensors. With `want`, stop as soon as that sensor is seen and return it.
/// Every Bluetooth step has a time limit, so the scan always ends.
async fn scan(want: Option<&str>) -> Result<Scan, String> {
    let adapter = adapter().await?;
    bt(adapter.start_scan(ScanFilter { services: vec![HR_SERVICE] }), BT_STEP, "Amara couldn't start looking for sensors.").await?;
    let deadline = tokio::time::Instant::now() + SCAN_FOR;
    let mut found = Vec::new();
    let mut whoop_seen = false;
    let hit = loop {
        if let Ok(Ok(list)) = tokio::time::timeout(BT_PEEK, adapter.peripherals()).await {
            for per in list {
                let Ok(Ok(Some(props))) = tokio::time::timeout(BT_PEEK, per.properties()).await else { continue };
                if !props.services.contains(&HR_SERVICE) {
                    continue;
                }
                if is_whoop(props.local_name.as_deref(), &props.services) {
                    whoop_seen = true;
                    continue;
                }
                let id = per.id().to_string();
                upsert_by_proximity(&mut found, FoundSensor { id: id.clone(), name: display_name(props.local_name.as_deref()), rssi: props.rssi });
                if want == Some(id.as_str()) {
                    let _ = tokio::time::timeout(BT_PEEK, adapter.stop_scan()).await;
                    return Ok(Scan { found, hit: Some(per), whoop_seen });
                }
            }
            if want.is_none() {
                let f = found.clone();
                set(|s| s.found = f);
            }
        }
        if tokio::time::Instant::now() > deadline {
            break None;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    let _ = tokio::time::timeout(BT_PEEK, adapter.stop_scan()).await;
    Ok(Scan { found, hit, whoop_seen })
}

async fn session(gen: u64, saved: SavedSensor) -> Result<(), String> {
    set(|s| {
        s.state = "connecting".into();
        s.reason = None;
        clear_live(s);
    });
    let per = scan(Some(&saved.id)).await?.hit;
    let per = per.ok_or_else(|| format!("{} wasn't found nearby. Check it's on and close to this Mac, then try again.", saved.name))?;
    if GENERATION.load(Ordering::SeqCst) != gen {
        return Ok(());
    }
    bt(per.connect(), BT_STEP, &format!("Amara couldn't connect to {}. Try again.", saved.name)).await?;
    let result = stream(gen, &per, &saved).await;
    let _ = per.disconnect().await;
    result
}

async fn stream(gen: u64, per: &Peripheral, saved: &SavedSensor) -> Result<(), String> {
    bt(per.discover_services(), BT_STEP, "The sensor's services couldn't be read.").await?;
    // Second WHOOP check, on what the device really offers once connected.
    if per.services().iter().any(|s| s.uuid == whoop::SERVICE) {
        return Err("That's the WHOOP strap. It connects through the WHOOP strap section above, not here.".into());
    }
    let chars = per.characteristics();
    let hr = chars
        .iter()
        .find(|c| c.uuid == HR_MEASUREMENT && c.properties.contains(CharPropFlags::NOTIFY))
        .cloned()
        .ok_or_else(|| "This device doesn't send standard heart rate.".to_string())?;
    let battery = chars.iter().find(|c| c.uuid == BATTERY_LEVEL).cloned();
    let pct = match &battery {
        Some(b) if b.properties.contains(CharPropFlags::READ) => tokio::time::timeout(BT_PEEK, per.read(b)).await.ok().and_then(Result::ok).and_then(|v| parse_battery(&v)),
        _ => None,
    };
    bt(per.subscribe(&hr), BT_STEP, "The sensor didn't start sending heart rate.").await?;
    if let Some(b) = battery.as_ref().filter(|b| b.properties.contains(CharPropFlags::NOTIFY)) {
        let _ = per.subscribe(b).await;
    }
    let mut notes = bt(per.notifications(), BT_STEP, "The sensor didn't start sending heart rate.").await?;
    let conn = open_store(&crate::app_paths::data_dir());
    if let Some(c) = &conn {
        let _ = note_device(c, &saved.name, chrono::Utc::now().timestamp());
    }
    let keeping = conn.is_some();
    set(|s| {
        s.state = "live".into();
        s.connected_name = Some(saved.name.clone());
        s.battery_pct = pct;
        s.keeping = keeping;
    });
    loop {
        if GENERATION.load(Ordering::SeqCst) != gen {
            return Ok(());
        }
        let note = match tokio::time::timeout(Duration::from_secs(2), notes.next()).await {
            Ok(Some(n)) => n,
            Ok(None) => return Err(format!("{} disconnected.", saved.name)),
            Err(_) => {
                let quiet = STATUS.lock().ok().and_then(|s| s.at).map(|at| chrono::Utc::now().timestamp() - at);
                if quiet.unwrap_or(0) > IDLE_LIMIT.as_secs() as i64 || !per.is_connected().await.unwrap_or(false) {
                    return Err(format!("{} stopped sending heart rate. Check it's on and in range.", saved.name));
                }
                continue;
            }
        };
        if note.uuid == BATTERY_LEVEL {
            if let Some(p) = parse_battery(&note.value) {
                set(|s| s.battery_pct = Some(p));
            }
            continue;
        }
        if note.uuid != HR_MEASUREMENT {
            continue;
        }
        let Some(m) = parse_hr_measurement(&note.value) else { continue };
        let (bpm, rr) = plausible(&m);
        let now = chrono::Utc::now().timestamp();
        if let Some(c) = &conn {
            let _ = bank_reading(c, now, bpm, &rr);
        }
        set(|s| {
            if bpm.is_some() {
                s.bpm = bpm;
                s.at = Some(now);
            }
            if !rr.is_empty() {
                push_rr(&mut s.rr_ms, &rr);
                s.rr_beats += 1;
            }
            s.contact = Some(m.contact.as_str().into());
        });
    }
}

// ── The command ──

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HrSensorAction {
    Status,
    /// Look for sensors nearby for about 12 seconds.
    Find,
    /// Remember this sensor and connect to it.
    Connect { id: String },
    Disconnect,
    /// Disconnect and forget the remembered sensor. Its kept readings stay in the store.
    Forget,
}

/// Other heart-rate monitors (NOOP #23, decision 0072). Every action starts from a button in
/// Settings › Health data › Other heart-rate monitors; read-only to the sensor.
#[tauri::command]
#[specta::specta]
pub async fn hr_sensor(action: HrSensorAction) -> Result<HrSensorStatus, String> {
    let data = crate::app_paths::data_dir();
    match action {
        HrSensorAction::Status => {}
        HrSensorAction::Find => {
            let busy = STATUS.lock().map(|s| matches!(s.state.as_str(), "scanning" | "connecting")).unwrap_or(false);
            if busy {
                return Ok(snapshot(&data));
            }
            set(|s| {
                s.state = if s.connected_name.is_some() { s.state.clone() } else { "scanning".into() };
                s.reason = None;
                s.found.clear();
            });
            let result = scan(None).await;
            set(|s| {
                if s.state == "scanning" {
                    s.state = "idle".into();
                }
                match result {
                    Ok(scan) => {
                        s.reason = find_reason(!scan.found.is_empty(), scan.whoop_seen).map(str::to_string);
                        s.found = scan.found;
                    }
                    Err(e) => s.reason = Some(e),
                }
            });
        }
        HrSensorAction::Connect { id } => {
            let pick = STATUS.lock().ok().and_then(|s| s.found.iter().find(|f| f.id == id).cloned());
            let saved = match (pick, read_saved(&data)) {
                (Some(f), _) => SavedSensor { id: f.id, name: f.name },
                (None, Some(s)) if s.id == id => s,
                _ => return Err("Find the sensor first, then connect to it.".into()),
            };
            write_saved(&data, &saved)?;
            let gen = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
            tauri::async_runtime::spawn(async move {
                let out = session(gen, saved).await;
                if GENERATION.load(Ordering::SeqCst) == gen {
                    set(|s| {
                        clear_live(s);
                        s.state = if out.is_ok() { "idle".into() } else { "error".into() };
                        s.reason = out.err();
                    });
                }
            });
            set(|s| {
                s.state = "connecting".into();
                s.reason = None;
            });
        }
        HrSensorAction::Disconnect | HrSensorAction::Forget => {
            let forget = matches!(action, HrSensorAction::Forget);
            GENERATION.fetch_add(1, Ordering::SeqCst);
            set(|s| {
                clear_live(s);
                s.state = "idle".into();
                s.reason = None;
            });
            if forget {
                match std::fs::remove_file(saved_path(&data)) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => return Err("Amara couldn't forget the sensor. Try again.".into()),
                }
            }
        }
    }
    Ok(snapshot(&data))
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn a_bluetooth_step_that_never_answers_ends_with_a_reason() {
        // Taisun 2026-12-10: Find "just spins". A step that never answers must end, not hang.
        let stuck = std::future::pending::<Result<(), ()>>();
        let r = super::bt(stuck, std::time::Duration::from_millis(50), "unused").await;
        assert_eq!(r.unwrap_err(), super::BT_SILENT);
        let failed = async { Err::<(), ()>(()) };
        assert_eq!(super::bt(failed, super::BT_STEP, "couldn't start").await.unwrap_err(), "couldn't start");
        assert_eq!(super::bt(async { Ok::<u8, ()>(7) }, super::BT_STEP, "x").await.unwrap(), 7);
    }

    #[test]
    fn find_says_when_only_the_whoop_was_seen() {
        assert_eq!(super::find_reason(true, true), None);
        assert_eq!(super::find_reason(false, true), Some(super::ONLY_WHOOP));
        assert_eq!(super::find_reason(false, false), Some(super::NOTHING_FOUND));
    }

    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("amara-hr-sensor-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn standard_uuids() {
        assert_eq!(HR_SERVICE.to_string(), "0000180d-0000-1000-8000-00805f9b34fb");
        assert_eq!(HR_MEASUREMENT.to_string(), "00002a37-0000-1000-8000-00805f9b34fb");
        assert_eq!(BATTERY_LEVEL.to_string(), "00002a19-0000-1000-8000-00805f9b34fb");
    }

    #[test]
    fn parses_like_noop() {
        // u8 bpm, no contact support, no R-R.
        assert_eq!(parse_hr_measurement(&[0x00, 72]), Some(HrMeasurement { bpm: 72, rr_ms: vec![], contact: Contact::NotSupported }));
        // u16 bpm, contact detected, energy field skipped, two R-R (1024 → 1000 ms, 800 → 781 ms).
        let m = parse_hr_measurement(&[0x01 | 0x02 | 0x04 | 0x08 | 0x10, 0x3C, 0x00, 0xAA, 0xBB, 0x00, 0x04, 0x20, 0x03]).unwrap();
        assert_eq!(m, HrMeasurement { bpm: 60, rr_ms: vec![1000, 781], contact: Contact::Detected });
        // Contact supported but not detected; a trailing odd byte is ignored.
        let m = parse_hr_measurement(&[0x04 | 0x10, 65, 0x00, 0x04, 0x01]).unwrap();
        assert_eq!((m.contact, m.rr_ms), (Contact::NotDetected, vec![1000]));
        // Truncated frames.
        assert_eq!(parse_hr_measurement(&[]), None);
        assert_eq!(parse_hr_measurement(&[0x00]), None);
        assert_eq!(parse_hr_measurement(&[0x01, 0x3C]), None);
    }

    #[test]
    fn keeps_only_plausible_values() {
        let m = HrMeasurement { bpm: 0, rr_ms: vec![150, 820, 4000], contact: Contact::NotSupported };
        assert_eq!(plausible(&m), (None, vec![820]));
        let m = HrMeasurement { bpm: 58, rr_ms: vec![], contact: Contact::Detected };
        assert_eq!(plausible(&m), (Some(58), vec![]));
        assert_eq!(parse_battery(&[87]), Some(87));
        assert_eq!(parse_battery(&[101]), None);
        assert_eq!(parse_battery(&[]), None);
    }

    #[test]
    fn never_the_whoop_strap() {
        assert!(is_whoop(Some("Taisun WHOOP"), &[HR_SERVICE]));
        assert!(is_whoop(None, &[HR_SERVICE, whoop::SERVICE]));
        assert!(!is_whoop(Some("Taisun's Body Tracker"), &[HR_SERVICE]));
        assert!(!is_whoop(Some("Polar H10 1A2B3C4D"), &[HR_SERVICE]));
    }

    #[test]
    fn names_and_proximity() {
        assert_eq!(display_name(Some("Taisun's Body Tracker")), "Taisun's Body Tracker");
        assert_eq!(display_name(Some("  \u{0}\n ")), "Heart-rate monitor");
        assert_eq!(display_name(None), "Heart-rate monitor");
        assert_eq!(display_name(Some(&"x".repeat(80))).len(), 40);
        let f = |id: &str, rssi: Option<i16>| FoundSensor { id: id.into(), name: id.into(), rssi };
        let mut list = vec![];
        upsert_by_proximity(&mut list, f("far", Some(-90)));
        upsert_by_proximity(&mut list, f("near", Some(-40)));
        upsert_by_proximity(&mut list, f("unknown", None));
        upsert_by_proximity(&mut list, f("far", Some(-30)));
        assert_eq!(list.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["far", "near", "unknown"]);
        for i in 0..20 {
            upsert_by_proximity(&mut list, f(&format!("s{i}"), Some(-60)));
        }
        assert_eq!(list.len(), FOUND_MAX);
    }

    #[test]
    fn rr_keeps_the_newest_twelve() {
        let mut v = vec![];
        push_rr(&mut v, &(1..=10).collect::<Vec<_>>());
        push_rr(&mut v, &[11, 12, 13, 14]);
        assert_eq!(v, (3..=14).collect::<Vec<_>>());
    }

    #[test]
    fn saved_sensor_round_trip_and_bad_files() {
        let dir = tmp();
        assert_eq!(read_saved(&dir), None);
        let s = SavedSensor { id: "A1B2".into(), name: "Taisun's Body Tracker".into() };
        write_saved(&dir, &s).unwrap();
        assert_eq!(read_saved(&dir), Some(s));
        std::fs::write(saved_path(&dir), "{not json").unwrap();
        assert_eq!(read_saved(&dir), None);
        std::fs::write(saved_path(&dir), r#"{"id":" ","name":"x"}"#).unwrap();
        assert_eq!(read_saved(&dir), None);
    }

    #[test]
    fn readings_land_under_their_own_device_id() {
        let dir = tmp();
        let conn = super::super::whoop::store::open_rw(&dir.join("whoop.sqlite")).unwrap();
        note_device(&conn, "Taisun's Body Tracker", 100).unwrap();
        note_device(&conn, "Taisun's Body Tracker", 200).unwrap();
        bank_reading(&conn, 1_800_000_000, Some(61), &[980, 990]).unwrap();
        bank_reading(&conn, 1_800_000_000, Some(61), &[980, 990]).unwrap(); // same second: no duplicates
        bank_reading(&conn, 1_800_000_001, None, &[]).unwrap();
        let q = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(q("SELECT COUNT(*) FROM hrSample WHERE deviceId = 'hr-sensor'"), 1);
        assert_eq!(q("SELECT COUNT(*) FROM rrInterval WHERE deviceId = 'hr-sensor'"), 2);
        assert_eq!(q("SELECT COUNT(*) FROM hrSample WHERE deviceId = 'my-whoop'"), 0);
        assert_eq!(q("SELECT lastSeen FROM device WHERE id = 'hr-sensor'"), 200);
    }
}
