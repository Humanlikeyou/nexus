//! Screens → the running strap session (decision 0070): rename, live reads, the live beat stream and a
//! bounded raw-motion recording. Everything here goes through the one BLE link `whoop::sync` owns, so
//! nothing opens a second connection, and every action needs the same gates as sync (build gate on,
//! Amara owns the strap, session connected). User-started only: nothing here runs in the background.
//!
//! Frames and payloads follow NOOP (`Strand/BLE/Commands.swift`, `BLEManager.swift`, `FrameRouter.swift`,
//! `WhoopProtocol/FeatureFlagProbe.swift`, PolyForm Noncommercial 1.0.0; notice in `third-party/noop`).

use super::protocol::{self as p, Cmd, FlagRecord};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use tokio::sync::{mpsc, oneshot};

/// How long one command waits for its COMMAND_RESPONSE (NOOP's probe timeout).
pub(crate) const ASK_TIMEOUT_S: i64 = 8;
/// Live beat stream lease bounds: a screen renews it while open; the session stops the stream after.
pub(crate) const LIVE_MIN_S: u32 = 10;
pub(crate) const LIVE_MAX_S: u32 = 120;
/// Raw motion recording bounds (a duration cap; NOOP's collector is bounded too).
pub(crate) const MOTION_MIN_S: u32 = 10;
pub(crate) const MOTION_MAX_S: u32 = 300;
/// Most raw frames one recording keeps in memory before it stops early (≈ 30 MB of 1,928-byte frames).
pub(crate) const MOTION_MAX_FRAMES: usize = 15_000;
/// Consecutive empty flag slots before the walk gives up (NOOP `maxConsecutiveEmptySlots`).
const MAX_EMPTY_SLOTS: u32 = 8;
/// Replies taken after the announced count, so the strap ends its own list (NOOP `countOvershootAllowance`).
const COUNT_OVERSHOOT: usize = 4;

pub(crate) type Reply = Result<(u8, Vec<u8>), String>;

pub(crate) enum StrapReq {
    /// Send one command and hand back its COMMAND_RESPONSE `(result, payload)`, or a plain-words error.
    Ask { cmd: Cmd, payload: Vec<u8>, reply: oneshot::Sender<Reply> },
    /// Keep the live heart-rate / R-R stream on until this unix second (`None` turns it off now).
    LiveUntil(Option<i64>),
    /// Record raw motion frames until this unix second (`None` stops and banks now).
    MotionUntil(Option<i64>),
}

lazy_static::lazy_static! {
    static ref SENDER: std::sync::Mutex<Option<mpsc::UnboundedSender<StrapReq>>> = std::sync::Mutex::new(None);
}

/// Called by the session once the link is usable; `None` when it ends.
pub(crate) fn set_sender(tx: Option<mpsc::UnboundedSender<StrapReq>>) {
    if let Ok(mut s) = SENDER.lock() {
        *s = tx;
    }
}

const NOT_CONNECTED: &str = "Amara isn't connected to the strap right now. Check Settings › Health data › WHOOP strap shows Connected, then try again.";

fn sender() -> Result<mpsc::UnboundedSender<StrapReq>, String> {
    if !super::sync::STRAP_SYNC_ENABLED || !super::sync::amara_owns(&crate::app_paths::data_dir()) {
        return Err("Amara doesn't own the strap. Use \"Let Amara own the strap\" in Settings › Health data first.".into());
    }
    SENDER.lock().ok().and_then(|s| s.clone()).ok_or_else(|| NOT_CONNECTED.to_string())
}

async fn ask(cmd: Cmd, payload: &[u8]) -> Reply {
    let (tx, rx) = oneshot::channel();
    sender()?.send(StrapReq::Ask { cmd, payload: payload.to_vec(), reply: tx }).map_err(|_| NOT_CONNECTED.to_string())?;
    rx.await.map_err(|_| NOT_CONNECTED.to_string())?
}

// ── Session-side state (pure; driven by `whoop::sync::session`) ──

/// What the session must do after a request or a tick.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Act {
    Send(Cmd, Vec<u8>),
    /// Stop recording: bank the frames gathered between these unix seconds.
    BankMotion { start: i64, end: i64 },
}

