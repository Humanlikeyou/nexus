//! Rhythm (NOOP Insights › Rhythm, `RhythmHost` + `RhythmScreener`): an experimental, NON-DIAGNOSTIC
//! picture of last night's beat-to-beat timing. Read-only, from the same store as session HRV
//! (`noop_rr`), never NOOP's app, the strap or the network.
//!
//! Last night = the most recent main sleep (a session of at least 3 hours, the `noop_sleep_windows` rule)
//! that ended in the last 14 days, capped at 14 hours. Its beats are read once with a row cap, using the
//! session-HRV filters: `tsSuspect` rows left out, one source channel (the one with the most beats).
//!
//! As in NOOP, the night is cut into 5-minute windows. A window with at least 60 intervals is screened
//! only when the wrist was still (gravity magnitude varied by under 3% of its mean, from at least 4
//! samples), the resting rate was 40–110 bpm, and the beat times hold together (no measured over-count,
//! and at least half the intervals match their timestamps within 0.5 s). Over its range-filtered intervals
//! (300–2000 ms; extra or skipped beats are kept, not stripped) it computes the Poincaré SD1, SD2 and
//! SD1:SD2, normalised RMSSD, the turning-point rate and the share of beats a Malik 20% filter would drop.
//! The label is neutral and descriptive only: steady, some variation, more varied, or no clear reading.
//! No condition is named and no verdict is given.

use super::noop_rr::{rmssd, with_store, SOURCE};
use super::shared::task::{blocking, JoinErr};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const RHYTHM_METHOD: &str = "rhythm-v1 (NOOP RhythmScreener): last main sleep (>= 3 h, within 14 days, capped at 14 h); one RR source channel, tsSuspect excluded; 5-minute windows of >= 60 intervals; still wrist (gravity magnitude sd/mean < 0.03, >= 4 samples); resting rate 40-110 bpm; beat-time integrity (no over-count, >= 50% of intervals within 0.5 s of their timestamps); RR 300-2000 ms with extra/skipped beats kept; SD1 = RMSSD/sqrt2, SD2 = sqrt(2 SDNN^2 - SD1^2); labels: varied when SD1:SD2 >= 0.55 and RMSSD/meanNN >= 0.12 and turning-point rate >= 0.90 of random; some variation when ectopic share >= 4% and not choppy; else steady";

