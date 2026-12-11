//! NOOP's strap automations, run inside Amara's strap link (only while Amara owns the strap).
//!
//! - Inactivity buzz (NOOP `SedentaryDetector`, evaluated after each history offload, like NOOP).
//! - Strap gestures (NOOP `AppModel.handleDoubleTap` / `handleWristChange`): double-tap actions, lock the Mac
//!   when the strap comes off, and (Amara) lock when the strap walks out of range.
//! - Wrist alerts: `notif.masterEnabled` gates every buzz Amara sends on its own (NOOP's master switch).
//! - Lucid dream cues (NOOP `LucidDreamController` around the ported `LucidDreamRemDetector`).
//! - Smart wake window (NOOP Android `SleepWindowWatcher` + `SmartAlarmScheduler`).
//!
//! `Auto` is pure: it gets settings, clock and evidence passed in and returns [`Out`]s that `sync.rs` performs.
//! The global wrappers at the bottom read files and the clock. Nothing here touches the strap directly.
use super::lucid::{self, Evidence, LucidConfig, LucidState, Observation, RemDetector};
use super::protocol::{self as p, Cmd};
use super::sedentary::{self, Grav, SedentaryConfig, SedentaryState};
use chrono::TimeZone;
use serde::Serialize;
use serde_json::{Map, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub const WRIST_ON: u8 = 9;
pub const WRIST_OFF: u8 = 10;
pub const DOUBLE_TAP: u8 = 14;
/// NOOP fires a gesture only when the strap's own event time is within 45 s of now (old replays are ignored).
pub const LIVE_GESTURE_WINDOW_S: i64 = 45;
/// NOOP de-dupes double-taps by event time (last 32) and debounces 1.2 s.
const TAP_MEMORY: usize = 32;
const TAP_DEBOUNCE_MS: i64 = 1200;
/// Two locks are never closer than this.
const LOCK_MIN_GAP_S: i64 = 30;
/// Out of range: the link must stay down this long (Amara's reconnect takes about 35-50 s when nearby).
pub const WALK_AWAY_GRACE_S: u64 = 75;
const LUCID_EVERY_S: i64 = 5;
const EVIDENCE_EVERY_S: i64 = 60;
/// Live heart-rate lease while Lucid or the wake window needs it; renewed with 30 s to spare.
const LEASE_S: i64 = 60;
const KEEP_AWAKE_S: i64 = 900;
/// Scoring after each offload: fewer days while Lucid is watching, so fresh stages arrive quickly.
pub const LUCID_SCORE_DAYS: u32 = 2;
/// NOOP's Lucid cue on a WHOOP 4.0: preset 2, one loop ("whoop4-preset-2-one-loop").
pub const LUCID_PATTERN: &str = "whoop4-preset-2-one-loop";

// ── Settings (NOOP's own keys in noop-settings.json) ──

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum TapAction {
    #[default]
    None,
    LockScreen,
    BuzzBack,
    MarkMoment,
    HapticClock,
}

impl TapAction {
    /// NOOP `DoubleTapAction` raw values. Actions Amara doesn't do (sleep mark, Shortcuts) read as none.
    pub fn from_key(s: &str) -> Self {
        match s {
            "lockScreen" => Self::LockScreen,
            "buzzBack" => Self::BuzzBack,
            "markMoment" => Self::MarkMoment,
            "hapticClock" => Self::HapticClock,
            _ => Self::None,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::None => "nothing",
            Self::LockScreen => "locked the Mac",
            Self::BuzzBack => "buzzed back",
            Self::MarkMoment => "marked a moment",
            Self::HapticClock => "buzzed the time",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    /// `notif.masterEnabled`: NOOP's master switch for buzzes the app sends on its own.
    pub wrist_alerts: bool,
    pub sed: SedentaryConfig,
    pub double_tap: TapAction,
    pub lock_on_wrist_off: bool,
    pub lock_on_walk_away: bool,
    pub lucid: LucidConfig,
    pub lucid_keep_awake: bool,
    pub lucid_logging: bool,
    pub clock_24h: bool,
}

impl Default for Settings {
    fn default() -> Self {
        settings_from(&Map::new())
    }
}

pub fn settings_from(m: &Map<String, Value>) -> Settings {
    let b = |k: &str, d: bool| m.get(k).and_then(Value::as_bool).unwrap_or(d);
    let i = |k: &str, d: i64| m.get(k).and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64))).unwrap_or(d);
    let master = b("notif.masterEnabled", false);
    let sed = SedentaryConfig {
        enabled: b("inactivity.enabled", false),
        notifications_master_on: master,
        threshold_minutes: i("inactivity.thresholdMinutes", sedentary::DEFAULT_THRESHOLD_MINUTES).clamp(15, 240),
        re_nudge_minutes: i("inactivity.reNudgeMinutes", sedentary::DEFAULT_RE_NUDGE_MINUTES).clamp(5, 240),
        buzz_loops: i("inactivity.buzzLoops", i64::from(sedentary::DEFAULT_BUZZ_LOOPS)).clamp(1, 5) as u8,
        active_hours_enabled: b("inactivity.activeHoursEnabled", true),
        active_start_min: i("inactivity.activeStartMinutes", sedentary::DEFAULT_ACTIVE_START_MIN).clamp(0, 1439),
        active_end_min: i("inactivity.activeEndMinutes", sedentary::DEFAULT_ACTIVE_END_MIN).clamp(0, 1439),
        quiet_hours_enabled: b("notif.quietHoursEnabled", false),
        quiet_start_min: i("notif.quietStartMinutes", sedentary::DEFAULT_QUIET_START_MIN).clamp(0, 1439),
        quiet_end_min: i("notif.quietEndMinutes", sedentary::DEFAULT_QUIET_END_MIN).clamp(0, 1439),
        only_when_worn: b("notif.onlyWhenWorn", true),
        ..Default::default()
    };
    let lucid = LucidConfig {
        enabled: b("lucidDream.enabled", false),
        monitoring_delay_s: i("lucidDream.monitoringDelayMinutes", 270).clamp(60, 600) * 60,
        stable_rem_s: i("lucidDream.stableREMMinutes", 5).clamp(1, 20) * 60,
        max_cues_per_episode: i("lucidDream.maxCuesPerEpisode", 2).clamp(1, 4),
        cue_delay_s: i("lucidDream.cueDelaySeconds", 60).clamp(30, 300),
        stop_on_arousal: b("lucidDream.stopOnArousal", true),
        ..Default::default()
    };
    let clock = m.get("clockFormatPreference").and_then(Value::as_str).unwrap_or("");
    Settings {
        wrist_alerts: master,
        sed,
        double_tap: TapAction::from_key(m.get("behavior.doubleTapAction").and_then(Value::as_str).unwrap_or("")),
        lock_on_wrist_off: b("behavior.autoLockOnWristOff", false),
        lock_on_walk_away: b("behavior.lockOnWalkAway", false),
        lucid,
        lucid_keep_awake: b("lucidDream.keepMacAwake", false),
        lucid_logging: b("lucidDream.loggingEnabled", true),
        clock_24h: clock.contains("24"),
    }
}

