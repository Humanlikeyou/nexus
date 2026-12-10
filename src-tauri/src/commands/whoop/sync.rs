//! Amara's own WHOOP 4.0 strap connection and sync (replaces NOOP's BLE layer).
//!
//! In-app background loop, no LaunchAgent: while Amara runs and the gates hold, it connects to the
//! strap, runs NOOP's connect sequence once per connection (battery confirm write, hello, SET_CLOCK in
//! both forms, R10/R11 raw stream off), offloads history chunk by chunk (each chunk banked in one
//! transaction BEFORE the HISTORY_END ack, so the strap only trims what Amara has stored), then stays
//! connected for live heart rate, battery and events, reconnecting with backoff.
//!
//! Gates, all required, checked before any Bluetooth call:
//! 1. `STRAP_SYNC_ENABLED` (compile-time; flip only with Taisun's words in docs/decisions/),
//! 2. the `whoop-owner` marker in the data folder says `amara` (written by `whoop_take_strap`, behind the
//!    native approval dialog),
//! 3. NOOP.app is not running (a strap pairs with one app at a time; an unreadable process list counts
//!    as running).
//! Health values are never logged; the log carries counts and states only.

use super::protocol::{self as p, Cmd, Packet, Reassembler};
use super::store;
use btleplug::api::{Central, CharPropFlags, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Manager, Peripheral};
use futures::StreamExt;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// The gate. Flip only with Taisun's words logged in docs/decisions/ (strap takeover from NOOP).
/// On since decision 0070 ("Ok to take over", 2026-12-03). Sync still needs the owner marker
/// (written only after the native approval dialog) and NOOP quit; see `gate()`.
pub const STRAP_SYNC_ENABLED: bool = true;
pub const DEVICE_ID: &str = "my-whoop";
const OWNER_MARKER: &str = "whoop-owner";
const SCAN_FOR: Duration = Duration::from_secs(20);
const IDLE_LIMIT: Duration = Duration::from_secs(45);
/// While live and idle, ask the strap for new history this often. Before this, history came in once per
/// connection (and only during sleep watching, or after 10 fully silent minutes, which the strap's own
/// events every ~10 min prevented), so Amara's heart-rate rows stopped right after the first offload.
const LIVE_PULL: Duration = Duration::from_secs(10 * 60);
/// A live link with nothing at all from the strap (not even the battery answer to the pull above) for this
/// long is dead, even if the OS never told us it disconnected.
const SILENT_LIMIT: Duration = Duration::from_secs(LIVE_PULL.as_secs() + 3 * 60);
/// Re-score at most this often from background pulls (a score run takes over a minute).
const RESCORE_EVERY: Duration = Duration::from_secs(30 * 60);
/// Every Bluetooth step has a deadline: a link the OS silently dropped used to hang a write forever, which
/// froze the sync loop with no error and no reconnect.
const BLE_STEP: Duration = Duration::from_secs(20);
const BLE_CONNECT: Duration = Duration::from_secs(45);

/// Run one Bluetooth step with a deadline; a timeout is an error the loop turns into a reconnect.
async fn step<T, E>(limit: Duration, what: &str, fut: impl std::future::Future<Output = Result<T, E>>) -> Result<T, String> {
    match tokio::time::timeout(limit, fut).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(_)) => Err(format!("{what} failed")),
        Err(_) => Err(format!("{what} timed out; the strap stopped answering")),
    }
}
const RETRY_MIN: Duration = Duration::from_secs(30);
const RETRY_MAX: Duration = Duration::from_secs(15 * 60);

/// Taisun 2026-12-10: walking away from the Mac and coming back took up to 15 minutes to reconnect,
/// because every miss doubled the wait (30 s → 15 min) and each look lasted only 20 s. A strap that is
/// merely out of reach is not a fault: on AC power Amara keeps listening and connects the moment it
/// advertises; on battery it looks every minute at most. Real faults keep the doubling wait.
const WATCH_SCAN: Duration = Duration::from_secs(10 * 60);
const WATCH_GAP: Duration = Duration::from_secs(2);
const AWAY_MAX_ON_BATTERY: Duration = Duration::from_secs(60);
/// While a long scan runs, re-check the gates (NOOP opened, strap handed back) this often.
const GATE_CHECK: Duration = Duration::from_secs(15);
const NOT_FOUND: &str = "The strap wasn't found nearby (is it charged and on your wrist?).";
const WENT_SILENT: &str = "The strap went silent; reconnecting.";
/// Bluetooth itself didn't answer (usually: this build isn't allowed to use Bluetooth yet). The system map reads it.
pub(crate) const BT_SILENT: &str = "Bluetooth stopped answering while looking for the strap; will retry.";

/// The strap is out of reach (walked away, off the wrist), not a Bluetooth fault.
pub(crate) fn is_away(e: &str) -> bool {
    e == NOT_FOUND || e == DISCONNECTED || e == WENT_SILENT
}