const MAIN_SLEEP_MIN_S: i64 = 3 * 3600;
const LOOKBACK_DAYS: i64 = 14;
const MAX_NIGHT_S: i64 = 14 * 3600;
/// A 14-hour night at ~1.2 beats a second is about 60,000 intervals; the cap leaves room and bounds the read.
const ROW_CAP: i64 = 120_000;
const WINDOW_S: i64 = 5 * 60;
const WINDOW_MIN_BEATS: usize = 60;
const RESTING_HR: (f64, f64) = (40.0, 110.0);
const TAU_RATIO: f64 = 0.55;
const TAU_NRMSSD: f64 = 0.12;
const TAU_TP: f64 = 0.90;
const TAU_ECTOPIC_LOW: f64 = 0.04;
const NIGHT_MIN_VARIED: u32 = 3;
const SOLID_BEATS: usize = 200;
const STILL_MAX_CV: f64 = 0.03;
const RR_MIN: f64 = 300.0;
const RR_MAX: f64 = 2000.0;
const ECTOPIC_THRESHOLD: f64 = 0.20;
const ECTOPIC_RADIUS: usize = 2;
const COVERAGE_CEILING: f64 = 1.10;
const BEAT_TOLERANCE_S: f64 = 0.5;
const BEAT_MIN_FRACTION: f64 = 0.5;
/// The scatter sent to the view is thinned evenly to at most this many points (the stats use every beat).
const MAX_PLOT_POINTS: usize = 2_500;

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RhythmWindow {
    pub start: i64,
    pub end: i64,
    /// `steady`, `occasionalEctopy`, `varied` or `unreadable` (NOOP's neutral labels).
    pub label: String,
    pub sd1: Option<f64>,
    pub sd2: Option<f64>,
    pub sd1sd2: Option<f64>,
    pub norm_rmssd: Option<f64>,
    pub turning_point_rate: Option<f64>,
    pub ectopic_fraction: Option<f64>,
    pub n_beats: u32,
    /// `calibrating`, `building` or `solid`.
    pub confidence: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PoincarePoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RhythmNight {
    /// `ready` (at least one readable window), `empty` (a night, nothing readable), `no_night`, `no_store`.
    pub state: String,
    pub night_start: Option<i64>,
    pub night_end: Option<i64>,
    /// NOOP's night roll-up label (`unreadable` when nothing was readable).
    pub overall: String,
    pub readable_windows: u32,
    pub steady_windows: u32,
    pub occasional_windows: u32,
    pub varied_windows: u32,
    pub variation_recurred: bool,
    /// The window the stats describe: the first varied one, else the first with some variation, else the first readable.
    pub headline: Option<RhythmWindow>,
    pub windows: Vec<RhythmWindow>,
    pub poincare: Vec<PoincarePoint>,
    /// Points in the full scatter before thinning.
    pub poincare_total: u32,
    /// Session-HRV RMSSD over the whole night (`noop_rr` filter), when there are accepted pairs.
    pub rmssd_ms: Option<f64>,
    /// Share of the night's minutes that hold beats, 0–100.
    pub coverage_pct: f64,
    pub beats: u32,
    /// True when the row cap cut the read short.
    pub truncated: bool,
    /// `gatheringData`, `deviceNoMotion` or `deviceBanksBeats` when nothing was readable (NOOP #1360).
    pub empty_reason: Option<String>,
    pub source: String,
    pub method: String,
}

impl RhythmNight {
    fn bare(state: &str) -> Self {
        RhythmNight {
            state: state.into(),
            night_start: None,
            night_end: None,
            overall: "unreadable".into(),
            readable_windows: 0,
            steady_windows: 0,
            occasional_windows: 0,
            varied_windows: 0,
            variation_recurred: false,
            headline: None,
            windows: vec![],
            poincare: vec![],
            poincare_total: 0,
            rmssd_ms: None,
            coverage_pct: 0.0,
            beats: 0,
            truncated: false,
            empty_reason: None,
            source: SOURCE.into(),
            method: RHYTHM_METHOD.into(),
        }
    }
}

// ── NOOP's pure statistics (RhythmScreener + HRVAnalyzer primitives) ──

fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.total_cmp(b));
    match s.len() {
        0 => 0.0,
        n if n % 2 == 1 => s[n / 2],
        n => (s[n / 2 - 1] + s[n / 2]) / 2.0,
    }
}

/// HRVAnalyzer.rejectEctopic: drop a beat more than 20% off the median of its ±2 neighbours.
pub(crate) fn reject_ectopic(nn: &[f64]) -> Vec<f64> {
    if nn.len() <= ECTOPIC_RADIUS {
        return nn.to_vec();
    }
    (0..nn.len())
        .filter(|&i| {
            let lo = i.saturating_sub(ECTOPIC_RADIUS);
            let hi = (i + ECTOPIC_RADIUS).min(nn.len() - 1);
            let nb: Vec<f64> = (lo..=hi).filter(|&j| j != i).map(|j| nn[j]).collect();
            if nb.len() < 2 {
                return true;
            }
            let m = median(&nb);
            m <= 0.0 || (nn[i] - m).abs() / m <= ECTOPIC_THRESHOLD
        })
        .map(|i| nn[i])
        .collect()
}

fn rmssd_raw(nn: &[f64]) -> Option<f64> {
    (nn.len() >= 2).then(|| {
        (nn.windows(2).map(|w| (w[1] - w[0]).powi(2)).sum::<f64>() / (nn.len() - 1) as f64).sqrt()
    })
}

