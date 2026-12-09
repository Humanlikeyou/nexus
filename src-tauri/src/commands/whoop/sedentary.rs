//! The inactivity reminder's pure core: a faithful port of NOOP's `SedentaryDetector`
//! (`Packages/StrandAnalytics/Sources/StrandAnalytics/SedentaryDetector.swift`, with
//! `WorkoutDetector.activitySeries` / `smoothedIntensity`; PolyForm Noncommercial 1.0.0, notice in
//! `third-party/noop`).
//!
//! The WHOOP 4.0 has no step count over Bluetooth, so "sitting too long" is read from the wrist gravity
//! vector in the history offload: the per-sample gravity change is smoothed over four minutes, and any
//! stretch where it stays at or under 0.15 g (no sustained walking) is a sedentary bout. Typing and reaching
//! average out; walking ends the bout. Pure: no I/O and no clock reads; `now` and the zone offset come in.
//! Active and quiet hours are judged on the bout's own local end time (gravity arrives in batches).

/// One gravity sample (unix seconds, g).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Grav {
    pub ts: i64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// A sedentary stretch (unix seconds).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bout {
    pub start: i64,
    pub end: i64,
}

impl Bout {
    pub fn minutes(&self) -> i64 {
        (self.end - self.start) / 60
    }
}

/// The de-dup state carried between offloads (NOOP `SedentaryState`, InactivityPrefs `last*` keys).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SedentaryState {
    pub last_processed_gravity_ts: i64,
    pub last_buzz_at: i64,
    pub last_buzzed_bout_start: i64,
    pub last_buzzed_bout_end: i64,
}

/// NOOP `SedentaryConfig` (InactivityPrefs + the notification gates), NOOP's defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct SedentaryConfig {
    pub enabled: bool,
    /// The wrist-alerts master (`notif.masterEnabled`): off keeps the strap quiet.
    pub notifications_master_on: bool,
    pub move_threshold_g: f64,
    pub threshold_minutes: i64,
    pub smooth_window_s: f64,
    pub re_nudge_minutes: i64,
    pub buzz_loops: u8,
    pub active_hours_enabled: bool,
    pub active_start_min: i64,
    pub active_end_min: i64,
    pub quiet_hours_enabled: bool,
    pub quiet_start_min: i64,
    pub quiet_end_min: i64,
    pub only_when_worn: bool,
}

pub const DEFAULT_MOVE_THRESHOLD_G: f64 = 0.15;
pub const DEFAULT_SMOOTH_WINDOW_S: f64 = 240.0;
/// A gap longer than this ends a bout; also how close to the newest sample a bout must end to be current.
pub const MAX_GAP_S: i64 = 20 * 60;
pub const DEFAULT_THRESHOLD_MINUTES: i64 = 45;
pub const DEFAULT_RE_NUDGE_MINUTES: i64 = 30;
pub const DEFAULT_BUZZ_LOOPS: u8 = 2;
pub const DEFAULT_ACTIVE_START_MIN: i64 = 9 * 60;
pub const DEFAULT_ACTIVE_END_MIN: i64 = 17 * 60;
pub const DEFAULT_QUIET_START_MIN: i64 = 22 * 60;
pub const DEFAULT_QUIET_END_MIN: i64 = 7 * 60;
/// NOOP reads the last four hours of gravity after every offload (`BLEManager.inactivityLookbackSeconds`).
pub const LOOKBACK_S: i64 = 4 * 3600;