/// Leases and waiters the session keeps beside its sync loop.
#[derive(Default)]
pub(crate) struct Extras {
    waiters: HashMap<u8, VecDeque<(i64, oneshot::Sender<Reply>)>>,
    pub live_until: Option<i64>,
    pub motion: Option<(i64, i64)>,
    pub frames: Vec<Vec<u8>>,
}

impl Extras {
    /// A request from a screen. `Ask` sends now and waits for the reply under its command number.
    pub fn request(&mut self, req: StrapReq, now: i64) -> Vec<Act> {
        match req {
            StrapReq::Ask { cmd, payload, reply } => {
                self.waiters.entry(cmd as u8).or_default().push_back((now + ASK_TIMEOUT_S, reply));
                vec![Act::Send(cmd, payload)]
            }
            StrapReq::LiveUntil(Some(t)) => {
                let was = self.live_until.is_some();
                self.live_until = Some(t);
                if was { vec![] } else { vec![Act::Send(Cmd::ToggleRealtimeHr, vec![1])] }
            }
            StrapReq::LiveUntil(None) => self.live_off(),
            StrapReq::MotionUntil(Some(t)) => {
                if let Some((start, _)) = self.motion {
                    self.motion = Some((start, t));
                    return vec![];
                }
                self.motion = Some((now, t));
                self.frames.clear();
                // NOOP captureRawAccel on a WHOOP 4.0: START_RAW_DATA, then the one-byte IMU selector.
                vec![Act::Send(Cmd::StartRawData, vec![1]), Act::Send(Cmd::ToggleImuMode, vec![1])]
            }
            StrapReq::MotionUntil(None) => self.motion_off(now),
        }
    }

    fn live_off(&mut self) -> Vec<Act> {
        if self.live_until.take().is_some() { vec![Act::Send(Cmd::ToggleRealtimeHr, vec![0])] } else { vec![] }
    }

    fn motion_off(&mut self, now: i64) -> Vec<Act> {
        match self.motion.take() {
            // NOOP stops a 4.0 recording with STOP_RAW_DATA alone.
            Some((start, _)) => vec![Act::Send(Cmd::StopRawData, vec![1]), Act::BankMotion { start, end: now }],
            None => vec![],
        }
    }

    /// Once a second: expire leases, stop a recording at its end or frame cap, time out unanswered asks.
    pub fn tick(&mut self, now: i64) -> Vec<Act> {
        let mut out = Vec::new();
        if self.live_until.is_some_and(|t| now >= t) {
            out.extend(self.live_off());
        }
        if self.motion.is_some_and(|(_, end)| now >= end) || self.frames.len() >= MOTION_MAX_FRAMES {
            out.extend(self.motion_off(now));
        }
        for q in self.waiters.values_mut() {
            while q.front().is_some_and(|(d, _)| now >= *d) {
                if let Some((_, tx)) = q.pop_front() {
                    let _ = tx.send(Err("The strap didn't answer in time.".into()));
                }
            }
        }
        out
    }

    /// A COMMAND_RESPONSE: the oldest waiter for that command gets it.
    pub fn response(&mut self, cmd: u8, result: u8, body: &[u8]) {
        if let Some((_, tx)) = self.waiters.get_mut(&cmd).and_then(|q| q.pop_front()) {
            let _ = tx.send(Ok((result, body.to_vec())));
        }
    }

    /// A raw realtime frame (type 43). Kept only while a recording runs.
    pub fn raw_frame(&mut self, f: &[u8]) {
        if self.motion.is_some() && self.frames.len() < MOTION_MAX_FRAMES {
            self.frames.push(f.to_vec());
        }
    }

    /// The link ended: every waiter hears so, and leases end with it (the strap stops streaming on disconnect).
    pub fn close(&mut self) {
        for (_, q) in self.waiters.drain() {
            for (_, tx) in q {
                let _ = tx.send(Err(NOT_CONNECTED.into()));
            }
        }
        self.live_until = None;
    }
}

// ── The feature-flag name walk (NOOP #761, read-only) ──

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct FlagWalk {
    pub names: Vec<String>,
    pub announced: Option<u16>,
    pub complete: bool,
}