fn sdnn_raw(nn: &[f64]) -> Option<f64> {
    if nn.len() < 2 {
        return None;
    }
    let mean = nn.iter().sum::<f64>() / nn.len() as f64;
    Some((nn.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / (nn.len() - 1) as f64).sqrt())
}

fn turning_point_rate(nn: &[f64]) -> Option<f64> {
    if nn.len() < 3 {
        return None;
    }
    let turns = (1..nn.len() - 1)
        .filter(|&i| (nn[i] - nn[i - 1]) * (nn[i + 1] - nn[i]) < 0.0)
        .count();
    Some(turns as f64 / (nn.len() - 2) as f64 / (2.0 / 3.0))
}

fn ectopic_fraction(nn: &[f64]) -> f64 {
    if nn.is_empty() {
        return 0.0;
    }
    (nn.len() - reject_ectopic(nn).len()) as f64 / nn.len() as f64
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Stats {
    pub sd1: Option<f64>,
    pub sd2: Option<f64>,
    pub ratio: Option<f64>,
    pub norm_rmssd: Option<f64>,
    pub tp: Option<f64>,
    pub ectopic: f64,
}

pub(crate) fn compute_stats(nn: &[f64]) -> Stats {
    let ectopic = ectopic_fraction(nn);
    if nn.len() < 2 {
        return Stats {
            sd1: None,
            sd2: None,
            ratio: None,
            norm_rmssd: None,
            tp: None,
            ectopic,
        };
    }
    let rmssd = rmssd_raw(nn);
    let sdnn = sdnn_raw(nn);
    let mean = nn.iter().sum::<f64>() / nn.len() as f64;
    let sd1 = rmssd.map(|r| r / 2f64.sqrt());
    let sd2 = match (sd1, sdnn) {
        (Some(a), Some(s)) => {
            let v = 2.0 * s * s - a * a;
            Some(if v > 0.0 { v.sqrt() } else { 0.0 })
        }
        _ => None,
    };
    let ratio = match (sd1, sd2) {
        (Some(a), Some(b)) if b > 0.0 => Some(a / b),
        _ => None,
    };
    let norm_rmssd = rmssd.filter(|_| mean > 0.0).map(|r| r / mean);
    Stats {
        sd1,
        sd2,
        ratio,
        norm_rmssd,
        tp: turning_point_rate(nn),
        ectopic,
    }
}

/// RhythmScreener.classify: conservative AND for "varied"; sparse extra/skipped beats in an otherwise smooth series for "some variation".
pub(crate) fn classify(s: &Stats) -> &'static str {
    let (Some(ratio), Some(nr), Some(tp)) = (s.ratio, s.norm_rmssd, s.tp) else {
        return "unreadable";
    };
    let choppy = tp >= TAU_TP;
    if ratio >= TAU_RATIO && nr >= TAU_NRMSSD && choppy {
        "varied"
    } else if s.ectopic >= TAU_ECTOPIC_LOW && !choppy {
        "occasionalEctopy"
    } else {
        "steady"
    }
}

fn confidence(n: usize) -> &'static str {
    if n < WINDOW_MIN_BEATS {
        "calibrating"
    } else if n >= SOLID_BEATS {
        "solid"
    } else {
        "building"
    }
}

fn coverage(ts: &[i64], rr: &[f64]) -> f64 {
    let (Some(lo), Some(hi)) = (ts.iter().min(), ts.iter().max()) else {
        return 0.0;
    };
    let span_ms = (hi - lo) as f64 * 1000.0;
    if ts.len() < 2 || rr.is_empty() || span_ms <= 0.0 {
        return 0.0;
    }
    rr.iter().sum::<f64>() / span_ms
}

/// Gate 4: the beat times can support a spread (NOOP beatSpreadIsTrustworthy + beatValuesAreTrustworthy).
pub(crate) fn beat_times_hold(ts: &[i64], rr: &[f64]) -> bool {
    // Coverage above 1.10 is a measured over-count (same- or cross-second); NOOP refuses both. Under-covered
    // or unmeasurable coverage stays readable, as in NOOP.
    coverage(ts, rr) <= COVERAGE_CEILING && beat_accurate_fraction(ts, rr) >= BEAT_MIN_FRACTION
}

