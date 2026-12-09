//! Lucid dream cues: a faithful port of NOOP's REM-detection engine (`LucidDreamRemDetector.swift` and
//! `LucidDreamPolicies.swift` in `Packages/StrandAnalytics`, plus `LucidDreamController.movementSummary`
//! and `refreshEvidence`; PolyForm Noncommercial 1.0.0, notice in `third-party/noop`).
//!
//! A conservative, causal state machine. It reads the night's scored sleep stages (NOOP's own stager, run
//! by the bundled `noop-score` helper on Amara's store), the per-epoch sleep motion, live heart rate and
//! the link state, and only says "cue now" after stable REM with fresh heart-rate and movement evidence,
//! late enough in the night, with a cue limit, a gap between cues and a stop on any sign of waking. It never
//! talks to the strap itself: the session loop sends the buzz when `should_cue` is true.

use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LucidState {
    Disabled,
    WaitingForSleep,
    EarlySleep,
    Monitoring,
    PossibleRem,
    StableRem,
    CueSent,
    ObservingResponse,
    Cooldown,
    Aroused,
}

impl LucidState {
    /// NOOP's raw-value spelling, used in the event log and the status.
    pub fn raw(self) -> &'static str {
        match self {
            Self::Disabled => "DISABLED",
            Self::WaitingForSleep => "WAITING_FOR_SLEEP",
            Self::EarlySleep => "EARLY_SLEEP",
            Self::Monitoring => "MONITORING",
            Self::PossibleRem => "POSSIBLE_REM",
            Self::StableRem => "STABLE_REM",
            Self::CueSent => "CUE_SENT",
            Self::ObservingResponse => "OBSERVING_RESPONSE",
            Self::Cooldown => "COOLDOWN",
            Self::Aroused => "AROUSED",
        }
    }
}

/// NOOP `LucidDreamConfig` (seconds), NOOP's defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct LucidConfig {
    pub enabled: bool,
    pub monitoring_delay_s: i64,
    pub stable_rem_s: i64,
    pub max_cues_per_episode: i64,
    pub cue_delay_s: i64,
    pub stop_on_arousal: bool,
    pub max_evidence_age_s: i64,
    pub new_episode_gap_s: i64,
}

impl Default for LucidConfig {
    fn default() -> Self {
        Self { enabled: false, monitoring_delay_s: 4 * 3600 + 30 * 60, stable_rem_s: 5 * 60, max_cues_per_episode: 2, cue_delay_s: 60, stop_on_arousal: true, max_evidence_age_s: 8 * 60, new_episode_gap_s: 2 * 60 }
    }
}

impl LucidConfig {
    fn monitoring_delay(&self) -> i64 {
        self.monitoring_delay_s.max(0)
    }
    fn stable_rem(&self) -> i64 {
        self.stable_rem_s.max(30)
    }
    pub fn max_cues(&self) -> i64 {
        self.max_cues_per_episode.clamp(1, 8)
    }
    fn cue_delay(&self) -> i64 {
        self.cue_delay_s.max(30)
    }
    fn max_evidence_age(&self) -> i64 {
        self.max_evidence_age_s.clamp(30, 30 * 60)
    }
    fn new_episode_gap(&self) -> i64 {
        self.new_episode_gap_s.max(60)
    }
}

/// One causal snapshot (NOOP `LucidDreamObservation`). Every sensor time is at or before `now`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Observation {
    pub now: i64,
    pub session_id: Option<String>,
    pub sleep_onset: Option<i64>,
    pub stage: Option<String>,
    pub stage_started_at: Option<i64>,
    pub stage_observed_at: Option<i64>,
    pub heart_rate: Option<i64>,
    pub heart_rate_observed_at: Option<i64>,
    pub movement: Option<f64>,
    pub movement_observed_at: Option<i64>,
    pub significant_movement: bool,
    pub connected: bool,
    pub encrypted_bond: bool,
    pub worn: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Decision {
    pub state: LucidState,
    pub should_cue: bool,
    pub cue_number: Option<i64>,
    pub status: String,
    pub probable_arousal: bool,
    pub stop_reason: Option<String>,
}

/// Heart rate older than this (seconds) is ignored for cue eligibility.
pub const MAX_HEART_RATE_AGE: i64 = 30;