/// 117 for the count, then 118 until the strap's end marker, bounded by `MAX_FLAGS`, the announced count
/// plus a small overshoot, and a run of empty slots. A malformed or missing reply stops it as incomplete.
pub(crate) async fn walk_flags<F, Fut>(mut ask: F) -> FlagWalk
where
    F: FnMut(Cmd) -> Fut,
    Fut: std::future::Future<Output = Reply>,
{
    let mut w = FlagWalk::default();
    let Ok((_, body)) = ask(Cmd::StartFeatureFlagKeyExchange).await else { return w };
    w.announced = p::flag_count(&body);
    let limit = w.announced.map_or(p::MAX_FLAGS, |n| (n as usize + COUNT_OVERSHOOT).min(p::MAX_FLAGS));
    let mut empty = 0;
    for _ in 0..limit {
        let Ok((_, body)) = ask(Cmd::SendNextFeatureFlag).await else { return w };
        match p::flag_record(&body) {
            Some(FlagRecord::End) => {
                w.complete = true;
                return w;
            }
            Some(FlagRecord::Key { name, .. }) => {
                empty = 0;
                if !w.names.contains(&name) {
                    w.names.push(name);
                }
            }
            Some(FlagRecord::EmptySlot { .. }) => {
                empty += 1;
                if empty >= MAX_EMPTY_SLOTS {
                    return w;
                }
            }
            None => return w,
        }
    }
    // The strap served its announced count (and the overshoot) without an end marker: what NOOP saw on a 4.0.
    w.complete = w.announced.is_some_and(|n| w.names.len() >= n as usize);
    w
}

// ── The command ──

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StrapAction {
    /// Re-read the strap's name and firmware.
    ReadInfo,
    /// Rename the strap (asks for approval first; the strap restarts to apply it).
    Rename { name: String },
    /// Ask the strap for its body-location/status reply (a diagnostic NOOP shows raw).
    BodyLocation,
    /// Read the feature-flag names the strap's firmware knows (names only, nothing written).
    FeatureFlags,
    /// Keep the live heart-rate and beat stream on for this many seconds (10–120); a screen renews it.
    LiveStream { seconds: u32 },
    StopLiveStream,
    /// Record raw motion for this many seconds (10–300), then stop and keep it for the Raw data collector.
    RecordMotion { seconds: u32 },
    StopMotion,
}

#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StrapReply {
    pub message: String,
    pub name: Option<String>,
    pub firmware: Option<String>,
    pub flags: Vec<String>,
    pub flags_complete: bool,
    /// Body-location reply exactly as the strap sent it (hex), never interpreted.
    pub raw_hex: Option<String>,
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join(" ")
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

pub(crate) fn clamp_secs(s: u32, lo: u32, hi: u32) -> i64 {
    i64::from(s.clamp(lo, hi))
}

async fn read_info() -> StrapReply {
    let mut r = StrapReply::default();
    if let Ok((_, b)) = ask(Cmd::GetAdvertisingNameHarvard, &[0]).await {
        r.name = p::advertising_name(&b);
    }
    if let Ok((_, b)) = ask(Cmd::ReportVersionInfo, &[0]).await {
        r.firmware = p::firmware_version(&b);
    }
    super::sync::note_identity(r.name.clone(), r.firmware.clone());
    r.message = match (&r.name, &r.firmware) {
        (None, None) => "The strap didn't send its name or firmware this time.".into(),
        _ => "Read from the strap just now.".into(),
    };
    r
}