fn beat_accurate_fraction(ts: &[i64], rr: &[f64]) -> f64 {
    if ts.len() != rr.len() || ts.len() < 2 {
        return 1.0;
    }
    let ok = (1..ts.len())
        .filter(|&i| ((ts[i] - ts[i - 1]) as f64 - rr[i] / 1000.0).abs() <= BEAT_TOLERANCE_S)
        .count();
    ok as f64 / (ts.len() - 1) as f64
}

fn is_still(mags: &[f64]) -> bool {
    if mags.len() < 4 {
        return false;
    }
    let mean = mags.iter().sum::<f64>() / mags.len() as f64;
    if mean <= 0.0 {
        return false;
    }
    let var = mags.iter().map(|m| (m - mean).powi(2)).sum::<f64>() / mags.len() as f64;
    var.sqrt() / mean < STILL_MAX_CV
}

fn unreadable(start: i64, end: i64, n: usize, conf: &str) -> RhythmWindow {
    RhythmWindow {
        start,
        end,
        label: "unreadable".into(),
        sd1: None,
        sd2: None,
        sd1sd2: None,
        norm_rmssd: None,
        turning_point_rate: None,
        ectopic_fraction: None,
        n_beats: n as u32,
        confidence: conf.into(),
    }
}

/// RhythmScreener.screenWindow over one window's raw beats `(ts, rr ms)`; also returns its scatter.
pub(crate) fn screen_window(
    start: i64,
    end: i64,
    beats: &[(i64, f64)],
    still: bool,
) -> (RhythmWindow, Vec<PoincarePoint>) {
    if !still {
        return (unreadable(start, end, 0, "calibrating"), vec![]);
    }
    let clean: Vec<f64> = beats
        .iter()
        .map(|b| b.1)
        .filter(|v| (RR_MIN..=RR_MAX).contains(v))
        .collect();
    if clean.len() < WINDOW_MIN_BEATS {
        return (unreadable(start, end, clean.len(), "calibrating"), vec![]);
    }
    let mean_nn = clean.iter().sum::<f64>() / clean.len() as f64;
    let hr = if mean_nn > 0.0 {
        60_000.0 / mean_nn
    } else {
        0.0
    };
    let conf = confidence(clean.len());
    if !(RESTING_HR.0..=RESTING_HR.1).contains(&hr) {
        return (unreadable(start, end, clean.len(), conf), vec![]);
    }
    let (ts, rr): (Vec<i64>, Vec<f64>) = beats.iter().copied().unzip();
    if !beat_times_hold(&ts, &rr) {
        return (unreadable(start, end, clean.len(), conf), vec![]);
    }
    let s = compute_stats(&clean);
    let cloud = clean
        .windows(2)
        .map(|w| PoincarePoint { x: w[0], y: w[1] })
        .collect();
    let w = RhythmWindow {
        start,
        end,
        label: classify(&s).into(),
        sd1: s.sd1,
        sd2: s.sd2,
        sd1sd2: s.ratio,
        norm_rmssd: s.norm_rmssd,
        turning_point_rate: s.tp,
        ectopic_fraction: Some(s.ectopic),
        n_beats: clean.len() as u32,
        confidence: conf.into(),
    };
    (w, cloud)
}

/// Even thinning to at most `max` points, keeping the first and spreading the rest.
pub(crate) fn thin<T: Clone>(v: &[T], max: usize) -> Vec<T> {
    if v.len() <= max || max == 0 {
        return v.to_vec();
    }
    (0..max).map(|i| v[i * v.len() / max].clone()).collect()
}

// ── Reading the night ──