// ── Haptic Clock (NOOP `HapticClock`, the double-tap "buzz the time") ──

pub const CLOCK_LONG_MS: u64 = 550;
pub const CLOCK_SHORT_MS: u64 = 200;
const CLOCK_INTRA_GAP_MS: u64 = 450;
const CLOCK_GROUP_GAP_MS: u64 = 900;
const CLOCK_BLOCK_GAP_MS: u64 = 1500;

/// (duration, gap) per pulse; start-to-start spacing is duration + gap. The last pulse has no gap.
pub fn clock_pulses(hour: u32, minute: u32, is24h: bool) -> Vec<(u64, u64)> {
    let h24 = hour.min(23);
    let m = minute.min(59);
    let h = if is24h { h24 } else if h24 % 12 == 0 { 12 } else { h24 % 12 };
    let mut out: Vec<(u64, u64)> = Vec::new();
    let group = |out: &mut Vec<(u64, u64)>, n: u32, d: u64| (0..n).for_each(|_| out.push((d, CLOCK_INTRA_GAP_MS)));
    let close = |out: &mut Vec<(u64, u64)>, g: u64| {
        if let Some(l) = out.last_mut() {
            l.1 = l.1.max(g);
        }
    };
    group(&mut out, h / 10, CLOCK_LONG_MS);
    close(&mut out, CLOCK_GROUP_GAP_MS);
    group(&mut out, h % 10, CLOCK_SHORT_MS);
    close(&mut out, CLOCK_BLOCK_GAP_MS);
    group(&mut out, m / 10, CLOCK_LONG_MS);
    close(&mut out, CLOCK_GROUP_GAP_MS);
    group(&mut out, m % 10, CLOCK_SHORT_MS);
    if let Some(l) = out.last_mut() {
        l.1 = 0;
    }
    out
}

// ── Smart wake (NOOP Android `SleepWindowWatcher`) ──

pub const WAKE_RISE_BPM: i64 = 6;
pub const WAKE_MIN_SAMPLES: i64 = 30;
pub const WAKE_TROUGH_CEILING: i64 = 90;
pub const WAKE_WINDOW_MIN: i64 = 5;
pub const WAKE_WINDOW_MAX: i64 = 60;

/// NOOP Android `SleepWindowWatcher`, line for line: fires once when heart rate is `rise` bpm over the
/// window's trough (lighter sleep), after enough readings. Readings over the ceiling never set the trough.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WakeWatcher {
    pub trough: Option<i64>,
    pub samples: i64,
    pub fired: bool,
}

impl WakeWatcher {
    pub fn reset(&mut self) {
        *self = Self::default();
    }
    pub fn should_wake(&mut self, bpm: i64) -> bool {
        if bpm <= 0 {
            return false;
        }
        self.samples += 1;
        if bpm <= WAKE_TROUGH_CEILING && self.trough.is_none_or(|t| bpm < t) {
            self.trough = Some(bpm);
        }
        if self.fired || self.samples < WAKE_MIN_SAMPLES {
            return false;
        }
        let Some(t) = self.trough else { return false };
        if bpm >= t + WAKE_RISE_BPM && bpm > t {
            self.fired = true;
            return true;
        }
        false
    }
}

/// NOOP `SmartAlarmScheduler`: window clamped to 5-60 min; it only ever moves the wake earlier.
pub fn wake_window(deadline: i64, window_min: i64) -> (i64, i64) {
    (deadline - window_min.clamp(WAKE_WINDOW_MIN, WAKE_WINDOW_MAX) * 60, deadline)
}

// ── Runtime ──