/// What the loop does after a session: wait this long, then scan this long; `backoff` carries over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Retry {
    pub wait: Duration,
    pub scan: Duration,
    pub backoff: Duration,
}

/// Pure for tests. `held_long`: the link lasted two minutes or more. `on_battery`: from `pmset`
/// (unknown counts as AC, like the backup scheduler).
pub(crate) fn plan_retry(result: Result<(), &str>, held_long: bool, on_battery: bool, backoff: Duration) -> Retry {
    match result {
        Ok(()) => Retry { wait: RETRY_MIN, scan: SCAN_FOR, backoff: RETRY_MIN },
        Err(e) if is_away(e) => {
            if on_battery {
                let wait = if held_long { RETRY_MIN } else { (backoff * 2).clamp(RETRY_MIN, AWAY_MAX_ON_BATTERY) };
                Retry { wait, scan: SCAN_FOR, backoff: wait }
            } else {
                Retry { wait: WATCH_GAP, scan: WATCH_SCAN, backoff: RETRY_MIN }
            }
        }
        Err(_) => {
            // A link that held for a while is not a failing strap: don't keep the long waits earned by
            // earlier misses.
            let base = if held_long { RETRY_MIN / 2 } else { backoff };
            let next = (base * 2).min(RETRY_MAX);
            Retry { wait: next, scan: SCAN_FOR, backoff: next }
        }
    }
}

fn on_battery() -> bool {
    crate::commands::backup_schedule::read_battery().is_some_and(|b| b.on_battery)
}

#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WhoopSyncStatus {
    /// off | blocked | scanning | connecting | syncing | live | waiting | error
    pub state: String,
    /// Why sync is off or blocked, in plain words.
    pub reason: Option<String>,
    pub enabled: bool,
    pub amara_owns: bool,
    pub noop_running: String,
    pub last_sync_at: Option<i64>,
    pub last_chunk_rows: Option<i64>,
    pub chunks_this_session: i64,
    pub battery_pct: Option<f64>,
    pub live_bpm: Option<i64>,
    pub live_at: Option<i64>,
    /// The strap's advertising name and firmware as it reported them on this connection (decision 0070).
    pub strap_name: Option<String>,
    pub firmware: Option<String>,
    /// While a screen holds the live stream on: until when (unix seconds).
    pub live_until: Option<i64>,
    /// The newest live beat-to-beat intervals (ms, oldest first, at most 12) and when they arrived.
    pub live_rr_ms: Vec<i64>,
    pub live_rr_at: Option<i64>,
    /// Live beats received on this connection (a stream that only sends heart rate keeps this at 0).
    pub live_rr_beats: i64,
    /// A raw motion recording in progress: until when, and frames so far.
    pub motion_until: Option<i64>,
    pub motion_frames: i64,
}

/// "Sync now" was asked for: show syncing until the history comes in (HistoryComplete sets live again).
pub(crate) fn mark_syncing() {
    set(|s| s.state = "syncing".into());
}

/// Name and firmware read from the strap (connect handshake, Read again, or a rename that was accepted).
pub(crate) fn note_identity(name: Option<String>, firmware: Option<String>) {
    set(|s| {
        if name.is_some() {
            s.strap_name = name;
        }
        if firmware.is_some() {
            s.firmware = firmware;
        }
    });
}

/// Keeps the last `LIVE_RR_KEEP` live beats for the signal-trust readout.
const LIVE_RR_KEEP: usize = 12;
pub(crate) fn push_live_rr(list: &mut Vec<i64>, rr: &[i64]) {
    list.extend_from_slice(rr);
    let extra = list.len().saturating_sub(LIVE_RR_KEEP);
    list.drain(..extra);
}

lazy_static::lazy_static! {
    static ref STATUS: std::sync::Mutex<WhoopSyncStatus> = std::sync::Mutex::new(WhoopSyncStatus::default());
}
static LOOP_RUNNING: AtomicBool = AtomicBool::new(false);

fn set(f: impl FnOnce(&mut WhoopSyncStatus)) {
    if let Ok(mut s) = STATUS.lock() {
        f(&mut s);
    }
}

fn log(msg: &str) {
    super::super::unified_log::log_line("whoop_sync", super::super::unified_log::Level::Info, msg);
}

/// Amara owns the strap right now (the marker), for checks outside the link.
pub(crate) fn amara_owns_now() -> bool {
    amara_owns(&crate::app_paths::data_dir())
}

pub(crate) fn amara_owns(data: &std::path::Path) -> bool {
    std::fs::read_to_string(data.join(OWNER_MARKER)).map(|s| s.trim() == "amara").unwrap_or(false)
}