fn last_main_sleep(c: &Connection, now: i64) -> Option<(i64, i64)> {
    c.query_row(
        "SELECT COALESCE(startTsAdjusted, startTs) AS s, endTs FROM sleepSession WHERE endTs >= ?1 AND endTs <= ?2 AND endTs - COALESCE(startTsAdjusted, startTs) >= ?3 ORDER BY endTs DESC LIMIT 1",
        params![now - LOOKBACK_DAYS * 86_400, now + 3600, MAIN_SLEEP_MIN_S],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .ok()
    .flatten()
}

fn table_exists(c: &Connection, name: &str) -> bool {
    c.query_row(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1",
        [name],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

pub(crate) fn rhythm_night_in(c: &Connection, device: &str, now: i64) -> RhythmNight {
    let Some((start, end)) = last_main_sleep(c, now) else {
        return RhythmNight::bare("no_night");
    };
    let end = end.min(start + MAX_NIGHT_S);
    let mut out = RhythmNight::bare("empty");
    out.night_start = Some(start);
    out.night_end = Some(end);

    let rows: Vec<(i64, i64, i64)> = c
        .prepare(
            "SELECT ts, rrMs, IFNULL(srcChannel, -1) FROM rrInterval WHERE deviceId = ?1 AND ts >= ?2 AND ts < ?3 AND IFNULL(tsSuspect, 0) = 0 ORDER BY ts, IFNULL(ord, 0), seq LIMIT ?4",
        )
        .and_then(|mut s| s.query_map(params![device, start, end, ROW_CAP], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())
        .unwrap_or_default();
    out.truncated = rows.len() as i64 >= ROW_CAP;
    let mut per: BTreeMap<i64, u32> = BTreeMap::new();
    for (_, _, ch) in &rows {
        *per.entry(*ch).or_default() += 1;
    }
    let channel = per
        .iter()
        .max_by_key(|(c, n)| (**n, -**c))
        .map(|(c, _)| *c)
        .unwrap_or(-1);
    let beats: Vec<(i64, i64)> = rows
        .iter()
        .filter(|r| r.2 == channel)
        .map(|r| (r.0, r.1))
        .collect();
    out.beats = beats.len() as u32;
    if beats.is_empty() {
        out.empty_reason = Some("gatheringData".into());
        return out;
    }
    let (r, _, _, _) = rmssd(&beats);
    out.rmssd_ms = r.map(|v| (v * 10.0).round() / 10.0);
    let minutes = ((end - start) as f64 / 60.0).ceil().max(1.0);
    let covered = beats
        .iter()
        .map(|(t, _)| (t - start) / 60)
        .collect::<BTreeSet<_>>()
        .len() as f64;
    out.coverage_pct = ((covered / minutes).min(1.0) * 1000.0).round() / 10.0;

    // Gravity magnitude per window (bounded the same way); no table or no rows means no motion signal.
    let mut grav: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    if table_exists(c, "gravitySample") {
        if let Ok(mut st) = c.prepare("SELECT ts, x, y, z FROM gravitySample WHERE deviceId = ?1 AND ts >= ?2 AND ts < ?3 ORDER BY ts LIMIT ?4") {
            if let Ok(it) = st.query_map(params![device, start, end, ROW_CAP], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, f64>(1)?, r.get::<_, f64>(2)?, r.get::<_, f64>(3)?))) {
                for (ts, x, y, z) in it.flatten() {
                    grav.entry((ts - start) / WINDOW_S).or_default().push((x * x + y * y + z * z).sqrt());
                }
            }
        }
    }
    let had_motion = !grav.is_empty();

    let mut by_window: BTreeMap<i64, Vec<(i64, f64)>> = BTreeMap::new();
    for (ts, rr) in &beats {
        by_window
            .entry((ts - start) / WINDOW_S)
            .or_default()
            .push((*ts, *rr as f64));
    }
    let mut cloud: Vec<PoincarePoint> = vec![];
    for (k, wb) in &by_window {
        if wb.len() < WINDOW_MIN_BEATS {
            continue;
        }
        let ws = start + k * WINDOW_S;
        let still = grav.get(k).is_some_and(|m| is_still(m));
        let (w, pts) = screen_window(ws, (ws + WINDOW_S).min(end), wb, still);
        if w.label != "unreadable" {
            cloud.extend(pts);
        }
        out.windows.push(w);
    }

    // RhythmScreener.summarizeNight
    let count = |l: &str| out.windows.iter().filter(|w| w.label == l).count() as u32;
    out.steady_windows = count("steady");
    out.occasional_windows = count("occasionalEctopy");
    out.varied_windows = count("varied");
    out.readable_windows = out.steady_windows + out.occasional_windows + out.varied_windows;
    out.variation_recurred = out.varied_windows >= NIGHT_MIN_VARIED;
    out.overall = if out.readable_windows == 0 {
        "unreadable"
    } else if out.varied_windows >= NIGHT_MIN_VARIED {
        "varied"
    } else if out.varied_windows > 0 || out.occasional_windows > 0 {
        "occasionalEctopy"
    } else {
        "steady"
    }
    .into();
    let readable = || out.windows.iter().filter(|w| w.label != "unreadable");
    out.headline = readable()
        .find(|w| w.label == "varied")
        .or_else(|| readable().find(|w| w.label == "occasionalEctopy"))
        .or_else(|| readable().next())
        .cloned();
    out.poincare_total = cloud.len() as u32;
    out.poincare = thin(&cloud, MAX_PLOT_POINTS);
    if out.readable_windows > 0 {
        out.state = "ready".into();
    } else {
        // RhythmScreener.classifyEmptyState: only a device with no motion signal at all gets a "can't support" reason.
        let (ts, rr): (Vec<i64>, Vec<f64>) = beats.iter().map(|(t, r)| (*t, *r as f64)).unzip();
        out.empty_reason = Some(
            if had_motion || out.windows.is_empty() {
                "gatheringData"
            } else if beat_accurate_fraction(&ts, &rr) < BEAT_MIN_FRACTION {
                "deviceBanksBeats"
            } else {
                "deviceNoMotion"
            }
            .into(),
        );
    }
    out
}

/// Last night's experimental rhythm picture (see the module notes). Never a diagnosis.
#[tauri::command]
#[specta::specta]
pub async fn noop_rhythm_night() -> Result<RhythmNight, String> {
    let now = chrono::Utc::now().timestamp();
    blocking(JoinErr::Plain, move || {
        Ok(with_store(
            |c, d| rhythm_night_in(c, d, now),
            RhythmNight::bare("no_store"),
        ))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const N0: i64 = 1_764_600_000;

    fn store() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            r#"CREATE TABLE rrInterval ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "rrMs" INTEGER NOT NULL, "seq" INTEGER NOT NULL DEFAULT 0, "synced" INTEGER NOT NULL DEFAULT 0, "ord" INTEGER, "srcChannel" INTEGER, "tsSuspect" INTEGER, PRIMARY KEY ("deviceId", "ts", "rrMs", "seq"));
               CREATE TABLE gravitySample ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "x" DOUBLE NOT NULL, "y" DOUBLE NOT NULL, "z" DOUBLE NOT NULL, PRIMARY KEY ("deviceId", "ts"));
               CREATE TABLE sleepSession ("deviceId" TEXT NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "startTsAdjusted" INTEGER, PRIMARY KEY ("deviceId", "startTs"));"#,
        )
        .unwrap();
        c
    }

    /// Beats laid end to end from `start` for `secs` seconds, intervals from `rr(i)`, on `channel`.
    fn beats(c: &Connection, start: i64, secs: i64, channel: i64, rr: impl Fn(usize) -> i64) {
        let tx = c.unchecked_transaction().unwrap();
        let (mut t_ms, mut i) = (start * 1000, 0usize);
        while t_ms < (start + secs) * 1000 {
            let v = rr(i);
            t_ms += v;
            tx.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq, ord, srcChannel) VALUES ('d', ?1, ?2, ?3, ?3, ?4)", params![t_ms / 1000, v, i as i64, channel]).unwrap();
            i += 1;
        }
        tx.commit().unwrap();
    }

    fn still(c: &Connection, start: i64, secs: i64, wobble: f64) {
        for s in 0..secs {
            let z = 1.0 + if s % 2 == 0 { wobble } else { -wobble };
            c.execute(
                "INSERT INTO gravitySample (deviceId, ts, x, y, z) VALUES ('d', ?1, 0, 0, ?2)",
                params![start + s, z],
            )
            .unwrap();
        }
    }

    #[test]
    fn stats_match_noop_formulas() {
        // Alternating 980/1020: RMSSD 40 → SD1 = 40/√2; SDNN ≈ 20.1 (n-1); turning at every interior beat.
        let nn: Vec<f64> = (0..100)
            .map(|i| if i % 2 == 0 { 980.0 } else { 1020.0 })
            .collect();
        let s = compute_stats(&nn);
        assert!((s.sd1.unwrap() - 40.0 / 2f64.sqrt()).abs() < 1e-9);
        let sdnn = sdnn_raw(&nn).unwrap();
        assert!((s.sd2.unwrap() - (2.0 * sdnn * sdnn - 800.0).max(0.0).sqrt()).abs() < 1e-9);
        assert!((s.norm_rmssd.unwrap() - 0.04).abs() < 1e-9);
        assert!((s.tp.unwrap() - 1.5).abs() < 1e-9);
        assert_eq!(s.ectopic, 0.0);
        // Smooth breathing-like wave: few turning points, tight comet → steady.
        let wave: Vec<f64> = (0..300)
            .map(|i| 1000.0 + 40.0 * (i as f64 * 0.25).sin())
            .collect();
        assert_eq!(classify(&compute_stats(&wave)), "steady");
        // A few isolated long beats in a smooth series → some variation.
        let mut ect = wave.clone();
        for i in (20..300).step_by(20) {
            ect[i] = 1400.0;
        }
        let es = compute_stats(&ect);
        assert!(es.ectopic >= 0.04, "{es:?}");
        assert_eq!(classify(&es), "occasionalEctopy");
        // Disorganised large swings: round, variable and choppy → more varied.
        let mut seed: u64 = 42;
        let chaos: Vec<f64> = (0..300)
            .map(|_| {
                seed = seed
                    .wrapping_mul(6_364_136_223_846_793_005)
                    .wrapping_add(1_442_695_040_888_963_407);
                700.0 + ((seed >> 33) % 600) as f64
            })
            .collect();
        let cs = compute_stats(&chaos);
        assert!(
            cs.ratio.unwrap() >= 0.55 && cs.norm_rmssd.unwrap() >= 0.12 && cs.tp.unwrap() >= 0.9,
            "{cs:?}"
        );
        assert_eq!(classify(&cs), "varied");
        assert_eq!(classify(&compute_stats(&[1000.0])), "unreadable");
    }

    #[test]
    fn windows_are_gated_on_stillness_rate_and_beat_count() {
        let b: Vec<(i64, f64)> = (0..300).map(|i| (N0 + i, 1000.0)).collect();
        assert_eq!(screen_window(N0, N0 + 300, &b, false).0.label, "unreadable");
        assert_eq!(
            screen_window(N0, N0 + 300, &b[..50], true).0.label,
            "unreadable"
        );
        let fast: Vec<(i64, f64)> = (0..300).map(|i| (N0 + i / 2, 500.0)).collect(); // 120 bpm
        let (w, pts) = screen_window(N0, N0 + 300, &fast, true);
        assert_eq!((w.label.as_str(), pts.len()), ("unreadable", 0));
        // Beat times that don't match the intervals (banked: many beats on one second) are refused.
        let banked: Vec<(i64, f64)> = (0..300).map(|i| (N0 + (i / 60) * 60, 1000.0)).collect();
        assert_eq!(
            screen_window(N0, N0 + 300, &banked, true).0.label,
            "unreadable"
        );
        assert!(is_still(&[1.0, 1.01, 0.99, 1.0]));
        assert!(!is_still(&[1.0, 1.3, 0.7, 1.0]));
        assert!(!is_still(&[1.0, 1.0, 1.0]));
    }

    #[test]
    fn last_night_is_read_bounded_from_one_channel_and_summarised() {
        let c = store();
        let now = N0 + 30 * 3600;
        // A nap (too short) after the night is not "last night".
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('d-noop', ?1, ?2)",
            params![N0, N0 + 2 * 3600],
        )
        .unwrap();
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('d-noop', ?1, ?2)",
            params![N0 + 4 * 3600, N0 + 4 * 3600 + 1800],
        )
        .unwrap();
        assert_eq!(rhythm_night_in(&c, "d", now).state, "no_night");
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('d', ?1, ?2)",
            params![N0 - 3600, N0 + 3 * 3600],
        )
        .unwrap();
        // First hour: still wrist, smooth wave. Second hour: moving wrist. Second channel copies, never merged.
        beats(&c, N0, 3600, 1, |i| {
            1000 + (40.0 * (i as f64 * 0.25).sin()) as i64
        });
        still(&c, N0, 3600, 0.005);
        beats(&c, N0 + 3600, 3600, 1, |_| 1000);
        still(&c, N0 + 3600, 3600, 0.4);
        beats(&c, N0, 600, 7, |_| 700);
        c.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq, srcChannel, tsSuspect) VALUES ('d', ?1, 1999, 99999, 1, 1)", [N0 + 10]).unwrap();
        let r = rhythm_night_in(&c, "d", now);
        assert_eq!(r.state, "ready", "{r:?}");
        assert_eq!(
            (r.night_start, r.night_end),
            (Some(N0 - 3600), Some(N0 + 3 * 3600))
        );
        assert_eq!(r.overall, "steady");
        assert_eq!(r.readable_windows, 12);
        assert_eq!(r.windows.len(), 24);
        assert!(r
            .windows
            .iter()
            .filter(|w| w.start >= N0 + 3600)
            .all(|w| w.label == "unreadable"));
        assert_eq!(
            r.headline.as_ref().map(|h| h.label.as_str()),
            Some("steady")
        );
        assert!(
            r.poincare.len() <= MAX_PLOT_POINTS && r.poincare_total as usize >= r.poincare.len()
        );
        assert!(
            r.poincare.iter().all(|p| p.x > 900.0 && p.y > 900.0),
            "the 700 ms channel leaked"
        );
        assert!(r.rmssd_ms.is_some());
        assert!((r.coverage_pct - 50.0).abs() < 1.0, "{}", r.coverage_pct);
        assert!(!r.truncated);
    }

    #[test]
    fn an_unreadable_night_says_why_like_noop() {
        let c = store();
        let now = N0 + 30 * 3600;
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('d', ?1, ?2)",
            params![N0, N0 + 4 * 3600],
        )
        .unwrap();
        assert_eq!(
            rhythm_night_in(&c, "d", now).empty_reason.as_deref(),
            Some("gatheringData")
        );
        // Dense beats, no gravity at all → a device without the stillness signal.
        beats(&c, N0, 1800, 1, |_| 1000);
        let r = rhythm_night_in(&c, "d", now);
        assert_eq!(
            (r.state.as_str(), r.overall.as_str()),
            ("empty", "unreadable")
        );
        assert_eq!(r.empty_reason.as_deref(), Some("deviceNoMotion"));
        // With a motion signal (moving wrist) it's the honest "try again".
        still(&c, N0, 1800, 0.4);
        assert_eq!(
            rhythm_night_in(&c, "d", now).empty_reason.as_deref(),
            Some("gatheringData")
        );
    }

    #[test]
    fn thinning_keeps_the_spread_and_the_cap() {
        let v: Vec<u32> = (0..10_000).collect();
        let t = thin(&v, 2500);
        assert_eq!(t.len(), 2500);
        assert_eq!((t[0], t[1]), (0, 4));
        assert_eq!(thin(&v[..10], 2500).len(), 10);
    }
}