/// What `sync.rs` performs for an automation, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    Send(Cmd, Vec<u8>),
    /// Keep live heart rate on until this unix second.
    Live(i64),
    /// Pull new history now (Lucid's 5-minute refresh, NOOP `shouldRequestSync`).
    SyncNow,
    Lock(&'static str),
    HapticClock { hour: u32, minute: u32, is24h: bool },
    /// Bank a double-tap moment at the strap's event time.
    Moment(i64),
    LucidLog(Value),
    KeepAwake,
    Log(String),
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AutomationStatus {
    /// The strap link is up (Amara owns the strap and is connected).
    pub running: bool,
    pub worn: Option<bool>,
    pub wrist_alerts: bool,
    pub last_inactivity_buzz_at: Option<i64>,
    pub last_inactivity_minutes: Option<i64>,
    pub last_tap_at: Option<i64>,
    pub last_tap_action: Option<String>,
    pub last_wrist: Option<String>,
    pub last_wrist_at: Option<i64>,
    pub last_lock_at: Option<i64>,
    pub last_lock_reason: Option<String>,
    pub lucid_state: String,
    pub lucid_status: String,
    pub lucid_last_cue_at: Option<i64>,
    pub wake_from: Option<i64>,
    pub wake_by: Option<i64>,
    pub wake_samples: i64,
    pub wake_trough: Option<i64>,
    pub wake_fired_at: Option<i64>,
    pub keeping_awake: bool,
}

#[derive(Debug, Default)]
pub struct Auto {
    pub settings: Settings,
    /// (deadline, window minutes) of the armed smart alarm.
    pub alarm: Option<(i64, i64)>,
    pub connected: bool,
    pub worn: Option<bool>,
    taps_seen: Vec<i64>,
    last_tap_ms: i64,
    last_lock_at: Option<i64>,
    pub sed_state: SedentaryState,
    det: RemDetector,
    evidence: Option<Evidence>,
    evidence_at: Option<i64>,
    lucid_at: i64,
    last_sync_request: Option<i64>,
    hr: Option<(i64, i64)>,
    last_lucid_state: Option<LucidState>,
    keep_awake_at: Option<i64>,
    wake: WakeWatcher,
    wake_open: Option<(i64, i64)>,
    lease_until: i64,
    pub status: AutomationStatus,
}

fn ts_iso(t: i64) -> Value {
    chrono::DateTime::from_timestamp(t, 0).map(|d| Value::String(d.format("%Y-%m-%dT%H:%M:%SZ").to_string())).unwrap_or(Value::Null)
}

impl Auto {
    pub fn new(settings: Settings) -> Self {
        let mut a = Self { settings, ..Default::default() };
        a.status.lucid_state = LucidState::Disabled.raw().into();
        a.status.lucid_status = "Lucid Mode: off".into();
        a
    }

    fn worn(&self) -> bool {
        self.worn.unwrap_or(true)
    }

    fn lock(&mut self, reason: &'static str, now: i64) -> Option<Out> {
        if self.last_lock_at.is_some_and(|t| now - t < LOCK_MIN_GAP_S) {
            return None;
        }
        self.last_lock_at = Some(now);
        self.status.last_lock_at = Some(now);
        self.status.last_lock_reason = Some(reason.into());
        Some(Out::Lock(reason))
    }

    pub fn link_up(&mut self, now: i64) {
        self.connected = true;
        self.status.running = true;
        let _ = now;
    }

    /// The link ended. Returns true when an out-of-range lock should be armed (then confirmed after the grace).
    pub fn link_down(&mut self, now: i64, disconnected: bool) -> bool {
        let was_worn = self.worn();
        self.connected = false;
        self.status.running = false;
        self.hr = None;
        self.lease_until = 0;
        // Let the detector see the drop now (NOOP keeps an episode closed across a reconnect once it cued).
        if self.settings.lucid.enabled {
            let _ = self.lucid_eval(now, lucid::NIGHT_END_HOUR);
        }
        disconnected && was_worn && self.settings.lock_on_walk_away
    }

    /// A strap event (kind from byte 6, strap time from offset 8).
    pub fn on_event(&mut self, kind: u8, event_ts: Option<i64>, now_ms: i64) -> Vec<Out> {
        let now = now_ms.div_euclid(1000);
        if !matches!(kind, WRIST_ON | WRIST_OFF | DOUBLE_TAP) {
            return vec![];
        }
        // NOOP: no usable strap time → not live → ignored (fail closed).
        let Some(ts) = event_ts.filter(|t| *t > 0) else { return vec![] };
        if (now - ts).abs() > LIVE_GESTURE_WINDOW_S {
            return vec![];
        }
        let mut out = Vec::new();
        match kind {
            WRIST_ON | WRIST_OFF => {
                let on = kind == WRIST_ON;
                if self.worn == Some(on) {
                    return out;
                }
                self.worn = Some(on);
                self.status.worn = Some(on);
                self.status.last_wrist = Some(if on { "on" } else { "off" }.into());
                self.status.last_wrist_at = Some(ts);
                if !on {
                    self.hr = None;
                    if self.settings.lock_on_wrist_off {
                        out.extend(self.lock("strap off", now));
                    }
                }
            }
            _ => {
                if self.taps_seen.contains(&ts) || now_ms - self.last_tap_ms < TAP_DEBOUNCE_MS {
                    return out;
                }
                self.taps_seen.push(ts);
                if self.taps_seen.len() > TAP_MEMORY {
                    self.taps_seen.remove(0);
                }
                self.last_tap_ms = now_ms;
                let act = self.settings.double_tap;
                self.status.last_tap_at = Some(ts);
                self.status.last_tap_action = Some(act.label().into());
                match act {
                    TapAction::None => {}
                    TapAction::LockScreen => out.extend(self.lock("double-tap", now)),
                    TapAction::BuzzBack => out.push(Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(1))),
                    TapAction::MarkMoment => {
                        out.push(Out::Moment(ts));
                        out.push(Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(1)));
                    }
                    TapAction::HapticClock => {
                        let off = local_offset_s(now);
                        let mins = (now + off).rem_euclid(86_400) / 60;
                        out.push(Out::HapticClock { hour: (mins / 60) as u32, minute: (mins % 60) as u32, is24h: self.settings.clock_24h });
                    }
                }
            }
        }
        out
    }

    /// One live heart-rate reading (also the smart-wake feed while inside the window).
    pub fn on_realtime(&mut self, bpm: i64, at: i64) -> Vec<Out> {
        self.hr = Some((bpm, at));
        let Some((from, by)) = self.wake_open else { return vec![] };
        if at < from || at >= by || !self.wake.should_wake(bpm) {
            self.status.wake_samples = self.wake.samples;
            self.status.wake_trough = self.wake.trough;
            return vec![];
        }
        self.status.wake_samples = self.wake.samples;
        self.status.wake_trough = self.wake.trough;
        self.status.wake_fired_at = Some(at);
        vec![
            Out::Log(format!("smart wake: HR {bpm} vs trough {} after {} readings", self.wake.trough.unwrap_or(0), self.wake.samples)),
            Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(3)),
            Out::Send(Cmd::RunAlarm, vec![0x01]),
        ]
    }

    /// After a history offload: NOOP evaluates inactivity on the fresh gravity.
    pub fn on_history(&mut self, gravity: &[Grav], now: i64) -> Vec<Out> {
        let c = &self.settings.sed;
        if !c.enabled {
            return vec![];
        }
        let d = sedentary::evaluate(gravity, self.sed_state.clone(), c, self.worn(), now, local_offset_s(now));
        self.sed_state = d.next_state;
        if !d.should_buzz {
            return vec![];
        }
        self.status.last_inactivity_buzz_at = Some(now);
        self.status.last_inactivity_minutes = d.bout.map(|b| b.minutes());
        vec![Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(d.buzz_loops))]
    }

    fn evidence_age(&self, now: i64) -> Option<i64> {
        self.evidence.as_ref().map(|e| now - e.stage_observed_at)
    }

    fn lucid_eval(&mut self, now: i64, hour: u32) -> Vec<Out> {
        let ev = self.evidence.clone();
        let hr = self.hr.filter(|(_, at)| now - at <= lucid::MAX_HEART_RATE_AGE && *at <= now);
        let o = Observation {
            now,
            session_id: ev.as_ref().map(|e| e.session_id.clone()),
            sleep_onset: ev.as_ref().map(|e| e.sleep_onset),
            stage: ev.as_ref().map(|e| e.stage.clone()),
            stage_started_at: ev.as_ref().map(|e| e.stage_started_at),
            stage_observed_at: ev.as_ref().map(|e| e.stage_observed_at),
            heart_rate: hr.map(|h| h.0),
            heart_rate_observed_at: hr.map(|h| h.1),
            movement: ev.as_ref().map(|e| e.movement),
            movement_observed_at: ev.as_ref().map(|e| e.movement_observed_at),
            significant_movement: ev.as_ref().is_some_and(|e| e.significant_movement),
            connected: self.connected,
            encrypted_bond: self.connected,
            worn: self.worn(),
        };
        let hr_before = self.det.heart_rate_before_cue;
        let d = self.det.evaluate(&o, &self.settings.lucid);
        let mut out = Vec::new();
        let log = self.settings.lucid_logging;
        let base = |event: &str| {
            let mut m = Map::new();
            m.insert("timestamp".into(), ts_iso(now));
            m.insert("event".into(), event.into());
            m.insert("enabled".into(), true.into());
            if let Some(s) = &o.session_id {
                m.insert("sleepSessionID".into(), s.clone().into());
            }
            if let Some(t) = o.sleep_onset {
                m.insert("sleepOnset".into(), ts_iso(t));
                m.insert("monitoringStart".into(), ts_iso(t + self.settings.lucid.monitoring_delay_s.max(0)));
            }
            m
        };
        if self.last_lucid_state != Some(d.state) {
            if log && self.last_lucid_state.is_some() {
                let mut m = base("state_changed");
                m.insert("supportingState".into(), d.state.raw().into());
                if let Some(r) = &d.stop_reason {
                    m.insert("stopReason".into(), r.clone().into());
                }
                out.push(Out::LucidLog(Value::Object(m)));
            }
            if d.probable_arousal && log {
                let mut m = base("probable_arousal");
                m.insert("probableArousal".into(), true.into());
                if let Some(r) = &d.stop_reason {
                    m.insert("stopReason".into(), r.clone().into());
                }
                out.push(Out::LucidLog(Value::Object(m)));
            }
            self.last_lucid_state = Some(d.state);
        }
        if d.should_cue {
            out.push(Out::Send(Cmd::RunHapticsPattern, vec![p::BUZZ_PATTERN, 1, 0, 0, 0]));
            out.push(Out::Log(lucid::cue_title(d.cue_number.unwrap_or(1), self.settings.lucid.max_cues())));
            self.status.lucid_last_cue_at = Some(now);
            if log {
                let mut m = base("cue_sent");
                m.insert("vibrationTimestamp".into(), ts_iso(now));
                m.insert("selectedHapticPattern".into(), LUCID_PATTERN.into());
                if let Some(n) = d.cue_number {
                    m.insert("cueNumber".into(), n.into());
                }
                if let Some(t) = self.det.suspected_rem_at {
                    m.insert("suspectedREMOnset".into(), ts_iso(t));
                }
                if let Some(t) = self.det.stable_rem_at {
                    m.insert("stableREMTime".into(), ts_iso(t));
                }
                if let Some(h) = self.det.heart_rate_before_cue.or(hr_before) {
                    m.insert("heartRateBeforeCue".into(), h.into());
                }
                if let Some(mv) = self.det.movement_before_cue {
                    m.insert("movementBeforeCue".into(), mv.into());
                }
                m.insert("sleepStageBeforeCue".into(), "rem".into());
                out.push(Out::LucidLog(Value::Object(m)));
            }
        }
        // NOOP refresh policy: ask the strap for new history every 5 min while sleeping and watching.
        let sleeping = lucid::sleeping_now(d.state, hour, self.evidence_age(now));
        if self.connected && lucid::should_request_sync(d.state, self.last_sync_request, now, sleeping) {
            self.last_sync_request = Some(now);
            out.push(Out::SyncNow);
        }
        self.status.lucid_state = d.state.raw().into();
        self.status.lucid_status = d.status;
        out
    }

    /// Once a second from the link. `evidence` is called at most once a minute (it reads the store).
    pub fn tick(&mut self, now: i64, hour: u32, evidence: impl FnOnce() -> Option<Evidence>) -> Vec<Out> {
        let mut out = Vec::new();
        // Lucid
        if self.settings.lucid.enabled {
            if self.evidence_at.is_none_or(|t| now - t >= EVIDENCE_EVERY_S) {
                self.evidence = evidence();
                self.evidence_at = Some(now);
            }
            if now - self.lucid_at >= LUCID_EVERY_S {
                self.lucid_at = now;
                out.extend(self.lucid_eval(now, hour));
            }
        } else if self.det.current() != LucidState::Disabled || self.status.lucid_state != LucidState::Disabled.raw() {
            self.det.reset();
            self.last_lucid_state = None;
            self.status.lucid_state = LucidState::Disabled.raw().into();
            self.status.lucid_status = "Lucid Mode: off".into();
        }
        let state = self.det.current();
        let age = self.evidence_age(now);
        let lucid_live = self.settings.lucid.enabled && lucid::watching(state) && lucid::sleeping_now(state, hour, age);
        // Keep the Mac awake overnight (NOOP `shouldHoldMacAwake`; `caffeinate -i`, renewed while needed).
        let hold = lucid::should_hold_awake(self.settings.lucid.enabled, self.settings.lucid_keep_awake, state, hour, age);
        self.status.keeping_awake = hold;
        if hold && self.keep_awake_at.is_none_or(|t| now - t >= KEEP_AWAKE_S - 120) {
            self.keep_awake_at = Some(now);
            out.push(Out::KeepAwake);
        }
        // Smart wake window
        let window = self.alarm.map(|(at, w)| wake_window(at, w));
        match (window, self.wake_open) {
            (Some((from, by)), open) if now >= from && now < by => {
                if open != Some((from, by)) {
                    self.wake.reset();
                    self.wake_open = Some((from, by));
                    self.status.wake_fired_at = None;
                    out.push(Out::Log(format!("smart wake: window open, deadline in {} min", (by - now) / 60)));
                }
            }
            (_, Some(_)) => {
                out.push(Out::Log(format!(
                    "smart wake: window ended, detector {} from {} readings",
                    if self.wake.fired { "fired" } else { "never fired (the strap's own alarm wakes you at the deadline)" },
                    self.wake.samples
                )));
                self.wake_open = None;
            }
            _ => {}
        }
        self.status.wake_from = window.map(|w| w.0);
        self.status.wake_by = window.map(|w| w.1);
        let wake_live = self.wake_open.is_some() && !self.wake.fired;
        // Live heart rate while either needs it.
        if self.connected && (lucid_live || wake_live) && self.lease_until - now < 30 {
            self.lease_until = now + LEASE_S;
            out.push(Out::Live(self.lease_until));
        }
        out
    }

    /// Fewer days to score while Lucid needs fresh stages: only while he is asleep (the night window
    /// or fresh stage evidence). Taisun 2026-12-10: Lucid stayed MONITORING on the night's stale
    /// evidence into midday, every sync scored 2 days, and a 2-day pass has no baseline, so it wrote
    /// "calibrating" (no recovery) over today and yesterday.
    pub fn score_days(&self, default_days: u32, now: i64, local_hour: u32) -> u32 {
        let state = self.det.current();
        // Taisun 2026-12-11: the night window (19:00-11:00) alone kept passes short after he woke (07:22, 07:57),
        // blanking recovery each time. Short only while the stage evidence says he is asleep right now.
        let _ = local_hour;
        let asleep = self.evidence_age(now).is_some_and(|a| a <= lucid::FRESH_EVIDENCE_S);
        if self.settings.lucid.enabled && lucid::watching(state) && asleep {
            LUCID_SCORE_DAYS
        } else {
            default_days
        }
    }
}