#[derive(Debug, Clone, Default)]
pub struct RemDetector {
    state: Option<LucidState>,
    pub cue_count: i64,
    pub current_session_id: Option<String>,
    pub suspected_rem_at: Option<i64>,
    pub stable_rem_at: Option<i64>,
    pub last_cue_at: Option<i64>,
    pub heart_rate_before_cue: Option<i64>,
    pub movement_before_cue: Option<f64>,
    link_was_ready: bool,
    link_ready_since: Option<i64>,
    non_rem_started_at: Option<i64>,
    awaiting_new_episode: bool,
}

fn dec(state: LucidState, status: impl Into<String>) -> Decision {
    Decision { state, should_cue: false, cue_number: None, status: status.into(), probable_arousal: false, stop_reason: None }
}
fn dec_stop(state: LucidState, status: impl Into<String>, reason: &str) -> Decision {
    Decision { stop_reason: Some(reason.into()), ..dec(state, status) }
}

fn mmss(s: i64) -> String {
    format!("{:02}:{:02}", s / 60, s % 60)
}

impl RemDetector {
    pub fn current(&self) -> LucidState {
        self.state.unwrap_or(LucidState::Disabled)
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// Fail closed after a cue could not be sent: no retry until a real non-REM gap starts a new episode.
    #[allow(dead_code)] // NOOP API kept for parity: Amara ends the link on a failed write, which closes the episode.
    pub fn suppress_current_episode(&mut self) {
        self.awaiting_new_episode = true;
        self.state = Some(LucidState::Aroused);
    }

    fn fresh_heart_rate(o: &Observation) -> Option<i64> {
        let (hr, at) = (o.heart_rate?, o.heart_rate_observed_at?);
        (at <= o.now && o.now - at <= MAX_HEART_RATE_AGE).then_some(hr)
    }

    fn post_cue_heart_rate_arousal(&self, current: Option<i64>) -> bool {
        let (Some(base), Some(cur)) = (self.heart_rate_before_cue, current) else { return false };
        if self.cue_count == 0 {
            return false;
        }
        cur >= (base + 12).max((base as f64 * 1.18).ceil() as i64)
    }

    fn clear_session_runtime(&mut self, keeping_link: bool) {
        self.clear_episode_runtime();
        self.current_session_id = None;
        if !keeping_link {
            self.link_ready_since = None;
        }
    }

    fn clear_episode_runtime(&mut self) {
        self.cue_count = 0;
        self.suspected_rem_at = None;
        self.stable_rem_at = None;
        self.last_cue_at = None;
        self.heart_rate_before_cue = None;
        self.movement_before_cue = None;
        self.non_rem_started_at = None;
        self.awaiting_new_episode = false;
    }

    fn stage_start(o: &Observation, fallback: i64) -> i64 {
        match o.stage_started_at {
            Some(s) if s <= fallback => s,
            _ => fallback,
        }
    }

    fn set(&mut self, s: LucidState) {
        self.state = Some(s);
    }

    /// NOOP `evaluate`, line for line.
    pub fn evaluate(&mut self, o: &Observation, c: &LucidConfig) -> Decision {
        use LucidState::*;
        let now = o.now;
        if !c.enabled {
            self.reset();
            return dec(Disabled, "Lucid Mode: off");
        }

        let link_ready = o.connected && o.encrypted_bond && o.worn;
        if !link_ready {
            if self.link_was_ready {
                if self.cue_count > 0 {
                    // A dropped link after a cue makes the response unknowable: keep the episode guard.
                    self.suspected_rem_at = None;
                    self.stable_rem_at = None;
                    self.awaiting_new_episode = true;
                } else {
                    self.clear_session_runtime(false);
                }
            }
            self.link_was_ready = false;
            self.link_ready_since = None;
            let reason = if !o.connected {
                "strap disconnected"
            } else if !o.encrypted_bond {
                "secure strap channel unavailable"
            } else {
                "strap not worn"
            };
            self.set(WaitingForSleep);
            return dec_stop(WaitingForSleep, format!("Lucid Mode: waiting ({reason})"), reason);
        }

        // Launch and every reconnect begin a new safety hold.
        if !self.link_was_ready {
            self.link_was_ready = true;
            self.link_ready_since = Some(now);
            if self.cue_count == 0 {
                self.clear_session_runtime(true);
            }
        }

        let (Some(session_id), Some(sleep_onset)) = (o.session_id.clone(), o.sleep_onset.filter(|s| *s <= now)) else {
            if self.cue_count > 0 {
                self.suspected_rem_at = None;
                self.stable_rem_at = None;
                self.awaiting_new_episode = true;
            } else {
                self.clear_session_runtime(true);
            }
            self.set(WaitingForSleep);
            return dec(WaitingForSleep, "Lucid Mode: waiting for sleep");
        };

        if self.current_session_id.as_deref() != Some(session_id.as_str()) {
            self.clear_episode_runtime();
            self.current_session_id = Some(session_id.clone());
        }

        let monitoring_start = sleep_onset + c.monitoring_delay();
        if now < monitoring_start {
            self.set(EarlySleep);
            return dec(EarlySleep, format!("Lucid Mode: early sleep ({}m remaining)", (monitoring_start - now).max(0) / 60));
        }

        let stage_ok = match (&o.stage, o.stage_observed_at) {
            (Some(_), Some(at)) => at >= sleep_onset && at <= now && now - at <= c.max_evidence_age(),
            _ => false,
        };
        if !stage_ok {
            self.suspected_rem_at = None;
            self.stable_rem_at = None;
            self.set(Monitoring);
            return dec_stop(Monitoring, "Lucid Mode: monitoring; stage evidence missing or stale", "stage evidence missing or stale");
        }
        let stage = o.stage.clone().unwrap_or_default().to_lowercase();
        let stage_observed_at = o.stage_observed_at.unwrap_or(now);

        // Arousal: the stager says awake, significant movement, or a post-cue heart-rate rise.
        let awake_stage = stage == "wake" || stage == "awake";
        let hr_arousal = c.stop_on_arousal && self.post_cue_heart_rate_arousal(o.heart_rate);
        let move_arousal = c.stop_on_arousal && o.significant_movement;
        if awake_stage || move_arousal || hr_arousal {
            self.suspected_rem_at = None;
            self.stable_rem_at = None;
            self.awaiting_new_episode = true;
            if awake_stage {
                if self.non_rem_started_at.is_none() {
                    self.non_rem_started_at = Some(Self::stage_start(o, stage_observed_at));
                }
            } else {
                self.non_rem_started_at = Some(stage_observed_at);
            }
            self.set(Aroused);
            let reason = if awake_stage {
                "awake stage"
            } else if move_arousal {
                "significant movement"
            } else {
                "heart-rate rise"
            };
            return Decision { probable_arousal: true, ..dec_stop(Aroused, format!("Cue suppressed: probable arousal ({reason})"), reason) };
        }

        if stage != "rem" {
            self.suspected_rem_at = None;
            self.stable_rem_at = None;
            if self.non_rem_started_at.is_none() {
                self.non_rem_started_at = Some(Self::stage_start(o, stage_observed_at));
            }
            if self.non_rem_started_at.is_some_and(|gap| stage_observed_at - gap >= c.new_episode_gap()) {
                self.clear_episode_runtime();
                self.current_session_id = Some(session_id.clone());
            }
            self.set(Monitoring);
            return dec(Monitoring, format!("Lucid Mode: monitoring ({stage})"));
        }

        let evidence_start = Self::stage_start(o, stage_observed_at);
        if self.awaiting_new_episode && self.non_rem_started_at.is_some_and(|gap| evidence_start - gap >= c.new_episode_gap()) {
            self.clear_episode_runtime();
            self.current_session_id = Some(session_id.clone());
        }
        self.non_rem_started_at = None;
        if self.awaiting_new_episode {
            let held = if self.current() == Aroused { Aroused } else { CueSent };
            self.set(held);
            return dec_stop(held, "Lucid Mode: waiting for a new REM episode", "cueing complete for this REM episode");
        }

        let safety_start = monitoring_start.max(self.link_ready_since.unwrap_or(now));
        let candidate_start = evidence_start.max(safety_start);
        if self.suspected_rem_at.is_none() {
            self.suspected_rem_at = Some(candidate_start);
        }
        let stable_for = (stage_observed_at - self.suspected_rem_at.unwrap_or(candidate_start)).max(0);
        if stable_for < c.stable_rem() {
            self.set(PossibleRem);
            return dec(PossibleRem, format!("Stable REM {} / {}", mmss(stable_for), mmss(c.stable_rem())));
        }
        if self.stable_rem_at.is_none() {
            self.stable_rem_at = Some(self.suspected_rem_at.unwrap_or(candidate_start) + c.stable_rem());
        }
        self.set(StableRem);

        // A cue needs every stream: stage, fresh heart rate (≤ 30 s) and fresh movement.
        let fresh_hr = Self::fresh_heart_rate(o);
        let movement_ok = matches!((o.movement, o.movement_observed_at), (Some(_), Some(at)) if at <= now && now - at <= c.max_evidence_age());
        if !movement_ok || fresh_hr.is_none() {
            return dec_stop(StableRem, "Stable REM confirmed; cue withheld (sensor evidence incomplete)", "required HR or movement stream missing");
        }
        let movement = o.movement.unwrap_or(0.0);
        let movement_at = o.movement_observed_at.unwrap_or(now);

        if self.cue_count > 0 {
            if self.cue_count >= c.max_cues() {
                self.awaiting_new_episode = true;
                self.set(CueSent);
                return dec_stop(CueSent, "Lucid Mode: cue limit reached", "maximum cues reached");
            }
            let Some(last) = self.last_cue_at else {
                self.awaiting_new_episode = true;
                self.set(Aroused);
                return dec_stop(Aroused, "Lucid Mode: invalid cue state; stopped", "invalid state");
            };
            let elapsed = now - last;
            if elapsed < c.cue_delay() {
                self.set(Cooldown);
                return dec(Cooldown, format!("Lucid Mode: cooldown ({}s remaining)", c.cue_delay() - elapsed));
            }
            // The second cue needs evidence collected after the first.
            if c.stop_on_arousal && (stage_observed_at <= last || movement_at <= last) {
                self.set(ObservingResponse);
                return dec_stop(ObservingResponse, "Lucid Mode: observing response; awaiting fresh movement", "fresh post-cue evidence unavailable");
            }
        }

        self.cue_count += 1;
        self.last_cue_at = Some(now);
        self.heart_rate_before_cue = fresh_hr;
        self.movement_before_cue = Some(movement);
        self.set(CueSent);
        if self.cue_count >= c.max_cues() {
            self.awaiting_new_episode = true;
        }
        Decision { state: CueSent, should_cue: true, cue_number: Some(self.cue_count), status: format!("Cue {} eligible", self.cue_count), probable_arousal: false, stop_reason: None }
    }
}

// ── Policies (NOOP LucidDreamPolicies.swift) ──

/// Local hours treated as night: 19:00 → 11:00.
pub const NIGHT_START_HOUR: u32 = 19;
pub const NIGHT_END_HOUR: u32 = 11;
pub const FRESH_EVIDENCE_S: i64 = 30 * 60;
pub const REFRESH_INTERVAL_S: i64 = 5 * 60;

fn sleep_states() -> HashSet<LucidState> {
    use LucidState::*;
    [EarlySleep, Monitoring, PossibleRem, StableRem, CueSent, ObservingResponse, Cooldown, Aroused].into_iter().collect()
}
fn watch_states() -> HashSet<LucidState> {
    use LucidState::*;
    [Monitoring, PossibleRem, StableRem, CueSent, ObservingResponse, Cooldown, Aroused].into_iter().collect()
}

/// NOOP `LucidDreamKeepAwakePolicy.shouldHold`: keep the Mac awake overnight so the strap link holds.
pub fn should_hold_awake(enabled: bool, keep_awake: bool, state: LucidState, local_hour: u32, evidence_age_s: Option<i64>) -> bool {
    if !enabled || !keep_awake {
        return false;
    }
    if local_hour >= NIGHT_START_HOUR || local_hour < NIGHT_END_HOUR {
        return true;
    }
    sleep_states().contains(&state) && evidence_age_s.is_some_and(|a| a <= FRESH_EVIDENCE_S)
}

/// The night window or fresh stage evidence (the keep-awake rule without its opt-out).
pub fn sleeping_now(state: LucidState, local_hour: u32, evidence_age_s: Option<i64>) -> bool {
    should_hold_awake(true, true, state, local_hour, evidence_age_s)
}

/// NOOP `LucidDreamRefreshPolicy.shouldRequestSync`: a fresh history pull every 5 minutes while watching.
pub fn should_request_sync(state: LucidState, last_request_at: Option<i64>, now: i64, sleeping_now: bool) -> bool {
    if !sleeping_now || !watch_states().contains(&state) {
        return false;
    }
    last_request_at.is_none_or(|l| now - l >= REFRESH_INTERVAL_S)
}

/// Past the monitoring delay, where a cue could become eligible.
pub fn watching(state: LucidState) -> bool {
    watch_states().contains(&state)
}

/// NOOP `LucidDreamCueExplanation.title`.
pub fn cue_title(cue: i64, max: i64) -> String {
    format!("Lucid cue {cue} of {max} sent to your band")
}

/// NOOP `LucidDreamController.movementSummary`: the last four epochs against the median of up to 120 before.
pub fn movement_summary(epochs: &[f64]) -> Option<(f64, bool)> {
    let finite: Vec<f64> = epochs.iter().copied().filter(|v| v.is_finite() && *v >= 0.0).collect();
    if finite.len() < 2 {
        return None;
    }
    let recent = &finite[finite.len().saturating_sub(4)..];
    let current = recent.iter().sum::<f64>() / recent.len() as f64;
    let pool_end = finite.len() - finite.len().min(4);
    let mut pool = finite[pool_end.saturating_sub(120)..pool_end].to_vec();
    pool.sort_by(|a, b| a.total_cmp(b));
    let baseline = if pool.is_empty() { 0.0 } else { pool[pool.len() / 2] };
    // This only suppresses cues; a conservative false positive cannot cause a vibration.
    Some((current, current > 0.15f64.max(baseline * 4.0)))
}

/// NOOP's stager epoch (`SleepStager.epochS`).
pub const EPOCH_S: i64 = 30;

/// The newest stage evidence from the latest scored sleep session (NOOP `refreshEvidence`).
#[derive(Debug, Clone, PartialEq)]
pub struct Evidence {
    pub session_id: String,
    pub sleep_onset: i64,
    pub stage: String,
    pub stage_started_at: i64,
    pub stage_observed_at: i64,
    pub movement: f64,
    pub movement_observed_at: i64,
    pub significant_movement: bool,
}

#[derive(serde::Deserialize)]
struct Seg {
    start: i64,
    end: i64,
    stage: String,
}

/// Evidence from one session row (start, effective start, end, stagesJSON, motionJSON).
pub fn evidence_from(start_ts: i64, effective_start: i64, end_ts: i64, stages_json: &str, motion_json: &str, now: i64) -> Option<Evidence> {
    let segs: Vec<Seg> = serde_json::from_str(stages_json).ok()?;
    let motion: Vec<f64> = serde_json::from_str(motion_json).ok()?;
    if motion.is_empty() {
        return None;
    }
    let cap = end_ts.min(now);
    let latest = segs.into_iter().filter(|s| s.end <= cap && s.end > s.start).max_by_key(|s| s.end)?;
    let (movement, significant) = movement_summary(&motion)?;
    Some(Evidence {
        session_id: start_ts.to_string(),
        sleep_onset: effective_start,
        stage: latest.stage,
        stage_started_at: latest.start,
        stage_observed_at: latest.end,
        movement,
        movement_observed_at: end_ts.min(effective_start + motion.len() as i64 * EPOCH_S),
        significant_movement: significant,
    })
}

/// The latest computed (`*-noop`) sleep session from the last 18 hours, as evidence. Reads only.
pub fn latest_evidence(conn: &rusqlite::Connection, now: i64) -> Option<Evidence> {
    conn.query_row(
        "SELECT startTs, COALESCE(startTsAdjusted, startTs), endTs, stagesJSON, motionJSON FROM sleepSession \
         WHERE deviceId LIKE '%-noop' AND startTs >= ?1 AND startTs <= ?2 AND COALESCE(startTsAdjusted, startTs) <= ?2 \
         AND stagesJSON IS NOT NULL AND motionJSON IS NOT NULL ORDER BY endTs DESC, startTs DESC LIMIT 1",
        rusqlite::params![now - 18 * 3600, now],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)),
    )
    .ok()
    .and_then(|(s, e, end, st, mo)| evidence_from(s, e, end, &st, &mo, now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use LucidState::*;

    fn cfg() -> LucidConfig {
        LucidConfig { enabled: true, ..Default::default() }
    }
    const ONSET: i64 = 1_800_000_000;
    fn obs(now: i64) -> Observation {
        Observation { now, session_id: Some("S".into()), sleep_onset: Some(ONSET), connected: true, encrypted_bond: true, worn: true, ..Default::default() }
    }
    /// REM since `start`, observed at `now`, with fresh HR and movement.
    fn rem(now: i64, start: i64) -> Observation {
        Observation {
            stage: Some("rem".into()),
            stage_started_at: Some(start),
            stage_observed_at: Some(now),
            heart_rate: Some(58),
            heart_rate_observed_at: Some(now - 5),
            movement: Some(0.01),
            movement_observed_at: Some(now),
            ..obs(now)
        }
    }

    #[test]
    fn off_link_and_early_sleep() {
        let mut d = RemDetector::default();
        assert_eq!(d.evaluate(&obs(ONSET), &LucidConfig::default()).state, Disabled);
        let mut o = obs(ONSET + 60);
        o.connected = false;
        let r = d.evaluate(&o, &cfg());
        assert_eq!((r.state, r.stop_reason.as_deref()), (WaitingForSleep, Some("strap disconnected")));
        o.connected = true;
        o.worn = false;
        assert_eq!(d.evaluate(&o, &cfg()).stop_reason.as_deref(), Some("strap not worn"));
        let r = d.evaluate(&obs(ONSET + 3600), &cfg());
        assert_eq!(r.state, EarlySleep);
        assert_eq!(r.status, "Lucid Mode: early sleep (210m remaining)");
        let mut none = obs(ONSET + 3600);
        none.session_id = None;
        assert_eq!(d.evaluate(&none, &cfg()).status, "Lucid Mode: waiting for sleep");
    }

    #[test]
    fn stable_rem_then_two_cues_then_limit() {
        let mut d = RemDetector::default();
        let t = ONSET + 5 * 3600;
        // The first observation starts the link safety hold at t: REM from before still waits 5 min from t.
        let r = d.evaluate(&rem(t, t - 600), &cfg());
        assert_eq!((r.state, r.status.as_str()), (PossibleRem, "Stable REM 00:00 / 05:00"));
        assert_eq!(d.evaluate(&rem(t + 299, t - 600), &cfg()).state, PossibleRem);
        let r = d.evaluate(&rem(t + 300, t - 600), &cfg());
        assert!(r.should_cue);
        assert_eq!((r.state, r.cue_number), (CueSent, Some(1)));
        assert_eq!(d.heart_rate_before_cue, Some(58));
        let r = d.evaluate(&rem(t + 330, t - 600), &cfg());
        assert_eq!((r.state, r.status.as_str()), (Cooldown, "Lucid Mode: cooldown (30s remaining)"));
        let r = d.evaluate(&rem(t + 400, t - 600), &cfg());
        assert!(r.should_cue);
        assert_eq!(r.cue_number, Some(2));
        let r = d.evaluate(&rem(t + 500, t - 600), &cfg());
        assert!(!r.should_cue);
        assert_eq!(r.stop_reason.as_deref(), Some("cueing complete for this REM episode"));
    }

    #[test]
    fn missing_streams_and_stale_evidence_withhold() {
        let mut d = RemDetector::default();
        let t = ONSET + 5 * 3600;
        d.evaluate(&rem(t, t - 600), &cfg());
        let mut o = rem(t + 400, t - 600);
        o.heart_rate_observed_at = Some(t + 400 - 31);
        let r = d.evaluate(&o, &cfg());
        assert_eq!((r.state, r.should_cue), (StableRem, false));
        assert_eq!(r.stop_reason.as_deref(), Some("required HR or movement stream missing"));
        let mut stale = rem(t + 1000, t - 600);
        stale.stage_observed_at = Some(t + 1000 - 9 * 60);
        let r = d.evaluate(&stale, &cfg());
        assert_eq!((r.state, r.stop_reason.as_deref()), (Monitoring, Some("stage evidence missing or stale")));
    }

    #[test]
    fn arousal_stops_cues_until_a_new_episode() {
        let mut d = RemDetector::default();
        let t = ONSET + 5 * 3600;
        d.evaluate(&rem(t, t - 600), &cfg());
        assert!(d.evaluate(&rem(t + 300, t - 600), &cfg()).should_cue);
        // HR 58 → 70 (≥ +12) after the cue: probable arousal.
        let mut up = rem(t + 400, t - 600);
        up.heart_rate = Some(70);
        let r = d.evaluate(&up, &cfg());
        assert!(r.probable_arousal);
        assert_eq!(r.stop_reason.as_deref(), Some("heart-rate rise"));
        assert_eq!(d.evaluate(&rem(t + 500, t + 450), &cfg()).state, Aroused);
        // Three minutes of light sleep, then a new REM episode: cueing starts again after stable REM.
        let mut light = obs(t + 700);
        light.stage = Some("light".into());
        light.stage_started_at = Some(t + 520);
        light.stage_observed_at = Some(t + 700);
        assert_eq!(d.evaluate(&light, &cfg()).state, Monitoring);
        assert_eq!(d.cue_count, 0);
        assert_eq!(d.evaluate(&rem(t + 800, t + 750), &cfg()).state, PossibleRem);
        let r = d.evaluate(&rem(t + 1060, t + 750), &cfg());
        assert!(r.should_cue);
        assert_eq!(r.cue_number, Some(1));
        let mut mv = rem(t + 1200, t + 750);
        mv.significant_movement = true;
        assert_eq!(d.evaluate(&mv, &cfg()).stop_reason.as_deref(), Some("significant movement"));
    }

    #[test]
    fn policies_match_noop() {
        assert!(should_hold_awake(true, true, Disabled, 23, None));
        assert!(should_hold_awake(true, true, Disabled, 3, None));
        assert!(!should_hold_awake(true, true, Monitoring, 14, Some(31 * 60)));
        assert!(should_hold_awake(true, true, Monitoring, 14, Some(10 * 60)));
        assert!(!should_hold_awake(true, false, Monitoring, 23, None));
        assert!(should_request_sync(Monitoring, None, 1000, true));
        assert!(!should_request_sync(Monitoring, Some(800), 1000, true));
        assert!(should_request_sync(Monitoring, Some(700), 1000, true));
        assert!(!should_request_sync(EarlySleep, None, 1000, true));
        assert!(!should_request_sync(Monitoring, None, 1000, false));
        assert_eq!(cue_title(1, 2), "Lucid cue 1 of 2 sent to your band");
    }

    #[test]
    fn movement_and_evidence_from_a_scored_night() {
        assert_eq!(movement_summary(&[0.02; 50]).map(|m| m.1), Some(false));
        let mut stir = vec![0.02; 50];
        stir.extend([0.9, 0.8, 0.7, 0.9]);
        assert_eq!(movement_summary(&stir).map(|m| m.1), Some(true));
        assert!(movement_summary(&[0.1]).is_none());
        let stages = r#"[{"start":1000,"end":4000,"stage":"light"},{"start":4000,"end":5800,"stage":"rem"},{"start":5800,"end":9000,"stage":"wake"}]"#;
        let motion = serde_json::to_string(&vec![0.02; 160]).unwrap();
        let e = evidence_from(1000, 1000, 6000, stages, &motion, 6100).unwrap();
        assert_eq!((e.stage.as_str(), e.stage_started_at, e.stage_observed_at), ("rem", 4000, 5800));
        assert_eq!(e.movement_observed_at, 1000 + 160 * 30);
        assert_eq!(e.session_id, "1000");
        assert!(evidence_from(1000, 1000, 6000, stages, "[]", 6100).is_none());
    }

    #[test]
    fn reads_the_latest_scored_session() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch(r#"CREATE TABLE sleepSession ("deviceId" TEXT NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "stagesJSON" TEXT, "startTsAdjusted" INTEGER, "motionJSON" TEXT, PRIMARY KEY ("deviceId", "startTs"));"#).unwrap();
        let now = 2_000_000_000;
        let st = r#"[{"start":1999990000,"end":1999995000,"stage":"rem"}]"#;
        c.execute("INSERT INTO sleepSession VALUES ('my-whoop-noop', 1999990000, 1999995000, ?1, NULL, '[0.01,0.02,0.01]')", [st]).unwrap();
        c.execute("INSERT INTO sleepSession VALUES ('my-whoop', 1999991000, 1999999000, ?1, NULL, '[0.01,0.02]')", [st]).unwrap();
        assert_eq!(latest_evidence(&c, now).unwrap().session_id, "1999990000");
        assert!(latest_evidence(&c, now + 30 * 3600).is_none());
    }
}