impl Default for SedentaryConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            notifications_master_on: false,
            move_threshold_g: DEFAULT_MOVE_THRESHOLD_G,
            threshold_minutes: DEFAULT_THRESHOLD_MINUTES,
            smooth_window_s: DEFAULT_SMOOTH_WINDOW_S,
            re_nudge_minutes: DEFAULT_RE_NUDGE_MINUTES,
            buzz_loops: DEFAULT_BUZZ_LOOPS,
            active_hours_enabled: true,
            active_start_min: DEFAULT_ACTIVE_START_MIN,
            active_end_min: DEFAULT_ACTIVE_END_MIN,
            quiet_hours_enabled: false,
            quiet_start_min: DEFAULT_QUIET_START_MIN,
            quiet_end_min: DEFAULT_QUIET_END_MIN,
            only_when_worn: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct SedentaryDecision {
    pub should_buzz: bool,
    pub buzz_loops: u8,
    pub bout: Option<Bout>,
    pub next_state: SedentaryState,
}

/// NOOP `WorkoutDetector.activitySeries`: per-sample gravity-vector change (the first sample is 0).
pub fn activity_series(gravity: &[Grav]) -> Vec<(i64, f64)> {
    let mut rows = gravity.to_vec();
    rows.sort_by_key(|g| g.ts);
    let mut out = Vec::with_capacity(rows.len());
    for (i, r) in rows.iter().enumerate() {
        let v = if i == 0 {
            0.0
        } else {
            let p = rows[i - 1];
            let (dx, dy, dz) = (r.x - p.x, r.y - p.y, r.z - p.z);
            (dx * dx + dy * dy + dz * dz).sqrt()
        };
        out.push((r.ts, v));
    }
    out
}

/// NOOP `WorkoutDetector.smoothedIntensity`: trailing time-window mean (window in seconds).
pub fn smoothed_intensity(motion: &[(i64, f64)], window_s: f64) -> Vec<f64> {
    let val = |v: f64| if v.is_finite() { v } else { 0.0 };
    let mut out = Vec::with_capacity(motion.len());
    let mut lo = 0usize;
    let mut running = 0.0;
    for i in 0..motion.len() {
        running += val(motion[i].1);
        while (motion[i].0 - motion[lo].0) as f64 > window_s {
            running -= val(motion[lo].1);
            lo += 1;
        }
        out.push(running / (i - lo + 1) as f64);
    }
    out
}

/// NOOP `detectSedentaryBouts`.
pub fn detect_bouts(gravity: &[Grav], move_threshold_g: f64, min_minutes: i64, smooth_window_s: f64) -> Vec<Bout> {
    if gravity.len() < 2 {
        return vec![];
    }
    let motion = activity_series(gravity);
    let smoothed = smoothed_intensity(&motion, smooth_window_s);
    let ts: Vec<i64> = motion.iter().map(|m| m.0).collect();
    let min_s = min_minutes * 60;
    let mut out = Vec::new();
    let mut run_start: Option<usize> = None;
    let close = |run_start: &mut Option<usize>, end_idx: Option<usize>, out: &mut Vec<Bout>| {
        if let (Some(s), Some(e)) = (*run_start, end_idx) {
            if s <= e && ts[e] - ts[s] >= min_s {
                out.push(Bout { start: ts[s], end: ts[e] });
            }
        }
        *run_start = None;
    };
    for i in 0..ts.len() {
        if i > 0 && ts[i] - ts[i - 1] > MAX_GAP_S {
            close(&mut run_start, Some(i - 1), &mut out);
        }
        if smoothed[i] > move_threshold_g {
            close(&mut run_start, i.checked_sub(1), &mut out);
        } else if run_start.is_none() {
            run_start = Some(i);
        }
    }
    close(&mut run_start, ts.len().checked_sub(1), &mut out);
    out
}

/// Local minute of day for a unix second, `tz_offset_s` east of UTC.
pub fn local_minute_of_day(epoch: i64, tz_offset_s: i64) -> i64 {
    (epoch + tz_offset_s).rem_euclid(86_400) / 60
}

/// Is `minute` inside `[start, end)`, the window allowed to cross midnight?
pub fn window_contains(minute: i64, start: i64, end: i64) -> bool {
    if start <= end {
        minute >= start && minute < end
    } else {
        minute >= start || minute < end
    }
}