pub fn local_offset_s(now: i64) -> i64 {
    chrono::Local.timestamp_opt(now, 0).single().map(|d| i64::from(d.offset().local_minus_utc())).unwrap_or(9 * 3600)
}

pub fn local_hour(now: i64) -> u32 {
    ((now + local_offset_s(now)).rem_euclid(86_400) / 3600) as u32
}

// ── Global runtime (one across reconnects, like NOOP's long-lived controllers) ──

static AUTO: Mutex<Option<Auto>> = Mutex::new(None);
static LINK_GEN: AtomicU64 = AtomicU64::new(0);
static SETTINGS_AT: Mutex<i64> = Mutex::new(0);
const SETTINGS_EVERY_S: i64 = 10;
const STATE_FILE: &str = "strap-automation-state.json";
const LUCID_LOG: &str = "lucid_dream_events.jsonl";

pub(crate) fn load_settings() -> Settings {
    let path = super::score::health_dir().join("noop-settings.json");
    std::fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .map(|m| settings_from(&m))
        .unwrap_or_default()
}

fn load_sed_state() -> SedentaryState {
    std::fs::read_to_string(super::score::health_dir().join(STATE_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("inactivity").cloned())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn save_sed_state(s: &SedentaryState) {
    let v = serde_json::json!({ "inactivity": s });
    let _ = std::fs::write(super::score::health_dir().join(STATE_FILE), v.to_string());
}

fn with<R>(f: impl FnOnce(&mut Auto) -> R) -> R {
    let mut g = AUTO.lock().unwrap_or_else(|e| e.into_inner());
    let a = g.get_or_insert_with(|| {
        let mut a = Auto::new(load_settings());
        a.sed_state = load_sed_state();
        a
    });
    f(a)
}

fn refresh(now: i64) {
    let mut at = SETTINGS_AT.lock().unwrap_or_else(|e| e.into_inner());
    if now - *at < SETTINGS_EVERY_S {
        return;
    }
    *at = now;
    drop(at);
    let s = load_settings();
    let alarm = super::strap::armed_smart_alarm(now);
    with(|a| {
        a.status.wrist_alerts = s.wrist_alerts;
        a.settings = s;
        a.alarm = alarm;
    });
}

pub(crate) fn link_up(now: i64) {
    LINK_GEN.fetch_add(1, Ordering::SeqCst);
    *SETTINGS_AT.lock().unwrap_or_else(|e| e.into_inner()) = 0;
    refresh(now);
    with(|a| a.link_up(now));
}

/// The link ended. With "lock when out of range" on and the strap worn, the Mac locks if the strap hasn't
/// reconnected within the grace (a drop while you sit at the desk reconnects first and locks nothing).
pub(crate) fn link_down(now: i64, disconnected: bool) {
    let arm = with(|a| a.link_down(now, disconnected));
    if !arm {
        return;
    }
    let gen = LINK_GEN.load(Ordering::SeqCst);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(WALK_AWAY_GRACE_S));
        let still = LINK_GEN.load(Ordering::SeqCst) == gen && super::sync::amara_owns_now();
        if still && load_settings().lock_on_walk_away {
            let t = chrono::Utc::now().timestamp();
            if let Some(Out::Lock(r)) = with(|a| a.lock("out of range", t)) {
                lock_mac(r);
            }
        }
    });
}

