//! Finding your resonance breathing pace automatically: a faithful port of NOOP's `ResonanceEngine`
//! (`Packages/StrandAnalytics/Sources/StrandAnalytics/ResonanceEngine.swift`; PolyForm Noncommercial 1.0.0,
//! notice in `third-party/noop`).
//!
//! Breathe paces you through candidate paces (4.5–7 breaths a minute, about 2 minutes each, buzzing the
//! strap on each breath) while the strap streams beat-to-beat intervals. For each pace the first 30 s are
//! dropped, the clean beats are bucketed into the paced breath cycles, and the mean peak-to-trough swing of
//! the instantaneous heart rate (RSA amplitude) is measured. The pace with the biggest swing is your
//! resonance pace (RMSSD breaks ties, then the slower pace). Fewer than three scorable paces: no lock, and
//! 5.5 a minute is the honest fallback. WHOOP intervals come from the optical sensor, so these are estimates.

use serde::{Deserialize, Serialize};

pub const FULL_SWEEP: [f64; 6] = [4.5, 5.0, 5.5, 6.0, 6.5, 7.0];
#[allow(dead_code)] // the UI's Quick test (strapControl.ts PACE_TEST.quick) uses these paces
pub const QUICK_SWEEP: [f64; 3] = [4.5, 5.5, 6.5];
pub const FALLBACK_BPM: f64 = 5.5;
/// NOOP pacing per candidate (`BiofeedbackController.startSweep(secondsPerPace:)`).
pub const SECONDS_PER_PACE: i64 = 120;
pub const TRANSIENT_DROP_S: i64 = 30;
/// `HRVAnalyzer.minBeats`.
pub const MIN_BEATS_PER_PACE: usize = 20;
pub const MIN_CYCLES_PER_PACE: usize = 3;
pub const MIN_SCORED_PACES: usize = 3;
/// `BreathPacer.minBpm`.
const PACER_MIN_BPM: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RrBeat {
    pub ts: i64,
    pub rr_ms: i64,
}

/// One paced candidate: the window it was paced over (unix seconds).
#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PaceWindow {
    pub bpm: f64,
    pub start_ts: i64,
    pub end_ts: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PaceScore {
    pub bpm: f64,
    /// Mean per-breath heart-rate swing (bpm), or none when the pace had too few clean beats or cycles.
    pub rsa_amplitude: Option<f64>,
    pub rmssd: Option<f64>,
    pub clean_beats: u32,
    pub scored_cycles: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    pub scores: Vec<PaceScore>,
    pub locked_bpm: f64,
    pub did_lock: bool,
}

/// NOOP `HRVAnalyzer.cleanRR` (range filter, then Malik ectopic rejection); same as Amara's timeline port.
fn clean_rr(rr: &[f64]) -> Vec<f64> {
    super::timeline::clean_rr_gap_aware(rr).0
}

/// NOOP `HRVAnalyzer.rmssdRaw`.
fn rmssd_raw(nn: &[f64]) -> Option<f64> {
    if nn.len() < 2 {
        return None;
    }
    let sum: f64 = nn.windows(2).map(|w| (w[1] - w[0]).powi(2)).sum();
    Some((sum / (nn.len() - 1) as f64).sqrt())
}

/// NOOP `repairTimestamps`: cleaning only drops beats and keeps order, so walk the steady list in order.
fn repair_timestamps(steady: &[RrBeat], clean: &[f64]) -> Vec<(i64, f64)> {
    let mut out = Vec::with_capacity(clean.len());
    let mut si = 0;
    for &v in clean {
        while si < steady.len() && steady[si].rr_ms as f64 != v {
            si += 1;
        }
        if si < steady.len() {
            out.push((steady[si].ts, v));
            si += 1;
        }
    }
    out
}