/// NOOP `mayBuzz`: master, quiet hours, worn and active hours, judged on the bout's local end time.
pub fn may_buzz(c: &SedentaryConfig, worn: bool, bout_end: i64, tz_offset_s: i64) -> bool {
    if !c.enabled || !c.notifications_master_on {
        return false;
    }
    let m = local_minute_of_day(bout_end, tz_offset_s);
    if c.quiet_hours_enabled && window_contains(m, c.quiet_start_min, c.quiet_end_min) {
        return false;
    }
    if c.only_when_worn && !worn {
        return false;
    }
    if c.active_hours_enabled && !window_contains(m, c.active_start_min, c.active_end_min) {
        return false;
    }
    true
}

/// NOOP `SedentaryDetector.evaluate`: run once per finished offload over the recent gravity window.
pub fn evaluate(gravity: &[Grav], state: SedentaryState, c: &SedentaryConfig, worn: bool, now: i64, tz_offset_s: i64) -> SedentaryDecision {
    let no = |next: SedentaryState, bout: Option<Bout>| SedentaryDecision { should_buzz: false, buzz_loops: c.buzz_loops, bout, next_state: next };
    if !c.enabled {
        return no(state, None);
    }
    let Some(newest) = gravity.iter().map(|g| g.ts).max() else { return no(state, None) };
    if newest <= state.last_processed_gravity_ts {
        return no(state, None);
    }
    let mut next = state;
    next.last_processed_gravity_ts = newest;
    let bouts = detect_bouts(gravity, c.move_threshold_g, c.threshold_minutes, c.smooth_window_s);
    let Some(bout) = bouts.into_iter().max_by_key(|b| b.end) else { return no(next, None) };
    if newest - bout.end > MAX_GAP_S {
        return no(next, Some(bout));
    }
    if !may_buzz(c, worn, bout.end, tz_offset_s) {
        return no(next, Some(bout));
    }
    let continues = bout.start <= state.last_buzzed_bout_end;
    let should = state.last_buzz_at == 0 || !continues || now - state.last_buzz_at >= c.re_nudge_minutes * 60;
    if !should {
        return no(next, Some(bout));
    }
    next.last_buzz_at = now;
    next.last_buzzed_bout_start = bout.start;
    next.last_buzzed_bout_end = bout.end;
    SedentaryDecision { should_buzz: true, buzz_loops: c.buzz_loops, bout: Some(bout), next_state: next }
}

#[cfg(test)]
mod tests {
    use super::*;

    const JST: i64 = 9 * 3600;
    // 2026-12-09 10:00 JST.
    const T0: i64 = 1_796_778_000;

    /// Still wrist, one sample a minute, from `start` for `minutes`, with tiny desk jitter.
    fn still(start: i64, minutes: i64) -> Vec<Grav> {
        (0..=minutes).map(|i| Grav { ts: start + i * 60, x: 0.0, y: if i % 2 == 0 { 0.02 } else { 0.0 }, z: 1.0 }).collect()
    }
    /// Walking: big swings every 10 s.
    fn walking(start: i64, minutes: i64) -> Vec<Grav> {
        (0..minutes * 6).map(|i| Grav { ts: start + i * 10, x: if i % 2 == 0 { 0.5 } else { -0.5 }, y: 0.0, z: 1.0 }).collect()
    }
    fn on() -> SedentaryConfig {
        SedentaryConfig { enabled: true, notifications_master_on: true, ..Default::default() }
    }

    #[test]
    fn activity_and_smoothing_match_noop() {
        let g = [Grav { ts: 0, x: 0.0, y: 0.0, z: 1.0 }, Grav { ts: 10, x: 0.3, y: 0.4, z: 1.0 }, Grav { ts: 20, x: 0.3, y: 0.4, z: 1.0 }];
        let a = activity_series(&g);
        assert_eq!(a, vec![(0, 0.0), (10, 0.5), (20, 0.0)]);
        let s = smoothed_intensity(&a, 10.0);
        assert_eq!(s, vec![0.0, 0.25, 0.25]);
    }