/// The gate decision, pure for tests: `None` = may sync, `Some(reason)` = blocked.
pub(crate) fn gate(enabled: bool, owns: bool, noop_running: &str) -> Option<&'static str> {
    if !enabled {
        return Some("Amara's own strap sync is built but switched off until you approve the takeover from NOOP.");
    }
    if !owns {
        return Some("NOOP still owns the strap. Use \"Let Amara own the strap\" in Settings › Health data.");
    }
    if noop_running != "no" {
        return Some("NOOP is open (or Amara couldn't check). Quit NOOP so Amara can connect to the strap.");
    }
    None
}

fn current_gate() -> Option<&'static str> {
    let data = crate::app_paths::data_dir();
    let owns = amara_owns(&data);
    let running = super::super::noop_freeze::running_state(super::super::noop_freeze::live_process_paths().as_deref());
    set(|s| {
        s.enabled = STRAP_SYNC_ENABLED;
        s.amara_owns = owns;
        s.noop_running = running.to_string();
    });
    gate(STRAP_SYNC_ENABLED, owns, running)
}

/// Taisun 2026-12-09: he gave Amara the strap while NOOP was still open. The loop stops while a gate blocks it,
/// and nothing restarted it once NOOP quit (only Body › Heart's Connect button did). The watcher re-checks
/// every `WATCH_EVERY` and starts the loop when Amara owns the strap, no gate blocks it and it isn't running.
const WATCH_EVERY: Duration = Duration::from_secs(15);
static WATCHING: AtomicBool = AtomicBool::new(false);

/// Pure for tests: start the loop now?
pub(crate) fn should_start(enabled: bool, owns: bool, loop_running: bool, blocked: bool) -> bool {
    enabled && owns && !loop_running && !blocked
}

/// Started once at app setup beside `start_background`. Cheap: the owner file, then (only when Amara owns
/// the strap and the loop is idle) one process list.
pub fn start_watch() {
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| loop {
        std::thread::sleep(WATCH_EVERY);
        let owns = amara_owns(&crate::app_paths::data_dir());
        if !should_start(STRAP_SYNC_ENABLED, owns, LOOP_RUNNING.load(Ordering::SeqCst), false) {
            continue;
        }
        if should_start(STRAP_SYNC_ENABLED, owns, LOOP_RUNNING.load(Ordering::SeqCst), current_gate().is_some()) {
            log("gates clear: starting strap sync");
            start_background();
        }
    });
}

/// Start the in-app background loop once (called from app setup and from Settings). Returns at once.
pub fn start_background() {
    if let Some(r) = current_gate() {
        set(|s| {
            s.state = if STRAP_SYNC_ENABLED { "blocked".into() } else { "off".into() };
            s.reason = Some(r.into());
        });
        return;
    }
    if LOOP_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async {
        let mut backoff = RETRY_MIN;
        let mut scan = SCAN_FOR;
        // Logged once per stretch away, so a long watch doesn't write a line every ten minutes.
        let mut away_logged = false;
        loop {
            if let Some(r) = current_gate() {
                set(|s| {
                    s.state = "blocked".into();
                    s.reason = Some(r.into());
                });
                break;
            }
            let began = tokio::time::Instant::now();
            let watching = scan == WATCH_SCAN;
            let r = session(scan, watching).await;
            let held_long = began.elapsed() >= Duration::from_secs(120);
            if let Err(e) = &r {
                let repeat_miss = e == NOT_FOUND && away_logged;
                if !repeat_miss {
                    log(&format!("session ended: {e}"));
                }
                away_logged = e == NOT_FOUND;
                set(|s| {
                    s.state = "waiting".into();
                    s.reason = Some(e.clone());
                });
            } else {
                away_logged = false;
            }
            let battery = tokio::task::spawn_blocking(on_battery).await.unwrap_or(false);
            let plan = plan_retry(r.as_ref().map(|_| ()).map_err(String::as_str), held_long, battery, backoff);
            backoff = plan.backoff;
            scan = plan.scan;
            tokio::time::sleep(plan.wait).await;
        }
        LOOP_RUNNING.store(false, Ordering::SeqCst);
    });
}