/// NOOP `scorePace`.
pub fn score_pace(w: &PaceWindow, rr: &[RrBeat]) -> PaceScore {
    let cycle_sec = 60.0 / w.bpm.max(PACER_MIN_BPM);
    let window_start = w.start_ts + TRANSIENT_DROP_S;
    // Stable sort by time: same-second beats keep their arrival order (NOOP #823).
    let mut steady: Vec<RrBeat> = rr.iter().copied().filter(|b| b.ts >= window_start && b.ts <= w.end_ts).collect();
    steady.sort_by_key(|b| b.ts);
    let clean = clean_rr(&steady.iter().map(|b| b.rr_ms as f64).collect::<Vec<_>>());
    if clean.len() < MIN_BEATS_PER_PACE {
        return PaceScore { bpm: w.bpm, rsa_amplitude: None, rmssd: None, clean_beats: clean.len() as u32, scored_cycles: 0 };
    }
    let beats = repair_timestamps(&steady, &clean);
    let rmssd = rmssd_raw(&clean);
    let mut swings: Vec<f64> = Vec::new();
    if cycle_sec > 0.0 {
        if let Some(&(first, _)) = beats.first() {
            let mut idx_now = 0i64;
            let mut hrs: Vec<f64> = Vec::new();
            let flush = |hrs: &mut Vec<f64>, swings: &mut Vec<f64>| {
                if hrs.len() >= 2 {
                    let hi = hrs.iter().copied().fold(f64::MIN, f64::max);
                    let lo = hrs.iter().copied().fold(f64::MAX, f64::min);
                    swings.push(hi - lo);
                }
                hrs.clear();
            };
            for &(ts, rr_ms) in &beats {
                let idx = ((ts - first) as f64 / cycle_sec) as i64;
                if idx != idx_now {
                    flush(&mut hrs, &mut swings);
                    idx_now = idx;
                }
                hrs.push(60_000.0 / rr_ms);
            }
            flush(&mut hrs, &mut swings);
        }
    }
    if swings.len() < MIN_CYCLES_PER_PACE {
        return PaceScore { bpm: w.bpm, rsa_amplitude: None, rmssd, clean_beats: clean.len() as u32, scored_cycles: swings.len() as u32 };
    }
    let rsa = swings.iter().sum::<f64>() / swings.len() as f64;
    PaceScore { bpm: w.bpm, rsa_amplitude: Some(rsa), rmssd, clean_beats: clean.len() as u32, scored_cycles: swings.len() as u32 }
}

/// NOOP `sweep`: the scored pace with the largest RSA amplitude; ties → higher RMSSD → slower pace.
pub fn sweep(samples: &[(PaceWindow, Vec<RrBeat>)]) -> SweepResult {
    let scores: Vec<PaceScore> = samples.iter().map(|(w, rr)| score_pace(w, rr)).collect();
    let scored: Vec<&PaceScore> = scores.iter().filter(|s| s.rsa_amplitude.is_some()).collect();
    if scored.len() < MIN_SCORED_PACES {
        return SweepResult { scores, locked_bpm: FALLBACK_BPM, did_lock: false };
    }
    let best = pick_best(&scored);
    SweepResult { locked_bpm: best.bpm, scores, did_lock: true }
}

/// NOOP's ordering: larger RSA amplitude, then higher RMSSD, then the slower pace.
pub fn pick_best<'a>(scored: &[&'a PaceScore]) -> &'a PaceScore {
    let mut best = scored[0];
    for s in &scored[1..] {
        let (ra, rb) = (best.rsa_amplitude.unwrap_or(0.0), s.rsa_amplitude.unwrap_or(0.0));
        let better = if ra != rb {
            rb > ra
        } else {
            let (ma, mb) = (best.rmssd.unwrap_or(0.0), s.rmssd.unwrap_or(0.0));
            if ma != mb { mb > ma } else { s.bpm < best.bpm }
        };
        if better {
            best = s;
        }
    }
    best
}