pub(crate) fn event(kind: u8, event_ts: Option<i64>) -> Vec<Out> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    refresh(now_ms / 1000);
    with(|a| a.on_event(kind, event_ts, now_ms))
}

/// True when the strap automations asked for a buzz (decision 0089: each one Amara starts is explained).
pub(crate) fn buzzes(outs: &[Out]) -> bool {
    outs.iter().any(|o| matches!(o, Out::Send(Cmd::RunHapticsPattern, _)))
}

pub(crate) fn realtime(bpm: i64, at: i64) -> Vec<Out> {
    let out = with(|a| a.on_realtime(bpm, at));
    if buzzes(&out) {
        crate::commands::amara_alerts::buzz(crate::commands::amara_alerts::smart_wake(at));
    }
    out
}

pub(crate) fn history_complete(conn: &rusqlite::Connection, device_id: &str, now: i64) -> Vec<Out> {
    refresh(now);
    if !with(|a| a.settings.sed.enabled) {
        return vec![];
    }
    let gravity = read_gravity(conn, device_id, now - sedentary::LOOKBACK_S, now);
    let (out, state, minutes) = with(|a| (a.on_history(&gravity, now), a.sed_state.clone(), a.status.last_inactivity_minutes));
    save_sed_state(&state);
    if buzzes(&out) {
        crate::commands::amara_alerts::buzz(crate::commands::amara_alerts::inactivity(minutes));
    }
    out
}

pub(crate) fn tick(conn: &rusqlite::Connection, now: i64) -> Vec<Out> {
    refresh(now);
    let out = with(|a| a.tick(now, local_hour(now), || lucid::latest_evidence(conn, now)));
    if buzzes(&out) {
        // The only buzz a tick asks for is a Lucid cue; its title rides along as a log line.
        let title = out.iter().find_map(|o| match o { Out::Log(m) if m.starts_with("Lucid cue") => Some(m.clone()), _ => None }).unwrap_or_else(|| "a cue".into());
        crate::commands::amara_alerts::buzz(crate::commands::amara_alerts::lucid_cue(&title));
    }
    out
}