#[tauri::command]
#[specta::specta]
pub async fn whoop_strap(app: tauri::AppHandle, action: StrapAction) -> Result<StrapReply, String> {
    let tx = sender()?;
    match action {
        StrapAction::ReadInfo => Ok(read_info().await),
        StrapAction::Rename { name } => {
            let payload = p::advertising_name_payload(&name).ok_or("Use 1 to 24 characters for the name.")?;
            let shown: String = name.trim().chars().take(24).collect();
            let text = super::super::approval_gate::approval_text(
                "Rename your WHOOP strap",
                &format!("The strap will advertise as \"{shown}\" and restart to apply it. You can rename it again any time."),
            )?;
            let key = super::super::approval_gate::service_key("whoop-rename-strap");
            let _g = super::super::approval_gate::require_approval(&app, &[key], text).await?;
            let res = ask(Cmd::SetAdvertisingNameHarvard, &payload).await;
            let mut r = StrapReply { message: p::rename_ack(res.as_ref().ok().map(|(r, _)| *r)).into(), ..Default::default() };
            if res.as_ref().is_ok_and(|(code, _)| *code == 1) {
                super::sync::note_identity(Some(shown.clone()), None);
                r.name = Some(shown);
            }
            Ok(r)
        }
        StrapAction::BodyLocation => Ok(match ask(Cmd::GetBodyLocationAndStatus, &[0]).await {
            Ok((result, body)) => StrapReply {
                message: format!("The strap answered (result {result}). NOOP shows this reply raw; what each byte means isn't confirmed on a WHOOP 4.0, so Amara doesn't read wear location from it."),
                raw_hex: Some(hex(&body)),
                ..Default::default()
            },
            Err(_) => StrapReply { message: "The strap didn't answer. This firmware may not support the body-location question.".into(), ..Default::default() },
        }),
        StrapAction::FeatureFlags => {
            let w = walk_flags(|cmd| ask(cmd, &[1])).await;
            let message = match (w.names.len(), w.complete) {
                (0, _) => "The strap didn't list any feature flags.".to_string(),
                (n, true) => format!("{n} feature flags, names only (Amara reads no values and changes nothing)."),
                (n, false) => format!("{n} feature flags before the strap stopped answering; the list may be incomplete."),
            };
            Ok(StrapReply { message, flags: w.names, flags_complete: w.complete, ..Default::default() })
        }
        StrapAction::LiveStream { seconds } => {
            let until = now() + clamp_secs(seconds, LIVE_MIN_S, LIVE_MAX_S);
            tx.send(StrapReq::LiveUntil(Some(until))).map_err(|_| NOT_CONNECTED.to_string())?;
            Ok(StrapReply { message: "Live heart rate and beats are on.".into(), ..Default::default() })
        }
        StrapAction::StopLiveStream => {
            tx.send(StrapReq::LiveUntil(None)).map_err(|_| NOT_CONNECTED.to_string())?;
            Ok(StrapReply { message: "Live stream stopped.".into(), ..Default::default() })
        }
        StrapAction::RecordMotion { seconds } => {
            let until = now() + clamp_secs(seconds, MOTION_MIN_S, MOTION_MAX_S);
            tx.send(StrapReq::MotionUntil(Some(until))).map_err(|_| NOT_CONNECTED.to_string())?;
            Ok(StrapReply { message: "Recording motion. It stops by itself at the end.".into(), ..Default::default() })
        }
        StrapAction::StopMotion => {
            tx.send(StrapReq::MotionUntil(None)).map_err(|_| NOT_CONNECTED.to_string())?;
            Ok(StrapReply { message: "Recording stopped and kept.".into(), ..Default::default() })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_wait_for_their_own_reply_and_time_out() {
        let mut x = Extras::default();
        let (tx, mut rx) = oneshot::channel();
        assert_eq!(x.request(StrapReq::Ask { cmd: Cmd::ReportVersionInfo, payload: vec![0], reply: tx }, 100), vec![Act::Send(Cmd::ReportVersionInfo, vec![0])]);
        x.response(76, 1, b"x"); // another command's reply is not ours
        assert!(rx.try_recv().is_err());
        x.response(7, 1, &[9, 9]);
        assert_eq!(rx.try_recv().unwrap(), Ok((1, vec![9, 9])));
        let (tx2, mut rx2) = oneshot::channel();
        x.request(StrapReq::Ask { cmd: Cmd::GetBodyLocationAndStatus, payload: vec![0], reply: tx2 }, 100);
        assert!(x.tick(100 + ASK_TIMEOUT_S - 1).is_empty());
        assert!(rx2.try_recv().is_err());
        x.tick(100 + ASK_TIMEOUT_S);
        assert_eq!(rx2.try_recv().unwrap(), Err("The strap didn't answer in time.".into()));
    }

    #[test]
    fn the_live_stream_is_a_lease_that_turns_itself_off() {
        let mut x = Extras::default();
        assert_eq!(x.request(StrapReq::LiveUntil(Some(160)), 100), vec![Act::Send(Cmd::ToggleRealtimeHr, vec![1])]);
        assert!(x.request(StrapReq::LiveUntil(Some(190)), 130).is_empty(), "a renewal doesn't resend");
        assert!(x.tick(189).is_empty());
        assert_eq!(x.tick(190), vec![Act::Send(Cmd::ToggleRealtimeHr, vec![0])]);
        assert!(x.tick(191).is_empty());
        assert!(x.request(StrapReq::LiveUntil(None), 200).is_empty(), "already off");
    }

    #[test]
    fn a_motion_recording_is_bounded_and_banked_once() {
        let mut x = Extras::default();
        x.raw_frame(&[1]);
        assert!(x.frames.is_empty(), "no frames kept unless recording");
        assert_eq!(x.request(StrapReq::MotionUntil(Some(160)), 100), vec![Act::Send(Cmd::StartRawData, vec![1]), Act::Send(Cmd::ToggleImuMode, vec![1])]);
        x.raw_frame(&[0xAA, 1]);
        assert_eq!(x.frames.len(), 1);
        assert!(x.tick(159).is_empty());
        assert_eq!(x.tick(160), vec![Act::Send(Cmd::StopRawData, vec![1]), Act::BankMotion { start: 100, end: 160 }]);
        assert!(x.tick(161).is_empty());
        // The frame cap stops a recording early.
        x.request(StrapReq::MotionUntil(Some(10_000)), 200);
        for _ in 0..MOTION_MAX_FRAMES {
            x.raw_frame(&[0]);
        }
        x.raw_frame(&[0]);
        assert_eq!(x.frames.len(), MOTION_MAX_FRAMES);
        assert_eq!(x.tick(201), vec![Act::Send(Cmd::StopRawData, vec![1]), Act::BankMotion { start: 200, end: 201 }]);
    }

    #[test]
    fn closing_the_link_answers_every_waiter() {
        let mut x = Extras::default();
        let (tx, mut rx) = oneshot::channel();
        x.request(StrapReq::Ask { cmd: Cmd::SendNextFeatureFlag, payload: vec![1], reply: tx }, 0);
        x.request(StrapReq::LiveUntil(Some(50)), 0);
        x.close();
        assert!(rx.try_recv().unwrap().is_err());
        assert!(x.live_until.is_none());
    }

    fn scripted(replies: Vec<Reply>) -> impl FnMut(Cmd) -> std::future::Ready<Reply> {
        let mut it = replies.into_iter();
        move |_| std::future::ready(it.next().unwrap_or(Err("none".into())))
    }

    #[test]
    fn the_flag_walk_reads_names_until_the_strap_ends_it() {
        let rec = |i: u8, n: &str| Ok((1, [vec![1, i, 1], n.as_bytes().to_vec(), vec![0]].concat()));
        let w = futures::executor::block_on(walk_flags(scripted(vec![Ok((1, vec![1, 2, 0])), rec(1, "a_flag"), rec(2, "b_flag"), Ok((1, vec![1, 0xFF]))])));
        assert_eq!(w, FlagWalk { names: vec!["a_flag".into(), "b_flag".into()], announced: Some(2), complete: true });
        // No end marker: stops after count + overshoot, complete because the count was met.
        let mut many = vec![Ok((1, vec![1, 1, 0]))];
        many.extend((1..=10).map(|i| rec(i, &format!("f{i}"))));
        let w = futures::executor::block_on(walk_flags(scripted(many)));
        assert_eq!(w.names.len(), 1 + COUNT_OVERSHOOT);
        assert!(w.complete);
        // A silent strap or a malformed record stops it as incomplete.
        let w = futures::executor::block_on(walk_flags(scripted(vec![Ok((1, vec![1, 5, 0])), rec(1, "x"), Ok((1, vec![1, 2, 1, 0]))])));
        assert_eq!((w.names.len(), w.complete), (1, false));
        assert_eq!(futures::executor::block_on(walk_flags(scripted(vec![]))), FlagWalk::default());
    }

    #[test]
    fn durations_are_capped() {
        assert_eq!(clamp_secs(0, MOTION_MIN_S, MOTION_MAX_S), 10);
        assert_eq!(clamp_secs(86_400, MOTION_MIN_S, MOTION_MAX_S), 300);
        assert_eq!(clamp_secs(60, LIVE_MIN_S, LIVE_MAX_S), 60);
    }
}