/// Scan for the strap for up to `window`. A long window (watching while it's out of reach) re-checks the
/// gates every `GATE_CHECK` so opening NOOP or handing the strap back still stops Amara within seconds.
async fn find_strap(window: Duration) -> Result<Peripheral, String> {
    let manager = Manager::new().await.map_err(|_| "Bluetooth is unavailable (check the Bluetooth permission for Amara).".to_string())?;
    let adapter = manager.adapters().await.ok().and_then(|a| a.into_iter().next()).ok_or("No Bluetooth adapter.")?;
    adapter.start_scan(ScanFilter { services: vec![p::SERVICE] }).await.map_err(|_| "Bluetooth scan could not start.".to_string())?;
    let deadline = tokio::time::Instant::now() + window;
    let mut next_gate = tokio::time::Instant::now() + GATE_CHECK;
    let found = loop {
        if let Ok(list) = adapter.peripherals().await {
            for per in list {
                if let Ok(Some(props)) = per.properties().await {
                    if props.services.contains(&p::SERVICE) {
                        break_found(&per);
                        let _ = adapter.stop_scan().await;
                        return Ok(per);
                    }
                }
            }
        }
        if tokio::time::Instant::now() > deadline {
            break None;
        }
        if window > SCAN_FOR && tokio::time::Instant::now() >= next_gate {
            next_gate = tokio::time::Instant::now() + GATE_CHECK;
            if let Some(r) = current_gate() {
                let _ = adapter.stop_scan().await;
                return Err(r.to_string());
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    let _ = adapter.stop_scan().await;
    found.ok_or_else(|| NOT_FOUND.to_string())
}

fn break_found(_p: &Peripheral) {
    set(|s| s.state = "connecting".into());
}

struct Link {
    per: Peripheral,
    write: btleplug::api::Characteristic,
    seq: u8,
}

impl Link {
    async fn send(&mut self, cmd: Cmd, payload: &[u8]) -> Result<(), String> {
        self.seq = self.seq.wrapping_add(1);
        let f = p::command_frame(self.seq, cmd, payload);
        step(BLE_STEP, &format!("write {cmd:?}"), self.per.write(&self.write, &f, WriteType::WithResponse)).await
    }
}

/// One connection. `watching`: the strap was out of reach and this is the long listen for its return, so
/// the "waiting" state and its reason stay on screen until it is actually found.
async fn session(scan: Duration, watching: bool) -> Result<(), String> {
    set(|s| {
        if !watching {
            s.state = "scanning".into();
            s.reason = None;
        }
        s.chunks_this_session = 0;
    });
    let looking = tokio::time::Instant::now();
    let per = match tokio::time::timeout(scan + BLE_STEP * 2, find_strap(scan)).await {
        Ok(found) => found?,
        Err(_) => return Err(BT_SILENT.into()),
    };
    step(BLE_CONNECT, "Connecting to the strap", per.connect()).await?;
    log(&format!("connected after {}s of looking", looking.elapsed().as_secs()));
    step(BLE_STEP, "Reading the strap's services", per.discover_services()).await?;
    let chars = per.characteristics();
    let write = chars.iter().find(|c| c.uuid == p::CMD_WRITE && c.properties.contains(CharPropFlags::WRITE)).cloned().ok_or("Not a WHOOP 4.0 strap.")?;
    for u in [p::CMD_NOTIFY, p::EVENT_NOTIFY, p::DATA_NOTIFY] {
        if let Some(c) = chars.iter().find(|c| c.uuid == u) {
            step(BLE_STEP, "Subscribing to the strap", per.subscribe(c)).await?;
        }
    }
    let mut notes = step(BLE_STEP, "Opening strap notifications", per.notifications()).await?;
    let mut link = Link { per: per.clone(), write, seq: 0 };

    // NOOP's connect sequence, once per connection.
    link.send(Cmd::GetBatteryLevel, &[0]).await?; // the confirmed write that makes the link usable
    link.send(Cmd::GetHelloHarvard, &[0]).await?;
    let now = chrono::Utc::now().timestamp() as u32;
    for pl in p::set_clock_payloads(now) {
        link.send(Cmd::SetClock, &pl).await?;
    }
    link.send(Cmd::SendR10R11Realtime, &[0]).await?;
    // Name and firmware (NOOP's connect handshake re-reads both); answers land in the loop below.
    link.send(Cmd::GetAdvertisingNameHarvard, &[0]).await?;
    link.send(Cmd::ReportVersionInfo, &[0]).await?;
    link.send(Cmd::SendHistoricalData, &[0]).await?;
    set(|s| {
        s.state = "syncing".into();
        s.live_rr_beats = 0;
        s.live_until = None;
        s.motion_until = None;
        s.motion_frames = 0;
    });
    let (req_tx, mut req_rx) = tokio::sync::mpsc::unbounded_channel();
    super::strap::set_sender(Some(req_tx));
    let mut extras = super::strap::Extras::default();
    super::automations::link_up(chrono::Utc::now().timestamp());
    let r = run_link(&mut link, &mut notes, &mut req_rx, &mut extras).await;
    super::strap::set_sender(None);
    // Only a real disconnect (the notification stream ended) can mean the strap walked out of range.
    let dropped = matches!(&r, Err(e) if e == DISCONNECTED);
    super::automations::link_down(chrono::Utc::now().timestamp(), dropped);
    extras.close();
    set(|s| {
        s.live_until = None;
        s.motion_until = None;
    });
    let _ = tokio::time::timeout(Duration::from_secs(5), per.disconnect()).await;
    r
}

/// Banks a finished motion recording (synchronously, so no store borrow lives across an await) and
/// returns the frames to send, in order.
fn settle(conn: &rusqlite::Connection, extras: &mut super::strap::Extras, acts: Vec<super::strap::Act>) -> Vec<(Cmd, Vec<u8>)> {
    let mut sends = Vec::new();
    for a in acts {
        match a {
            super::strap::Act::Send(cmd, payload) => sends.push((cmd, payload)),
            super::strap::Act::BankMotion { start, end } => {
                let frames = std::mem::take(&mut extras.frames);
                let n = frames.len();
                let _ = store::bank_raw_recording(conn, DEVICE_ID, start, end, &frames, chrono::Utc::now().timestamp());
                log(&format!("motion recording kept: frames={n}"));
            }
        }
    }
    set(|s| {
        s.live_until = extras.live_until;
        s.motion_until = extras.motion.map(|(_, e)| e);
        s.motion_frames = extras.frames.len() as i64;
    });
    sends
}

/// Keep the strap's live heart-rate stream on for as long as Amara holds the link (NOOP parity).
const ALWAYS_LIVE: bool = true;
/// The always-on lease, renewed well before it runs out.
const ALWAYS_LIVE_LEASE_S: i64 = 3_600;
const ALWAYS_LIVE_RENEW_BELOW_S: i64 = 300;

/// True when the live stream is off, or its lease (ours or a screen's) ends within five minutes.
fn wants_live_renewal(live_until: Option<i64>, now: i64) -> bool {
    live_until.is_none_or(|t| t - now < ALWAYS_LIVE_RENEW_BELOW_S)
}

async fn send_all(link: &mut Link, sends: Vec<(Cmd, Vec<u8>)>) -> Result<(), String> {
    for (cmd, payload) in sends {
        link.send(cmd, &payload).await?;
    }
    Ok(())
}

async fn run_link(
    link: &mut Link,
    notes: &mut (impl futures::Stream<Item = btleplug::api::ValueNotification> + Unpin + Send),
    req_rx: &mut tokio::sync::mpsc::UnboundedReceiver<super::strap::StrapReq>,
    extras: &mut super::strap::Extras,
) -> Result<(), String> {
    let path = super::super::noop::amara_store_path();
    if let Some(dir) = path.parent() {
        super::super::noop_freeze::ensure_private_dir(dir)?;
    }
    let mut conn = store::open_rw(&path).map_err(|_| "Amara's health store could not be opened.".to_string())?;
    let mut asm: std::collections::HashMap<uuid::Uuid, Reassembler> = Default::default();
    let mut pending: Vec<p::HistSecond> = Vec::new();
    let mut frames: Vec<Vec<u8>> = Vec::new();
    let mut offloading = true;
    // When the current offload began, for the "complete (Ns)" log line.
    let mut offload_began = tokio::time::Instant::now();
    let mut last_note = tokio::time::Instant::now();
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    let mut ticks: u64 = 0;
    let mut last_pull = tokio::time::Instant::now();
    let mut last_score: Option<tokio::time::Instant> = None;

    loop {
        let n = tokio::select! {
            n = notes.next() => match n {
                Some(n) => n,
                None => break,
            },
            Some(req) = req_rx.recv() => {
                let acts = extras.request(req, chrono::Utc::now().timestamp());
                let sends = settle(&conn, extras, acts);
                send_all(link, sends).await?;
                continue;
            }
            _ = tick.tick() => {
                ticks += 1;
                let acts = extras.tick(chrono::Utc::now().timestamp());
                let sends = settle(&conn, extras, acts);
                send_all(link, sends).await?;
                // Live heart rate stays on while the strap is connected, like NOOP (Taisun, 2026-12-09), so
                // Home, Today and the Live body console always have a reading under two minutes old.
                let now_s = chrono::Utc::now().timestamp();
                if ALWAYS_LIVE && wants_live_renewal(extras.live_until, now_s) {
                    let acts = extras.request(super::strap::StrapReq::LiveUntil(Some(now_s + ALWAYS_LIVE_LEASE_S)), now_s);
                    let sends = settle(&conn, extras, acts);
                    send_all(link, sends).await?;
                }
                let outs = super::automations::tick(&conn, chrono::Utc::now().timestamp());
                let sends = auto_sends(&conn, extras, outs, &mut offloading);
                    send_all(link, sends).await?;
                // Handing the strap back ends the link within seconds, not at the next disconnect.
                if ticks % 5 == 0 && !amara_owns(&crate::app_paths::data_dir()) {
                    return Err("The strap was handed back to NOOP.".into());
                }
                // CoreBluetooth never ends the notification stream when the strap drops without a
                // goodbye (out of range, Mac slept), so ask the OS and bail out ourselves.
                if ticks % 5 == 0 {
                    let up = tokio::time::timeout(Duration::from_secs(5), link.per.is_connected()).await;
                    if !matches!(up, Ok(Ok(true))) {
                        return Err(DISCONNECTED.into());
                    }
                }
                if offloading {
                    if last_note.elapsed() >= IDLE_LIMIT {
                        return Err("The strap went quiet during sync; will retry.".into());
                    }
                } else if last_note.elapsed() >= SILENT_LIMIT {
                    return Err(WENT_SILENT.into());
                } else if last_pull.elapsed() >= LIVE_PULL {
                    // Live and idle: battery (keep-alive, proves the link) and any new history.
                    link.send(Cmd::GetBatteryLevel, &[0]).await?;
                    link.send(Cmd::SendHistoricalData, &[0]).await?;
                    offloading = true;
                    offload_began = tokio::time::Instant::now();
                    last_pull = tokio::time::Instant::now();
                    last_note = tokio::time::Instant::now();
                }
                continue;
            }
        };
        last_note = tokio::time::Instant::now();
        let now = chrono::Utc::now().timestamp();
        for f in asm.entry(n.uuid).or_default().push(&n.value) {
            match p::decode(&f) {
                Packet::History(h) => {
                    if p::plausible_ts(h.ts, now) {
                        pending.push(h);
                    }
                    frames.push(f);
                }
                Packet::HistoryUnmapped { .. } => frames.push(f),
                Packet::HistoryStart => {}
                Packet::HistoryEnd { ack, .. } => {
                    // Durable commit first; ack only after it succeeded. On failure no ack: the strap keeps it.
                    let banked = store::bank_chunk(&mut conn, DEVICE_ID, &pending, &frames, now)
                        .map_err(|_| "Saving a history chunk failed; the strap keeps it for next time.".to_string())?;
                    link.send(Cmd::HistoricalDataResult, &p::history_ack_payload(&ack)).await?;
                    let trim = u32::from_le_bytes([ack[0], ack[1], ack[2], ack[3]]) as i64;
                    let _ = store::set_cursor(&conn, "strap_trim", trim);
                    let rows = (banked.hr + banked.rr + banked.other) as i64;
                    set(|s| {
                        s.last_sync_at = Some(now);
                        s.last_chunk_rows = Some(rows);
                        s.chunks_this_session += 1;
                    });
                    pending.clear();
                    frames.clear();
                }
                Packet::HistoryComplete => {
                    offloading = false;
                    last_pull = tokio::time::Instant::now();
                    log(&format!("history offload complete ({}s)", offload_began.elapsed().as_secs()));
                    // Score the fresh raw with NOOP's own engine (hidden helper), like NOOP does after a sync.
                    // Right after connecting always; from the 10-minute pulls only every RESCORE_EVERY.
                    if last_score.is_none_or(|t| t.elapsed() >= RESCORE_EVERY) {
                        last_score = Some(tokio::time::Instant::now());
                        super::score::spawn_background(super::automations::score_days(super::score::DEFAULT_DAYS));
                    }
                    let outs = super::automations::history_complete(&conn, DEVICE_ID, now);
                    let sends = auto_sends(&conn, extras, outs, &mut offloading);
                    send_all(link, sends).await?;
                    set(|s| {
                        s.state = "live".into();
                        s.last_sync_at = Some(now);
                    });
                }
                Packet::Realtime { ts, bpm, rr_ms } => {
                    let at = if p::plausible_ts(ts, now) { ts } else { now };
                    if (30..=240).contains(&bpm) {
                        let _ = store::bank_realtime(&conn, DEVICE_ID, at, bpm);
                        set(|s| {
                            s.live_bpm = Some(bpm);
                            s.live_at = Some(at);
                        });
                        let outs = super::automations::realtime(bpm, at);
                        let sends = auto_sends(&conn, extras, outs, &mut offloading);
                    send_all(link, sends).await?;
                    }
                    if !rr_ms.is_empty() {
                        let _ = store::bank_live_rr(&conn, DEVICE_ID, at, &rr_ms);
                        set(|s| {
                            push_live_rr(&mut s.live_rr_ms, &rr_ms);
                            s.live_rr_at = Some(at);
                            s.live_rr_beats += rr_ms.len() as i64;
                        });
                    }
                }
                Packet::Battery { soc, mv, charging } => {
                    let _ = store::bank_battery(&conn, DEVICE_ID, now, soc, mv, charging);
                    set(|s| s.battery_pct = Some(soc));
                }
                Packet::Event { kind, ts } => {
                    let _ = store::bank_event(&conn, DEVICE_ID, now, kind);
                    let outs = super::automations::event(kind, ts);
                    let sends = auto_sends(&conn, extras, outs, &mut offloading);
                    send_all(link, sends).await?;
                }
                Packet::Response { cmd, result, body, .. } => {
                    if cmd == Cmd::GetAdvertisingNameHarvard as u8 {
                        note_identity(p::advertising_name(&body), None);
                    } else if cmd == Cmd::ReportVersionInfo as u8 {
                        note_identity(None, p::firmware_version(&body));
                    }
                    extras.response(cmd, result, &body);
                }
                Packet::Other { ptype } if ptype == p::packet::REALTIME_RAW => {
                    extras.raw_frame(&f);
                    set(|s| s.motion_frames = extras.frames.len() as i64);
                }
                Packet::Other { .. } => {}
            }
        }
    }
    Err(DISCONNECTED.into())
}

const DISCONNECTED: &str = "The strap disconnected; reconnecting.";

/// Performs what the strap automations asked for (synchronously, so no store borrow lives across an
/// await) and returns the frames to send on this link, in order.
fn auto_sends(conn: &rusqlite::Connection, extras: &mut super::strap::Extras, outs: Vec<super::automations::Out>, offloading: &mut bool) -> Vec<(Cmd, Vec<u8>)> {
    use super::automations::{self as auto, Out};
    let mut sends = Vec::new();
    for o in outs {
        match o {
            Out::Send(cmd, payload) => sends.push((cmd, payload)),
            Out::Live(until) => {
                let now = chrono::Utc::now().timestamp();
                let keep = extras.live_until.map_or(until, |t| t.max(until));
                let acts = extras.request(super::strap::StrapReq::LiveUntil(Some(keep)), now);
                sends.extend(settle(conn, extras, acts));
            }
            Out::SyncNow => {
                if !*offloading {
                    sends.push((Cmd::SendHistoricalData, vec![0]));
                    *offloading = true;
                    mark_syncing();
                }
            }
            Out::Lock(reason) => auto::lock_mac(reason),
            Out::HapticClock { hour, minute, is24h } => auto::haptic_clock(hour, minute, is24h),
            Out::Moment(ts) => auto::bank_moment(conn, DEVICE_ID, ts),
            Out::LucidLog(v) => auto::append_lucid(&v),
            Out::KeepAwake => auto::keep_awake(),
            Out::Log(m) => log(&m),
        }
    }
    sends
}

// ── Tauri commands ──

#[tauri::command]
#[specta::specta]
pub async fn whoop_sync_status() -> WhoopSyncStatus {
    let reason = current_gate();
    let mut s = STATUS.lock().map(|s| s.clone()).unwrap_or_default();
    if s.state.is_empty() || (reason.is_some() && !LOOP_RUNNING.load(Ordering::SeqCst)) {
        s.state = if STRAP_SYNC_ENABLED { "blocked".into() } else { "off".into() };
        s.reason = reason.map(str::to_string);
    }
    s
}

#[tauri::command]
#[specta::specta]
pub async fn whoop_sync_start() -> WhoopSyncStatus {
    start_background();
    whoop_sync_status().await
}

/// Writes the `whoop-owner` marker (`amara`) after the native approval dialog. Refused while the build
/// gate is off. Undo: `whoop_give_strap_back` (marker removed; NOOP can pair again).
#[tauri::command]
#[specta::specta]
pub async fn whoop_take_strap(app: tauri::AppHandle) -> Result<WhoopSyncStatus, String> {
    if !STRAP_SYNC_ENABLED {
        return Err(gate(false, false, "no").unwrap().to_string());
    }
    let text = super::super::approval_gate::approval_text(
        "Let Amara own the WHOOP strap",
        "Amara connects to your strap directly and NOOP stops receiving data. Quit NOOP first. You can hand it back in Settings › Health data.",
    )?;
    let key = super::super::approval_gate::service_key("whoop-take-strap");
    let _g = super::super::approval_gate::require_approval(&app, &[key], text).await?;
    let data = crate::app_paths::data_dir();
    // Taisun 2026-12-09: NOOP's last readings before the handover were never copied (the catch-up stops once
    // Amara owns the strap, and the strap won't resend what NOOP already acked). One final read-only catch-up
    // first; best effort, it never blocks the handover.
    if let Ok(added) = super::refresh::whoop_today_tail().await {
        log(&format!("handover catch-up: {added} rows from NOOP"));
    }
    std::fs::write(data.join(OWNER_MARKER), "amara\n").map_err(|_| "The owner marker could not be written.".to_string())?;
    start_background();
    Ok(whoop_sync_status().await)
}

#[tauri::command]
#[specta::specta]
pub async fn whoop_give_strap_back() -> Result<WhoopSyncStatus, String> {
    let data = crate::app_paths::data_dir();
    match std::fs::remove_file(data.join(OWNER_MARKER)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("The owner marker could not be removed.".into()),
    }
    Ok(whoop_sync_status().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Taisun 2026-12-10: walking away and coming back took up to 15 minutes to reconnect.
    #[test]
    fn a_strap_out_of_reach_is_watched_for_on_ac_and_the_wait_never_grows() {
        // Walked away: the link that held drops, then every look misses.
        let mut b = RETRY_MIN;
        let first = plan_retry(Err(DISCONNECTED), true, false, b);
        assert_eq!((first.wait, first.scan), (WATCH_GAP, WATCH_SCAN));
        b = first.backoff;
        for _ in 0..20 {
            let r = plan_retry(Err(NOT_FOUND), false, false, b);
            assert_eq!((r.wait, r.scan), (WATCH_GAP, WATCH_SCAN), "still listening, never a 15-minute gap");
            b = r.backoff;
        }
        assert_eq!(plan_retry(Err(WENT_SILENT), true, false, b).scan, WATCH_SCAN);
    }

    #[test]
    fn on_battery_a_strap_out_of_reach_is_looked_for_at_least_every_minute() {
        let mut b = RETRY_MIN;
        let mut waits = Vec::new();
        for _ in 0..6 {
            let r = plan_retry(Err(NOT_FOUND), false, true, b);
            assert_eq!(r.scan, SCAN_FOR);
            waits.push(r.wait.as_secs());
            b = r.backoff;
        }
        assert_eq!(waits, vec![60, 60, 60, 60, 60, 60]);
        // Right after a link that held, the first look comes sooner.
        assert_eq!(plan_retry(Err(DISCONNECTED), true, true, RETRY_MAX).wait, RETRY_MIN);
    }

    #[test]
    fn real_faults_keep_the_doubling_wait_and_a_held_link_resets_it() {
        let fault = "Connecting to the strap timed out; the strap stopped answering";
        let mut b = RETRY_MIN;
        let mut waits = Vec::new();
        for _ in 0..7 {
            let r = plan_retry(Err(fault), false, false, b);
            assert_eq!(r.scan, SCAN_FOR);
            waits.push(r.wait.as_secs());
            b = r.backoff;
        }
        assert_eq!(waits, vec![60, 120, 240, 480, 900, 900, 900]);
        assert_eq!(plan_retry(Err(fault), true, false, RETRY_MAX).wait, RETRY_MIN);
        let bt = "Bluetooth stopped answering while looking for the strap; will retry.";
        assert!(!is_away(bt), "a Bluetooth fault is not 'away'");
        assert_eq!(plan_retry(Ok(()), false, true, RETRY_MAX), Retry { wait: RETRY_MIN, scan: SCAN_FOR, backoff: RETRY_MIN });
    }

    #[tokio::test]
    async fn a_ble_step_that_never_answers_becomes_an_error_not_a_hang() {
        let hung = step::<(), ()>(Duration::from_millis(50), "write X", std::future::pending()).await;
        assert!(hung.unwrap_err().contains("timed out"));
        let ok = step::<u8, ()>(Duration::from_millis(50), "write X", async { Ok(7) }).await;
        assert_eq!(ok.unwrap(), 7);
        let failed = step::<u8, ()>(Duration::from_millis(50), "write X", async { Err(()) }).await;
        assert_eq!(failed.unwrap_err(), "write X failed");
    }

    #[test]
    fn live_heart_rate_is_kept_on_and_renewed_before_it_lapses() {
        assert!(wants_live_renewal(None, 1_000));
        assert!(wants_live_renewal(Some(1_000 + 60), 1_000)); // a screen's short lease
        assert!(!wants_live_renewal(Some(1_000 + ALWAYS_LIVE_LEASE_S), 1_000));
        assert!(wants_live_renewal(Some(900), 1_000));
    }

    #[test]
    fn watcher_starts_the_loop_only_when_every_gate_clears() {
        assert!(should_start(true, true, false, false));
        // NOOP still open (blocked), loop already running, NOOP owns the strap, build gate off: never.
        assert!(!should_start(true, true, false, true));
        assert!(!should_start(true, true, true, false));
        assert!(!should_start(true, false, false, false));
        assert!(!should_start(false, true, false, false));
    }

    #[test]
    fn gate_order_and_on_only_with_taisuns_words() {
        // Decision 0070 holds Taisun's words; the gate is on only because that file says so.
        let decision = include_str!("../../../../docs/decisions/0070-strap-takeover-gate-on-2026-12-03.md");
        assert!(decision.contains("\"Ok to take over\""));
        assert!(STRAP_SYNC_ENABLED);
        assert!(gate(false, true, "no").unwrap().contains("switched off"));
        assert!(gate(true, false, "no").unwrap().contains("NOOP still owns"));
        assert!(gate(true, true, "yes").unwrap().contains("Quit NOOP"));
        assert!(gate(true, true, "unknown").is_some());
        assert_eq!(gate(true, true, "no"), None);
    }

    #[test]
    fn live_beats_keep_only_the_newest_twelve() {
        let mut v = vec![];
        push_live_rr(&mut v, &[800, 810]);
        assert_eq!(v, vec![800, 810]);
        push_live_rr(&mut v, &(1..=12).collect::<Vec<_>>());
        assert_eq!(v, (1..=12).collect::<Vec<_>>());
    }

    #[test]
    fn owner_marker_is_read_strictly() {
        let d = std::env::temp_dir().join(format!("amara-owner-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        assert!(!amara_owns(&d));
        std::fs::write(d.join(OWNER_MARKER), "amara\n").unwrap();
        assert!(amara_owns(&d));
        std::fs::write(d.join(OWNER_MARKER), "legacy").unwrap();
        assert!(!amara_owns(&d));
        let _ = std::fs::remove_dir_all(d);
    }
}