pub(crate) fn score_days(default_days: u32) -> u32 {
    let now = chrono::Utc::now().timestamp();
    with(|a| a.score_days(default_days, now, local_hour(now)))
}

pub(crate) fn read_gravity(conn: &rusqlite::Connection, device_id: &str, from: i64, to: i64) -> Vec<Grav> {
    let Ok(mut st) = conn.prepare("SELECT ts, x, y, z FROM gravitySample WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 ORDER BY ts") else { return vec![] };
    st.query_map(rusqlite::params![device_id, from, to], |r| Ok(Grav { ts: r.get(0)?, x: r.get(1)?, y: r.get(2)?, z: r.get(3)? }))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// A double-tap moment, banked beside the strap's other events.
pub(crate) fn bank_moment(conn: &rusqlite::Connection, device_id: &str, ts: i64) {
    let _ = conn.execute("INSERT OR IGNORE INTO event (deviceId, ts, kind, payloadJSON) VALUES (?1, ?2, 'moment', '{}')", rusqlite::params![device_id, ts]);
}

/// Appends one NOOP-shape line to Amara's Lucid log (append only). The first write starts from NOOP's
/// own log so the history Amara already shows carries on.
pub(crate) fn append_lucid(entry: &Value) {
    use std::io::Write;
    let path = super::score::health_dir().join(LUCID_LOG);
    if !path.exists() {
        if let Some(h) = dirs::home_dir() {
            for d in ["com.noopapp.noop.lucid-preview", "com.noopapp.noop"] {
                let src = h.join("Library/Application Support").join(d).join(LUCID_LOG);
                if src.is_file() {
                    let _ = std::fs::copy(&src, &path);
                    break;
                }
            }
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{entry}");
    }
}

/// `caffeinate -i -t 900`: idle sleep is held off 15 min at a time while Lucid needs the Mac awake.
pub(crate) fn keep_awake() {
    if let Ok(mut child) = std::process::Command::new("/usr/bin/caffeinate").args(["-i", "-t", &KEEP_AWAKE_S.to_string()]).spawn() {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

/// Locks the Mac the way NOOP does (`MacActions.lockScreen`): the login framework's
/// `SACLockScreenImmediate`, loaded at run time. A plain user call: no entitlement, no privileges.
/// Falls back to sleeping the display, which locks when "Require password" is set to immediately.
pub(crate) fn lock_mac(reason: &str) {
    super::super::unified_log::log_line("strap_automations", super::super::unified_log::Level::Info, &format!("locking the Mac ({reason})"));
    if !lock_via_login_framework() {
        let _ = std::process::Command::new("/usr/bin/pmset").arg("displaysleepnow").status();
    }
}

#[cfg(target_os = "macos")]
fn lock_via_login_framework() -> bool {
    // SAFETY: dlopen/dlsym on a system framework path; the symbol is a no-argument C function.
    unsafe {
        let h = libc::dlopen(c"/System/Library/PrivateFrameworks/login.framework/login".as_ptr(), libc::RTLD_NOW);
        if h.is_null() {
            return false;
        }
        let sym = libc::dlsym(h, c"SACLockScreenImmediate".as_ptr());
        let ok = !sym.is_null();
        if ok {
            let f: extern "C" fn() -> i32 = std::mem::transmute(sym);
            f();
        }
        libc::dlclose(h);
        ok
    }
}

#[cfg(not(target_os = "macos"))]
fn lock_via_login_framework() -> bool {
    false
}

/// Starts Haptic Clock: one preset-2 buzz per pulse, spaced like NOOP.
pub(crate) fn haptic_clock(hour: u32, minute: u32, is24h: bool) {
    let pulses = clock_pulses(hour, minute, is24h);
    tauri::async_runtime::spawn(async move {
        for (d, g) in pulses {
            if super::strap::fire_cmds(vec![(Cmd::RunHapticsPattern, p::haptic_payload(1))]).is_err() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(d + g)).await;
        }
    });
}

/// One wrist buzz for a health notice Amara just showed, when wrist alerts are on and the strap is linked.
/// True when the buzz went to the strap.
pub(crate) fn wrist_alert() -> bool {
    load_settings().wrist_alerts && super::strap::fire_cmds(vec![(Cmd::RunHapticsPattern, p::haptic_payload(2))]).is_ok()
}

/// What the strap automations are doing now.
#[tauri::command]
#[specta::specta]
pub async fn strap_automation_status() -> AutomationStatus {
    let now = chrono::Utc::now().timestamp();
    refresh(now);
    with(|a| {
        let mut s = a.status.clone();
        s.wrist_alerts = a.settings.wrist_alerts;
        if !a.settings.lucid.enabled {
            s.lucid_state = LucidState::Disabled.raw().into();
            s.lucid_status = "Lucid Mode: off".into();
        }
        s
    })
}

/// NOOP's "Test haptic cue": one Lucid cue now, logged as `manual_test_sent`.
#[tauri::command]
#[specta::specta]
pub async fn whoop_lucid_test_cue() -> Result<String, String> {
    super::strap::fire_cmds(vec![(Cmd::RunHapticsPattern, vec![p::BUZZ_PATTERN, 1, 0, 0, 0])])?;
    let now = chrono::Utc::now().timestamp();
    if load_settings().lucid_logging {
        append_lucid(&serde_json::json!({
            "timestamp": ts_iso(now), "event": "manual_test_sent", "enabled": true,
            "vibrationTimestamp": ts_iso(now), "selectedHapticPattern": LUCID_PATTERN,
        }));
    }
    Ok("Sent one cue to the strap.".into())
}

#[cfg(test)]
mod tests {

    #[test]
    fn only_a_haptic_send_counts_as_a_buzz_to_explain() {
        // Decision 0089: smart wake, the move nudge and Lucid cues are explained; a lone alarm or log is not a buzz.
        assert!(buzzes(&[Out::Log("x".into()), Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(1))]));
        assert!(!buzzes(&[Out::Send(Cmd::RunAlarm, vec![1]), Out::Log("smart wake".into())]));
        assert!(!buzzes(&[]));
    }
    use super::*;

    const T0: i64 = 1_796_778_000; // 2026-12-09 10:00 JST
    fn s(pairs: &[(&str, Value)]) -> Settings {
        let mut m = Map::new();
        for (k, v) in pairs {
            m.insert((*k).into(), v.clone());
        }
        settings_from(&m)
    }
    fn auto(settings: Settings) -> Auto {
        let mut a = Auto::new(settings);
        a.link_up(T0);
        a
    }

    #[test]
    fn settings_read_noops_keys_with_defaults_and_ranges() {
        let d = Settings::default();
        assert!(!d.wrist_alerts && !d.sed.enabled && !d.lucid.enabled && !d.lock_on_wrist_off && !d.lock_on_walk_away);
        assert_eq!(d.double_tap, TapAction::None);
        let t = s(&[
            ("notif.masterEnabled", true.into()),
            ("inactivity.enabled", true.into()),
            ("inactivity.activeEndMinutes", 1080.into()),
            ("inactivity.thresholdMinutes", 5.into()),
            ("behavior.doubleTapAction", "lockScreen".into()),
            ("behavior.autoLockOnWristOff", true.into()),
            ("lucidDream.enabled", true.into()),
            ("lucidDream.monitoringDelayMinutes", 270.0.into()),
            ("clockFormatPreference", "24h".into()),
        ]);
        assert!(t.wrist_alerts && t.sed.enabled && t.sed.notifications_master_on && t.lock_on_wrist_off && t.lucid.enabled && t.clock_24h);
        assert_eq!(t.sed.active_end_min, 1080);
        assert_eq!(t.sed.threshold_minutes, 15, "clamped to NOOP's range");
        assert_eq!(t.double_tap, TapAction::LockScreen);
        assert_eq!(t.lucid.monitoring_delay_s, 270 * 60);
        assert_eq!(TapAction::from_key("sleepMark"), TapAction::None, "actions Amara doesn't do read as none");
    }

    #[test]
    fn gestures_fire_only_when_live_and_once() {
        let mut a = auto(s(&[("behavior.doubleTapAction", "buzzBack".into())]));
        let ms = T0 * 1000;
        assert!(a.on_event(DOUBLE_TAP, Some(T0 - 60), ms).is_empty(), "an old replay is ignored");
        assert!(a.on_event(DOUBLE_TAP, None, ms).is_empty(), "no strap time: ignored");
        assert_eq!(a.on_event(DOUBLE_TAP, Some(T0 - 2), ms), vec![Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(1))]);
        assert!(a.on_event(DOUBLE_TAP, Some(T0 - 2), ms + 5000).is_empty(), "same event time: de-duped");
        assert!(a.on_event(DOUBLE_TAP, Some(T0), ms + 500).is_empty(), "debounced 1.2 s");
        assert_eq!(a.on_event(DOUBLE_TAP, Some(T0 + 2), ms + 2000).len(), 1);
        assert_eq!(a.status.last_tap_action.as_deref(), Some("buzzed back"));
        assert!(a.on_event(46, Some(T0), ms + 9000).is_empty(), "other events do nothing");
    }

    #[test]
    fn double_tap_actions() {
        let ms = T0 * 1000;
        let mut a = auto(s(&[("behavior.doubleTapAction", "markMoment".into())]));
        assert_eq!(a.on_event(DOUBLE_TAP, Some(T0), ms), vec![Out::Moment(T0), Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(1))]);
        let mut a = auto(s(&[("behavior.doubleTapAction", "lockScreen".into())]));
        assert_eq!(a.on_event(DOUBLE_TAP, Some(T0), ms), vec![Out::Lock("double-tap")]);
        assert!(a.on_event(DOUBLE_TAP, Some(T0 + 5), ms + 5000).is_empty(), "locks are 30 s apart at least");
        let mut a = auto(s(&[("behavior.doubleTapAction", "hapticClock".into())]));
        assert!(matches!(a.on_event(DOUBLE_TAP, Some(T0), ms)[..], [Out::HapticClock { .. }]));
        let mut a = auto(Settings::default());
        assert!(a.on_event(DOUBLE_TAP, Some(T0), ms).is_empty(), "none: nothing happens");
    }

    #[test]
    fn strap_off_locks_only_when_asked() {
        let ms = T0 * 1000;
        let mut a = auto(Settings::default());
        assert!(a.on_event(WRIST_OFF, Some(T0), ms).is_empty());
        assert_eq!(a.status.worn, Some(false));
        let mut a = auto(s(&[("behavior.autoLockOnWristOff", true.into())]));
        assert_eq!(a.on_event(WRIST_OFF, Some(T0), ms), vec![Out::Lock("strap off")]);
        assert!(a.on_event(WRIST_OFF, Some(T0 + 40), ms + 40_000).is_empty(), "already off");
        assert!(a.on_event(WRIST_ON, Some(T0 + 50), ms + 50_000).is_empty());
        assert_eq!(a.on_event(WRIST_OFF, Some(T0 + 60), ms + 60_000), vec![Out::Lock("strap off")]);
    }

    #[test]
    fn out_of_range_lock_needs_the_setting_a_worn_strap_and_a_real_disconnect() {
        let mut a = auto(Settings::default());
        assert!(!a.link_down(T0, true));
        let on = s(&[("behavior.lockOnWalkAway", true.into())]);
        let mut a = auto(on.clone());
        assert!(a.link_down(T0, true));
        let mut a = auto(on.clone());
        assert!(!a.link_down(T0, false), "a handback or quiet link isn't walking away");
        let mut a = auto(on);
        a.on_event(WRIST_OFF, Some(T0), T0 * 1000);
        assert!(!a.link_down(T0 + 1, true), "strap already off the wrist");
    }

    #[test]
    fn haptic_clock_matches_noop() {
        // 10:42 in 12 h: 1 long, 0 short | 4 long, 2 short.
        let p = clock_pulses(10, 42, false);
        assert_eq!(p.len(), 1 + 4 + 2);
        assert_eq!(p[0], (CLOCK_LONG_MS, CLOCK_BLOCK_GAP_MS), "no hour units: the block gap follows the tens");
        assert_eq!(p[4], (CLOCK_LONG_MS, CLOCK_GROUP_GAP_MS));
        assert_eq!(*p.last().unwrap(), (CLOCK_SHORT_MS, 0));
        assert_eq!(clock_pulses(0, 5, false).len(), 1 + 2 + 5, "midnight reads 12");
        assert_eq!(clock_pulses(13, 0, true).len(), 1 + 3);
    }

    #[test]
    fn wake_watcher_fires_once_on_a_rise_above_the_trough() {
        let mut w = WakeWatcher::default();
        assert!(!w.should_wake(70), "too few readings");
        for _ in 0..28 {
            assert!(!w.should_wake(52));
        }
        assert!(!w.should_wake(57), "30 readings, 5 over the trough");
        assert!(w.should_wake(58), "6 bpm over the 52 trough");
        assert!(!w.should_wake(80), "fires once");
        assert_eq!(w.samples, 32);
        let mut hot = WakeWatcher::default();
        (0..40).for_each(|_| {
            hot.should_wake(95);
        });
        assert_eq!(hot.trough, None, "readings over 90 never set the trough");
        assert!(!hot.should_wake(110));
        assert_eq!(wake_window(T0, 30), (T0 - 1800, T0));
        assert_eq!(wake_window(T0, 2), (T0 - 300, T0), "clamped to 5-60");
        assert_eq!(wake_window(T0, 600), (T0 - 3600, T0));
    }

    #[test]
    fn smart_wake_leases_live_hr_in_the_window_and_buzzes_once() {
        let mut a = auto(Settings::default());
        let deadline = T0 + 3600;
        a.alarm = Some((deadline, 30));
        assert!(a.tick(T0, 10, || None).is_empty(), "before the window nothing runs");
        let from = deadline - 1800;
        let out = a.tick(from, 10, || None);
        assert!(out.contains(&Out::Live(from + LEASE_S)), "{out:?}");
        assert!(!a.tick(from + 10, 10, || None).iter().any(|o| matches!(o, Out::Live(_))), "lease still fresh");
        assert!(a.tick(from + 31, 10, || None).contains(&Out::Live(from + 31 + LEASE_S)));
        for i in 0..30 {
            assert!(a.on_realtime(54, from + 40 + i).is_empty());
        }
        let fire = a.on_realtime(61, from + 80);
        assert!(fire.contains(&Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(3))) && fire.contains(&Out::Send(Cmd::RunAlarm, vec![1])));
        assert_eq!(a.status.wake_fired_at, Some(from + 80));
        assert!(a.on_realtime(70, from + 81).is_empty());
        assert!(!a.tick(from + 200, 10, || None).iter().any(|o| matches!(o, Out::Live(_))), "no more lease once fired");
        assert!(a.tick(deadline, 10, || None).iter().any(|o| matches!(o, Out::Log(_))), "window closes with a line");
        assert!(a.on_realtime(54, deadline + 1).is_empty());
    }

    #[test]
    fn inactivity_buzzes_with_the_set_loops() {
        let mut a = auto(s(&[
            ("inactivity.enabled", true.into()),
            ("notif.masterEnabled", true.into()),
            ("inactivity.activeHoursEnabled", false.into()),
            ("inactivity.buzzLoops", 3.into()),
        ]));
        let now = T0 + 3 * 3600;
        // Two hours dead still, ending just now.
        let g: Vec<Grav> = (0..(2 * 3600 / 60)).map(|i| Grav { ts: now - 2 * 3600 + i * 60, x: 0.0, y: 0.0, z: 1.0 }).collect();
        assert_eq!(a.on_history(&g, now), vec![Out::Send(Cmd::RunHapticsPattern, p::haptic_payload(3))]);
        assert!(a.status.last_inactivity_buzz_at.is_some());
        assert!(a.on_history(&g, now + 60).is_empty(), "the same bout doesn't buzz twice");
        let mut off = auto(s(&[("inactivity.enabled", true.into())]));
        assert!(off.on_history(&g, now).is_empty(), "the wrist-alert master is off");
    }

    fn rem_evidence(now: i64, onset: i64, rem_from: i64) -> Evidence {
        Evidence {
            session_id: "S".into(),
            sleep_onset: onset,
            stage: "rem".into(),
            stage_started_at: rem_from,
            stage_observed_at: now,
            movement: 0.0,
            movement_observed_at: now,
            significant_movement: false,
        }
    }

    #[test]
    fn lucid_cues_after_steady_rem_and_logs_noop_lines() {
        let mut a = auto(s(&[("lucidDream.enabled", true.into())]));
        let onset = T0;
        let rem_from = onset + 5 * 3600;
        let mut cue_at = None;
        let mut lines = Vec::new();
        let mut syncs = 0;
        let mut t = rem_from;
        while t < rem_from + 20 * 60 {
            a.on_realtime(56, t);
            let out = a.tick(t, 3, || Some(rem_evidence(t, onset, rem_from)));
            for o in &out {
                match o {
                    Out::Send(Cmd::RunHapticsPattern, pl) if cue_at.is_none() => {
                        assert_eq!(pl, &vec![2, 1, 0, 0, 0]);
                        cue_at = Some(t);
                    }
                    Out::LucidLog(v) => lines.push(v.clone()),
                    Out::SyncNow => syncs += 1,
                    _ => {}
                }
            }
            t += 1;
        }
        let at = cue_at.expect("a cue after 5 min of steady REM");
        assert!(at >= rem_from + 5 * 60, "not before steady REM: {}", at - rem_from);
        let cue = lines.iter().find(|l| l["event"] == "cue_sent").expect("cue logged");
        assert_eq!(cue["sleepSessionID"], "S");
        assert_eq!(cue["cueNumber"], 1);
        assert_eq!(cue["selectedHapticPattern"], LUCID_PATTERN);
        assert!(syncs >= 2, "asks for new history every 5 min while watching");
        assert_eq!(a.score_days(21, t, 3), LUCID_SCORE_DAYS);
        // Taisun 2026-12-10: still "watching" at midday on the night's stale evidence. The pass must
        // be the full window, or it has no baseline and blanks today's recovery.
        assert!(lucid::watching(a.det.current()));
        assert_eq!(a.score_days(21, t + 6 * 3600, 12), 21);
        // Taisun 2026-12-11: awake at 07:57, inside the night window, evidence 31 min old: full pass.
        assert_eq!(a.score_days(21, t + lucid::FRESH_EVIDENCE_S + 60, 7), 21);
    }

    #[test]
    fn lucid_off_does_nothing_and_never_holds_the_mac() {
        let mut a = auto(Settings::default());
        let out = a.tick(T0, 3, || panic!("no store reads while off"));
        assert!(out.is_empty());
        assert_eq!(a.status.lucid_state, "DISABLED");
        assert_eq!(a.score_days(21, T0, 3), 21);
    }

    #[test]
    fn walk_away_and_link_down_stop_the_lease() {
        let mut a = auto(Settings::default());
        a.alarm = Some((T0 + 600, 30));
        assert!(a.tick(T0, 10, || None).iter().any(|o| matches!(o, Out::Live(_))));
        a.link_down(T0 + 1, true);
        assert!(!a.tick(T0 + 2, 10, || None).iter().any(|o| matches!(o, Out::Live(_))), "no lease without a link");
    }
}