/// The beats banked in each window (live stream beats land in `rrInterval` under Amara's device).
pub fn beats_in(conn: &rusqlite::Connection, device: &str, w: &PaceWindow) -> Vec<RrBeat> {
    let Ok(mut st) = conn.prepare("SELECT ts, rrMs FROM rrInterval WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 ORDER BY ts, COALESCE(ord, seq)") else { return vec![] };
    st.query_map(rusqlite::params![device, w.start_ts, w.end_ts], |r| Ok(RrBeat { ts: r.get(0)?, rr_ms: r.get(1)? }))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// Score a finished sweep from the beats the strap streamed during each paced window, and keep a real lock
/// as `biofeedback.resonanceBpm` (dated) in Amara's settings. A fallback is reported but not saved.
#[tauri::command]
#[specta::specta]
pub async fn whoop_resonance_sweep(windows: Vec<PaceWindow>) -> Result<SweepResult, String> {
    if windows.is_empty() || windows.len() > FULL_SWEEP.len() {
        return Err("The pace test needs one to six paced windows.".into());
    }
    if windows.iter().any(|w| w.end_ts <= w.start_ts || w.end_ts - w.start_ts > 2 * SECONDS_PER_PACE) {
        return Err("Each paced window is about two minutes.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = super::super::noop::amara_store_path();
        let conn = super::super::noop::open_store(&path).map_err(|_| "Amara's health store could not be read.".to_string())?;
        let samples: Vec<(PaceWindow, Vec<RrBeat>)> = windows.iter().map(|w| (*w, beats_in(&conn, super::sync::DEVICE_ID, w))).collect();
        let r = sweep(&samples);
        if r.did_lock {
            let p = super::score::health_dir().join("noop-settings.json");
            super::pages::settings_set_core(&p, "biofeedback.resonanceBpm", serde_json::json!(r.locked_bpm))?;
            super::pages::settings_set_core(&p, "biofeedback.resonanceLockedAt", serde_json::json!(chrono::Utc::now().timestamp()))?;
        }
        Ok(r)
    })
    .await
    .map_err(|_| "The pace test could not be scored.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Synthetic RSA: heart rate swings ±`amp` bpm around 60 once per breath at `bpm`, one beat a second-ish.
    fn paced(bpm: f64, amp: f64, start: i64, secs: i64) -> (PaceWindow, Vec<RrBeat>) {
        let mut out = Vec::new();
        let mut t = 0.0f64;
        while t < secs as f64 {
            let hr = 60.0 + amp * (2.0 * std::f64::consts::PI * t * bpm / 60.0).sin();
            let rr = 60_000.0 / hr;
            out.push(RrBeat { ts: start + t as i64, rr_ms: rr.round() as i64 });
            t += rr / 1000.0;
        }
        (PaceWindow { bpm, start_ts: start, end_ts: start + secs }, out)
    }

    #[test]
    fn the_biggest_swing_wins() {
        let s = vec![paced(4.5, 3.0, 0, 120), paced(5.5, 8.0, 200, 120), paced(6.5, 4.0, 400, 120)];
        let r = sweep(&s);
        assert!(r.did_lock);
        assert_eq!(r.locked_bpm, 5.5);
        assert!(r.scores.iter().all(|p| p.rsa_amplitude.is_some()));
        let rsa: Vec<f64> = r.scores.iter().map(|p| p.rsa_amplitude.unwrap()).collect();
        assert!(rsa[1] > rsa[0] && rsa[1] > rsa[2], "{rsa:?}");
        // The swing is close to peak-to-trough (2 × amplitude).
        assert!((rsa[1] - 16.0).abs() < 4.0, "{rsa:?}");
    }

    #[test]
    fn thin_paces_are_unscored_and_too_few_fall_back() {
        let mut s = vec![paced(4.5, 3.0, 0, 120), paced(5.5, 8.0, 200, 120)];
        // A pace with almost no beats after the 30 s transient.
        s.push((PaceWindow { bpm: 6.5, start_ts: 400, end_ts: 520 }, vec![RrBeat { ts: 440, rr_ms: 1000 }; 5]));
        let r = sweep(&s);
        assert!(!r.did_lock);
        assert_eq!(r.locked_bpm, FALLBACK_BPM);
        assert_eq!(r.scores[2].rsa_amplitude, None);
        assert_eq!(r.scores[2].clean_beats, 5);
    }

    #[test]
    fn transient_is_dropped_and_ties_go_slower() {
        let w = PaceWindow { bpm: 6.0, start_ts: 0, end_ts: 120 };
        let early: Vec<RrBeat> = (0..30).map(|i| RrBeat { ts: i, rr_ms: 1000 }).collect();
        assert_eq!(score_pace(&w, &early).clean_beats, 0);
        let s1 = PaceScore { bpm: 6.0, rsa_amplitude: Some(5.0), rmssd: Some(40.0), clean_beats: 90, scored_cycles: 9 };
        let s2 = PaceScore { bpm: 5.0, ..s1.clone() };
        let s3 = PaceScore { bpm: 7.0, rmssd: Some(45.0), ..s1.clone() };
        assert_eq!(pick_best(&[&s1, &s2]).bpm, 5.0, "a full tie goes to the slower pace");
        assert_eq!(pick_best(&[&s1, &s2, &s3]).bpm, 7.0, "equal swing: higher RMSSD wins");
    }

    #[test]
    fn rmssd_and_repair_match_noop() {
        assert_eq!(rmssd_raw(&[1000.0]), None);
        assert_eq!(rmssd_raw(&[1000.0, 1010.0, 1000.0]), Some(10.0));
        let steady = [RrBeat { ts: 1, rr_ms: 1000 }, RrBeat { ts: 2, rr_ms: 250 }, RrBeat { ts: 3, rr_ms: 1010 }];
        assert_eq!(repair_timestamps(&steady, &[1000.0, 1010.0]), vec![(1, 1000.0), (3, 1010.0)]);
    }
}