    #[test]
    fn a_long_still_stretch_is_a_bout_and_walking_ends_it() {
        let mut g = still(T0, 60);
        g.extend(walking(T0 + 61 * 60, 10));
        let b = detect_bouts(&g, DEFAULT_MOVE_THRESHOLD_G, 45, DEFAULT_SMOOTH_WINDOW_S);
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].start, T0);
        assert!(b[0].minutes() >= 60);
        assert!(detect_bouts(&still(T0, 30), DEFAULT_MOVE_THRESHOLD_G, 45, DEFAULT_SMOOTH_WINDOW_S).is_empty());
        // A data gap longer than 20 minutes splits a still stretch.
        let mut gap = still(T0, 30);
        gap.extend(still(T0 + 60 * 60, 30));
        assert!(detect_bouts(&gap, DEFAULT_MOVE_THRESHOLD_G, 45, DEFAULT_SMOOTH_WINDOW_S).is_empty());
    }

    #[test]
    fn buzzes_once_then_re_nudges_on_cadence() {
        let g = still(T0, 50);
        let d = evaluate(&g, SedentaryState::default(), &on(), true, T0 + 50 * 60, JST);
        assert!(d.should_buzz);
        assert_eq!(d.buzz_loops, 2);
        assert_eq!(d.next_state.last_buzz_at, T0 + 50 * 60);
        // Same offload replayed: nothing new, no buzz.
        assert!(!evaluate(&g, d.next_state, &on(), true, T0 + 51 * 60, JST).should_buzz);
        // Still seated 20 min later: under the 30 min re-nudge, no buzz.
        let mid = evaluate(&still(T0, 70), d.next_state, &on(), true, T0 + 70 * 60, JST);
        assert!(!mid.should_buzz);
        // 31 min after the first buzz, still seated: re-nudge.
        assert!(evaluate(&still(T0, 82), mid.next_state, &on(), true, T0 + 81 * 60, JST).should_buzz);
    }

    #[test]
    fn gates_master_worn_active_and_quiet_hours() {
        let g = still(T0, 50);
        let now = T0 + 50 * 60;
        let fresh = SedentaryState::default();
        assert!(!evaluate(&g, fresh, &SedentaryConfig { notifications_master_on: false, ..on() }, true, now, JST).should_buzz);
        assert!(!evaluate(&g, fresh, &on(), false, now, JST).should_buzz);
        assert!(evaluate(&g, fresh, &SedentaryConfig { only_when_worn: false, ..on() }, false, now, JST).should_buzz);
        // Bout ending 22:50 JST: outside 09–17 active hours, inside 22–07 quiet hours.
        let late = still(T0 + 12 * 3600, 50);
        assert!(!evaluate(&late, fresh, &on(), true, now + 12 * 3600, JST).should_buzz);
        let quiet = SedentaryConfig { active_hours_enabled: false, quiet_hours_enabled: true, ..on() };
        assert!(!evaluate(&late, fresh, &quiet, true, now + 12 * 3600, JST).should_buzz);
        // A bout that ended long before the newest sample isn't current.
        let mut old = still(T0, 50);
        old.extend(walking(T0 + 51 * 60, 30));
        assert!(!evaluate(&old, fresh, &on(), true, T0 + 81 * 60, JST).should_buzz);
        assert!(!evaluate(&g, fresh, &SedentaryConfig { enabled: false, ..on() }, true, now, JST).should_buzz);
    }

    #[test]
    fn window_wraps_midnight() {
        assert!(window_contains(23 * 60, 22 * 60, 7 * 60));
        assert!(window_contains(60, 22 * 60, 7 * 60));
        assert!(!window_contains(12 * 60, 22 * 60, 7 * 60));
        assert_eq!(local_minute_of_day(T0, JST), 10 * 60);
    }
}
