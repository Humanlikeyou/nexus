//! Deep Timeline (NOOP #575, `FullDayChartView` + `Repository.timelineSeries`): one metric over one day,
//! zoomable from the whole day down to single seconds, read from Amara's own store
//! (`<data>/health/whoop.sqlite`, the strap's `my-whoop` rows). Read-only SQL; never NOOP's database,
//! the strap or the network.
//!
//! The resolution is chosen here, not in the view, as in NOOP: a window that would hold more than about
//! `target_points` seconds is averaged into SQL buckets (`bucket_seconds`, snapped to NOOP's friendly
//! steps so neighbouring zoom levels share edges), and a short window reads the raw seconds. A worn day
//! (~86,400 heart-rate rows) is never loaded whole.
//!
//! Metrics, as NOOP plots them:
//! - `hr`: `hrSample` bpm. Readings outside `HR_PLAUSIBLE` are dropped (contact or decode artefacts).
//! - `hrv`: "Windowed rMSSD" (#803). A trailing-window rMSSD that moves across the day, computed from
//!   `rrInterval` with NOOP's `HRVAnalyzer.rollingRmssd`: RR 300–2000 ms, Malik 20% local-median ectopic
//!   rejection (radius 2), gap-aware successive differences, at least 8 clean beats per window. Window
//!   = span/30 clamped to 2–10 min; one point per window/8. Raw RR milliseconds are never plotted.
//! - `spo2`: the strap's red/IR optical ratio (a unitless proxy; WHOOP 4.0 sends no calibrated %).
//! - `skinTemp`: °C from the WHOOP 4.0 raw reading with NOOP's provisional map (826 → 33.0 °C,
//!   0.05 °C per unit), kept inside 20–45 °C as NOOP's decoder does.
//! - `respiration`: the strap's raw respiration signal, verbatim (unitless).
//! - `motion`: gravity vector magnitude in g.
//! - `bandSleepState`: the strap's own 0 wake / 1 still / 2 asleep / 3 up code, verbatim. Not a stage.
//!
//! Each response also carries the day's overlays (the main sleep that overlaps it and its workouts),
//! the most recent day with heart-rate data, and a plain reason whenever there are no points.

use chrono::{FixedOffset, NaiveDate, TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use super::features::{blocking, open_store};

const STRAP: &str = "my-whoop";
const COMPUTED: &str = "my-whoop-noop";
const JST_SECS: i32 = 9 * 3600;
const DAY: i64 = 86_400;
/// NOOP's logical day rolls over at 04:00, so just after midnight still shows the night being lived.
const ROLLOVER_HOUR: i64 = 4;
/// NOOP `FullDayChartView.reload` asks for about this many points.
const DEFAULT_TARGET: u32 = 600;
/// NOOP reads at most this many rows per source for one window.
const ROW_CAP: i64 = 200_000;
/// A pan can reach the shown day and the two before it (NOOP #986); a window never spans more.
const PAN_DAYS_BACK: i64 = 2;
const MIN_WINDOW: i64 = 60;
/// Heart rate outside this range (bpm) is a contact or decode artefact, not a heartbeat; it is dropped.
pub(crate) const HR_PLAUSIBLE: (i64, i64) = (25, 250);
const RR_MIN_MS: f64 = 300.0;
const RR_MAX_MS: f64 = 2000.0;
const ECTOPIC_THRESHOLD: f64 = 0.20;
const ECTOPIC_RADIUS: usize = 2;
const MIN_BEATS_PER_WINDOW: usize = 8;
const SKIN_TEMP_ANCHOR_RAW: f64 = 826.0;
const SKIN_TEMP_ANCHOR_C: f64 = 33.0;
const SKIN_TEMP_SLOPE: f64 = 0.05;
/// NOOP's worn gate (°C): outside it the strap isn't reading skin (loose or off), so the line breaks there.
const SKIN_TEMP_PLAUSIBLE: (f64, f64) = (28.0, 42.0);

pub const METRICS: &[&str] = &[
    "hr",
    "hrv",
    "spo2",
    "skinTemp",
    "respiration",
    "motion",
    "bandSleepState",
];
const NOTHING_YET: &str = "Nothing offloaded for this window yet.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TimelinePoint {
    pub ts: i64,
    pub value: f64,
    /// Bucketed points only: the lowest and highest reading inside the bucket (the spread an average hides).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lo: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hi: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSpan {
    pub start: i64,
    pub end: i64,
    /// Sleep: its length as "h:mm". Workout: the sport.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSeries {
    pub metric: String,
    /// The local (JST) calendar day shown, `YYYY-MM-DD`.
    pub day: String,
    pub day_start: i64,
    pub day_end: i64,
    /// The window actually read (clamped to the pan bounds).
    pub window_start: i64,
    pub window_end: i64,
    pub points: Vec<TimelinePoint>,
    /// True when the points are raw seconds; false when they are `bucket_seconds` averages.
    pub is_raw: bool,
    pub bucket_seconds: u32,
    /// Windowed rMSSD only: the trailing window width in seconds.
    pub hrv_window_seconds: Option<u32>,
    pub unit: String,
    /// Why there are no points, in plain words. `None` when there are points.
    pub empty_reason: Option<String>,
    pub sleep: Option<TimelineSpan>,
    pub workouts: Vec<TimelineSpan>,
    /// The most recent logical day with heart-rate data, if any.
    pub latest_day: Option<String>,
    /// Today's logical day; the view never steps past it.
    pub today: String,
    pub source: String,
}

fn jst() -> FixedOffset {
    FixedOffset::east_opt(JST_SECS).expect("JST offset")
}

/// The logical JST day of an instant (04:00 rollover).
pub(crate) fn logical_day(ts: i64) -> String {
    let t = jst()
        .timestamp_opt(ts - ROLLOVER_HOUR * 3600, 0)
        .single()
        .unwrap_or_else(|| jst().timestamp_opt(0, 0).unwrap());
    t.format("%Y-%m-%d").to_string()
}

/// JST midnight of a `YYYY-MM-DD` day as unix seconds.
fn day_start_of(day: &str) -> Option<i64> {
    let d = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    jst()
        .from_local_datetime(&d.and_hms_opt(0, 0, 0)?)
        .single()
        .map(|t| t.timestamp())
}

/// NOOP `timelineBucketSeconds`: about `target` points over `span`, floored at 1 s (raw) and snapped up
/// to a friendly step so adjacent zoom levels reuse bucket edges.
pub(crate) fn bucket_seconds(span: i64, target: u32) -> u32 {
    let ideal = span.max(1) / i64::from(target.max(1));
    if ideal <= 1 {
        return 1;
    }
    const STEPS: [u32; 11] = [2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    STEPS
        .iter()
        .copied()
        .find(|s| i64::from(*s) >= ideal)
        .unwrap_or(3600)
}

/// NOOP `hrvRollingWindowSec`: ~1/30 of the span, clamped to 2–10 minutes.
pub(crate) fn hrv_window_seconds(span: i64) -> i64 {
    (span.max(1) / 30).clamp(120, 600)
}

fn median(v: &[f64]) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.total_cmp(b));
    let n = s.len();
    match n {
        0 => 0.0,
        _ if n % 2 == 1 => s[n / 2],
        _ => (s[n / 2 - 1] + s[n / 2]) / 2.0,
    }
}

/// NOOP `cleanRRGapAware`: range filter, then Malik ectopic rejection over the survivors, keeping whether
/// each survivor was adjacent to its predecessor in the original series.
pub(crate) fn clean_rr_gap_aware(rr: &[f64]) -> (Vec<f64>, Vec<bool>) {
    let (idx, val): (Vec<usize>, Vec<f64>) = rr
        .iter()
        .copied()
        .enumerate()
        .filter(|(_, v)| (RR_MIN_MS..=RR_MAX_MS).contains(v))
        .unzip();
    let mut kept: Vec<(usize, f64)> = Vec::with_capacity(val.len());
    if val.len() <= ECTOPIC_RADIUS {
        kept.extend(idx.iter().copied().zip(val.iter().copied()));
    } else {
        for i in 0..val.len() {
            let lo = i.saturating_sub(ECTOPIC_RADIUS);
            let hi = (i + ECTOPIC_RADIUS).min(val.len() - 1);
            let neighbours: Vec<f64> = (lo..=hi).filter(|j| *j != i).map(|j| val[j]).collect();
            let keep = if neighbours.len() < 2 {
                true
            } else {
                let med = median(&neighbours);
                med <= 0.0 || (val[i] - med).abs() / med <= ECTOPIC_THRESHOLD
            };
            if keep {
                kept.push((idx[i], val[i]));
            }
        }
    }
    let contiguous = (0..kept.len())
        .map(|i| i > 0 && kept[i].0 == kept[i - 1].0 + 1)
        .collect();
    (kept.into_iter().map(|(_, v)| v).collect(), contiguous)
}

/// NOOP `rmssdGapAware`: only successive differences between originally adjacent beats count.
pub(crate) fn rmssd_gap_aware(nn: &[f64], contiguous: &[bool]) -> Option<f64> {
    let (mut sum, mut n) = (0.0, 0u32);
    for i in 1..nn.len() {
        if contiguous[i] {
            let d = nn[i] - nn[i - 1];
            sum += d * d;
            n += 1;
        }
    }
    (n > 0).then(|| (sum / f64::from(n)).sqrt())
}

/// NOOP `HRVAnalyzer.rollingRmssd`: beats sorted by time (stable), a trailing `window`-second window
/// ending at each beat, one point at most every `step` seconds, and only windows with enough clean beats.
pub(crate) fn rolling_rmssd(rr: &[(i64, f64)], window: i64, step: i64) -> Vec<TimelinePoint> {
    if window <= 0 || rr.len() < MIN_BEATS_PER_WINDOW {
        return vec![];
    }
    let mut sorted = rr.to_vec();
    sorted.sort_by_key(|(ts, _)| *ts);
    let (mut out, mut last, mut left) = (Vec::new(), None::<i64>, 0usize);
    for right in 0..sorted.len() {
        let edge = sorted[right].0;
        while left < right && edge - sorted[left].0 >= window {
            left += 1;
        }
        if step > 0 && last.is_some_and(|l| edge - l < step) {
            continue;
        }
        let raw: Vec<f64> = sorted[left..=right].iter().map(|(_, v)| *v).collect();
        let (nn, contiguous) = clean_rr_gap_aware(&raw);
        if nn.len() < MIN_BEATS_PER_WINDOW {
            continue;
        }
        if let Some(r) = rmssd_gap_aware(&nn, &contiguous) {
            out.push(TimelinePoint {
                lo: None,
                hi: None,
                ts: edge,
                value: r,
            });
            last = Some(edge);
        }
    }
    out
}

/// Mean-bin points onto a `bucket`-second grid (NOOP `downsampleToBuckets`).
pub(crate) fn downsample(points: &[TimelinePoint], bucket: u32) -> Vec<TimelinePoint> {
    let b = i64::from(bucket.max(1));
    let mut sums: BTreeMap<i64, (f64, u32, f64, f64)> = BTreeMap::new();
    for p in points {
        let e = sums.entry(p.ts.div_euclid(b) * b).or_insert((
            0.0,
            0,
            f64::INFINITY,
            f64::NEG_INFINITY,
        ));
        e.0 += p.value;
        e.1 += 1;
        e.2 = e.2.min(p.lo.unwrap_or(p.value));
        e.3 = e.3.max(p.hi.unwrap_or(p.value));
    }
    sums.into_iter()
        .map(|(ts, (s, n, lo, hi))| TimelinePoint {
            lo: (n > 1).then_some(lo),
            hi: (n > 1).then_some(hi),
            ts,
            value: s / f64::from(n),
        })
        .collect()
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

fn rows(
    c: &Connection,
    sql: &str,
    from: i64,
    to: i64,
    map: impl Fn(&rusqlite::Row) -> rusqlite::Result<Option<TimelinePoint>>,
) -> Result<Vec<TimelinePoint>, String> {
    let mut st = c.prepare(sql).map_err(|e| e.to_string())?;
    let it = st
        .query_map(params![STRAP, from, to, ROW_CAP], map)
        .map_err(|e| e.to_string())?;
    Ok(it.filter_map(|r| r.ok().flatten()).collect())
}

fn hr_series(
    c: &Connection,
    from: i64,
    to: i64,
    bucket: u32,
) -> Result<Vec<TimelinePoint>, String> {
    let (lo, hi) = HR_PLAUSIBLE;
    if bucket <= 1 {
        let mut st = c
            .prepare("SELECT ts, bpm FROM hrSample WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 AND bpm BETWEEN ?4 AND ?5 ORDER BY ts LIMIT ?6")
            .map_err(|e| e.to_string())?;
        let it = st
            .query_map(params![STRAP, from, to, lo, hi, ROW_CAP], |r| {
                Ok(TimelinePoint {
                    lo: None,
                    hi: None,
                    ts: r.get(0)?,
                    value: r.get::<_, i64>(1)? as f64,
                })
            })
            .map_err(|e| e.to_string())?;
        return Ok(it.filter_map(Result::ok).collect());
    }
    let mut st = c
        .prepare("SELECT (ts / ?4) * ?4 AS b, AVG(bpm), MIN(bpm), MAX(bpm), COUNT(*) FROM hrSample WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 AND bpm BETWEEN ?5 AND ?6 GROUP BY b ORDER BY b")
        .map_err(|e| e.to_string())?;
    let it = st
        .query_map(params![STRAP, from, to, bucket, lo, hi], |r| {
            let n: i64 = r.get(4)?;
            Ok(TimelinePoint {
                ts: r.get(0)?,
                value: r.get(1)?,
                lo: (n > 1)
                    .then(|| r.get::<_, i64>(2).map(|v| v as f64))
                    .transpose()?,
                hi: (n > 1)
                    .then(|| r.get::<_, i64>(3).map(|v| v as f64))
                    .transpose()?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(it.filter_map(Result::ok).collect())
}

/// RR intervals for the window, one source channel per UTC hour (the one with the most beats there, so
/// beats a strap stored on two channels are never merged), `tsSuspect` rows left out.
fn rr_rows(c: &Connection, from: i64, to: i64) -> Result<Vec<(i64, f64)>, String> {
    let mut st = c
        .prepare("SELECT ts, rrMs, srcChannel FROM rrInterval WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 AND (tsSuspect IS NULL OR tsSuspect <> 1) ORDER BY ts, ord, seq LIMIT ?4")
        .map_err(|e| e.to_string())?;
    let all: Vec<(i64, f64, Option<i64>)> = st
        .query_map(params![STRAP, from, to, ROW_CAP], |r| {
            Ok((r.get(0)?, r.get::<_, i64>(1)? as f64, r.get(2)?))
        })
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    let mut counts: BTreeMap<(i64, Option<i64>), usize> = BTreeMap::new();
    for (ts, _, ch) in &all {
        *counts.entry((ts.div_euclid(3600), *ch)).or_default() += 1;
    }
    let mut pick: BTreeMap<i64, (Option<i64>, usize)> = BTreeMap::new();
    for ((hour, ch), n) in counts {
        let e = pick.entry(hour).or_insert((ch, n));
        if n > e.1 {
            *e = (ch, n);
        }
    }
    Ok(all
        .into_iter()
        .filter(|(ts, _, ch)| pick.get(&ts.div_euclid(3600)).is_some_and(|p| p.0 == *ch))
        .map(|(ts, v, _)| (ts, v))
        .collect())
}

/// NOOP `Whoop4SkinTemp.deviceAnchorRaw` (#938): the strap's own worn anchor is the median of in-band raws
/// (550–2040) over the scoring window, trusted from 100 samples; fewer → the global 826. Taisun 2026-12-09: the
/// timeline used only the global anchor, so his strap (worn ~770) read ~22 °C overnight against a daily 34 °C.
const SKIN_WORN_RAW: (i64, i64) = (550, 2040);
const SKIN_MIN_ANCHOR_SAMPLES: usize = 100;
const SKIN_ANCHOR_DAYS: i64 = 21;

pub(crate) fn device_anchor_raw(mut raws: Vec<i64>) -> Option<f64> {
    raws.retain(|r| (SKIN_WORN_RAW.0..=SKIN_WORN_RAW.1).contains(r));
    if raws.len() < SKIN_MIN_ANCHOR_SAMPLES {
        return None;
    }
    raws.sort_unstable();
    let n = raws.len();
    Some(if n % 2 == 1 {
        raws[n / 2] as f64
    } else {
        (raws[n / 2 - 1] + raws[n / 2]) as f64 / 2.0
    })
}

/// The anchor learned from the `SKIN_ANCHOR_DAYS` before `to`, one in-band reading a minute (cheap and plenty).
fn skin_anchor(c: &Connection, to: i64) -> f64 {
    let raws: Vec<i64> = c
        .prepare("SELECT raw FROM skinTempSample WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 AND ts % 60 = 0 AND raw BETWEEN ?4 AND ?5")
        .and_then(|mut st| {
            st.query_map(params![STRAP, to - SKIN_ANCHOR_DAYS * 86_400, to, SKIN_WORN_RAW.0, SKIN_WORN_RAW.1], |r| r.get(0))
                .map(|it| it.filter_map(Result::ok).collect())
        })
        .unwrap_or_default();
    device_anchor_raw(raws).unwrap_or(SKIN_TEMP_ANCHOR_RAW)
}

fn skin_temp_c(raw: i64, anchor: f64) -> Option<f64> {
    let c = SKIN_TEMP_ANCHOR_C + (raw as f64 - anchor) * SKIN_TEMP_SLOPE;
    (SKIN_TEMP_PLAUSIBLE.0..=SKIN_TEMP_PLAUSIBLE.1)
        .contains(&c)
        .then_some(c)
}

/// Raw points for a non-heart-rate metric (`Err` = a plain reason the store can't have them).
fn raw_metric(
    c: &Connection,
    metric: &str,
    from: i64,
    to: i64,
    span: i64,
) -> Result<Result<Vec<TimelinePoint>, String>, String> {
    let need = |t: &str| table_exists(c, t);
    let window = "WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 ORDER BY ts LIMIT ?4";
    Ok(Ok(match metric {
        "hrv" => {
            if !need("rrInterval") {
                return Ok(Err("No beat-to-beat data in the health store yet.".into()));
            }
            let rr = rr_rows(c, from, to)?;
            let w = hrv_window_seconds(span);
            let pts = rolling_rmssd(&rr, w, (w / 8).max(1));
            if pts.is_empty() && !rr.is_empty() {
                return Ok(Err(
                    "Not enough clean beat-to-beat data in this window for rMSSD.".into(),
                ));
            }
            pts
        }
        "spo2" => {
            if !need("spo2Sample") {
                return Ok(Err("No SpO₂ readings in the health store yet.".into()));
            }
            rows(
                c,
                &format!("SELECT ts, red, ir FROM spo2Sample {window}"),
                from,
                to,
                |r| {
                    let (red, ir): (i64, i64) = (r.get(1)?, r.get(2)?);
                    Ok((ir > 0).then(|| TimelinePoint {
                        lo: None,
                        hi: None,
                        ts: r.get(0).unwrap_or_default(),
                        value: red as f64 / ir as f64,
                    }))
                },
            )?
        }
        "skinTemp" => {
            if !need("skinTempSample") {
                return Ok(Err(
                    "No skin temperature readings in the health store yet.".into()
                ));
            }
            let anchor = skin_anchor(c, to);
            rows(
                c,
                &format!("SELECT ts, raw FROM skinTempSample {window}"),
                from,
                to,
                |r| {
                    Ok(skin_temp_c(r.get(1)?, anchor).map(|v| TimelinePoint {
                        lo: None,
                        hi: None,
                        ts: r.get(0).unwrap_or_default(),
                        value: v,
                    }))
                },
            )?
        }
        "respiration" => {
            if !need("respSample") {
                return Ok(Err("No respiration signal in the health store yet.".into()));
            }
            rows(
                c,
                &format!("SELECT ts, raw FROM respSample {window}"),
                from,
                to,
                |r| {
                    Ok(Some(TimelinePoint {
                        lo: None,
                        hi: None,
                        ts: r.get(0)?,
                        value: r.get::<_, i64>(1)? as f64,
                    }))
                },
            )?
        }
        "motion" => {
            if !need("gravitySample") {
                return Ok(Err("No motion readings in the health store yet.".into()));
            }
            rows(
                c,
                &format!("SELECT ts, x, y, z FROM gravitySample {window}"),
                from,
                to,
                |r| {
                    let (x, y, z): (f64, f64, f64) = (r.get(1)?, r.get(2)?, r.get(3)?);
                    Ok(Some(TimelinePoint {
                        lo: None,
                        hi: None,
                        ts: r.get(0)?,
                        value: (x * x + y * y + z * z).sqrt(),
                    }))
                },
            )?
        }
        "bandSleepState" => {
            if !need("sleepStateSample") {
                return Ok(Err("This strap doesn't report its own sleep state.".into()));
            }
            rows(
                c,
                &format!("SELECT ts, state FROM sleepStateSample {window}"),
                from,
                to,
                |r| {
                    Ok(Some(TimelinePoint {
                        lo: None,
                        hi: None,
                        ts: r.get(0)?,
                        value: r.get::<_, i64>(1)? as f64,
                    }))
                },
            )?
        }
        _ => return Err("That metric isn't on the Deep Timeline.".into()),
    }))
}

fn unit_of(metric: &str) -> &'static str {
    match metric {
        "hr" => "bpm",
        "hrv" => "ms",
        "skinTemp" => "°C",
        "motion" => "g",
        _ => "",
    }
}

fn hm(secs: i64) -> String {
    let s = secs.max(0);
    format!("{}:{:02}", s / 3600, (s % 3600) / 60)
}

/// The longest sleep overlapping the day (NOOP `OverviewHRChart.mainSleep`) and the day's workouts.
fn overlays(c: &Connection, start: i64, end: i64) -> (Option<TimelineSpan>, Vec<TimelineSpan>) {
    let sleep = c
        .prepare("SELECT COALESCE(startTsAdjusted, startTs), endTs FROM sleepSession WHERE deviceId IN (?1, ?2) AND endTs > ?3 AND COALESCE(startTsAdjusted, startTs) < ?4")
        .and_then(|mut st| st.query_map(params![STRAP, COMPUTED, start, end], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|(s, e)| e > s)
        .max_by_key(|(s, e)| e - s)
        .map(|(s, e)| TimelineSpan { start: s, end: e, label: hm(e - s) });
    let mut seen = std::collections::BTreeSet::new();
    let workouts = c
        .prepare("SELECT startTs, endTs, sport FROM workout WHERE endTs > ?1 AND startTs < ?2 ORDER BY startTs")
        .and_then(|mut st| st.query_map(params![start, end], |r| Ok(TimelineSpan { start: r.get(0)?, end: r.get(1)?, label: r.get(2)? }))?.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|w| w.end > w.start && seen.insert((w.start / 60, w.label.to_lowercase())))
        .collect();
    (sleep, workouts)
}

fn latest_hr_day(c: &Connection) -> Option<String> {
    let (lo, hi) = HR_PLAUSIBLE;
    c.query_row(
        "SELECT MAX(ts) FROM hrSample WHERE deviceId = ?1 AND bpm BETWEEN ?2 AND ?3",
        params![STRAP, lo, hi],
        |r| r.get::<_, Option<i64>>(0),
    )
    .ok()
    .flatten()
    .map(logical_day)
}

/// The read behind `noop_timeline_series`. `day` None → the most recent day with heart rate (else today).
/// A future day is clamped to today; the window is clamped to the shown day and the two before it.
pub(crate) fn timeline_core(
    c: &Connection,
    day: Option<&str>,
    metric: &str,
    start: Option<i64>,
    end: Option<i64>,
    target: Option<u32>,
    now: i64,
) -> Result<TimelineSeries, String> {
    if !METRICS.contains(&metric) {
        return Err("That metric isn't on the Deep Timeline.".into());
    }
    let today = logical_day(now);
    let latest_day = latest_hr_day(c);
    let mut day = match day {
        Some(d) => d.to_string(),
        None => latest_day.clone().unwrap_or_else(|| today.clone()),
    };
    if day > today {
        day = today.clone();
    }
    let day_start = day_start_of(&day)
        .ok_or_else(|| "That day couldn't be read. Pick another day.".to_string())?;
    let day_end = day_start + DAY;
    let lo_bound = day_start - PAN_DAYS_BACK * DAY;
    let mut from = start.unwrap_or(day_start).clamp(lo_bound, day_end);
    let mut to = end.unwrap_or(day_end).clamp(lo_bound, day_end);
    if to - from < MIN_WINDOW {
        to = (from + MIN_WINDOW).min(day_end);
        from = to - MIN_WINDOW;
    }
    let span = to - from;
    let target = target.unwrap_or(DEFAULT_TARGET).clamp(50, 2000);
    let bucket = bucket_seconds(span, target);
    let is_raw = bucket <= 1;

    let (points, mut reason) = if metric == "hr" {
        (hr_series(c, from, to, bucket)?, None)
    } else {
        match raw_metric(c, metric, from, to, span)? {
            Ok(raw) => (
                if is_raw {
                    raw
                } else {
                    downsample(&raw, bucket)
                },
                None,
            ),
            Err(why) => (vec![], Some(why)),
        }
    };
    if points.is_empty() && reason.is_none() {
        reason = Some(NOTHING_YET.into());
    }
    let (sleep, workouts) = overlays(c, day_start, day_end);
    Ok(TimelineSeries {
        metric: metric.into(),
        day,
        day_start,
        day_end,
        window_start: from,
        window_end: to,
        is_raw: is_raw && !points.is_empty(),
        bucket_seconds: if is_raw { 1 } else { bucket },
        hrv_window_seconds: (metric == "hrv").then(|| hrv_window_seconds(span) as u32),
        unit: unit_of(metric).into(),
        empty_reason: if points.is_empty() { reason } else { None },
        points,
        sleep,
        workouts,
        latest_day,
        today,
        source: "My WHOOP".into(),
    })
}

/// Deep Timeline: one metric for one day (or a zoomed window of it), at a resolution that fits
/// about `target_points` points.
#[tauri::command]
#[specta::specta]
pub async fn noop_timeline_series(
    day: Option<String>,
    metric: String,
    start_ts: Option<i64>,
    end_ts: Option<i64>,
    target_points: Option<u32>,
) -> Result<TimelineSeries, String> {
    let now = Utc::now().timestamp();
    blocking(move || {
        timeline_core(
            &open_store()?,
            day.as_deref(),
            &metric,
            start_ts,
            end_ts,
            target_points,
            now,
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY0: &str = "2026-12-01";

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("testdata/noop-schema-min.sql"))
            .unwrap();
        c.execute_batch(super::super::store::SCHEMA).unwrap();
        c
    }

    fn start() -> i64 {
        day_start_of(DAY0).unwrap()
    }

    /// A worn day: 1 Hz heart rate for 24 h, 60 bpm with a 120 bpm hour at 10:00, plus two artefacts.
    fn worn_day(c: &mut Connection) {
        let s = start();
        let tx = c.transaction().unwrap();
        {
            let mut ins = tx
                .prepare("INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, ?2)")
                .unwrap();
            for i in 0..DAY {
                let bpm = if (10 * 3600..11 * 3600).contains(&i) {
                    120
                } else {
                    60
                };
                ins.execute(params![s + i, bpm]).unwrap();
            }
        }
        tx.execute("UPDATE hrSample SET bpm = 0 WHERE ts = ?1", [s + 5])
            .unwrap();
        tx.execute("UPDATE hrSample SET bpm = 400 WHERE ts = ?1", [s + 6])
            .unwrap();
        tx.commit().unwrap();
    }

    #[test]
    fn skin_temp_uses_the_straps_own_worn_anchor_like_noop() {
        // Fewer than 100 worn readings: NOOP's global anchor.
        assert_eq!(device_anchor_raw(vec![770; 99]), None);
        // Doff floor and saturation stay out of the median.
        let mut raws = vec![770; 150];
        raws.extend([509, 520, 2047, 2047]);
        assert_eq!(device_anchor_raw(raws), Some(770.0));
        assert_eq!(device_anchor_raw(vec![760, 780].repeat(60)), Some(770.0));
        let c = db();
        let s = start();
        for i in 0..200 {
            c.execute(
                "INSERT INTO skinTempSample (deviceId, ts, raw) VALUES ('my-whoop', ?1, 770)",
                [s + i * 60],
            )
            .unwrap();
        }
        let r = timeline_core(&c, Some(DAY0), "skinTemp", None, None, None, s + 2 * DAY).unwrap();
        assert!(
            r.points.iter().all(|p| (p.value - 33.0).abs() < 1e-9),
            "{:?}",
            r.points.first()
        );
    }

    #[test]
    fn buckets_carry_their_spread_and_raw_seconds_do_not() {
        let mut c = db();
        worn_day(&mut c);
        // The bucket straddling 11:00 holds 120s and 60s: the line is its average, lo/hi its real spread.
        let edge = start() + 11 * 3600 - 150;
        c.execute("UPDATE hrSample SET bpm = 150 WHERE ts = ?1", [edge])
            .unwrap();
        let r = timeline_core(&c, Some(DAY0), "hr", None, None, None, start() + 2 * DAY).unwrap();
        let b = r
            .points
            .iter()
            .find(|p| p.ts == start() + 11 * 3600 - 300)
            .unwrap();
        assert_eq!((b.lo, b.hi), (Some(120.0), Some(150.0)));
        let flat = r.points.iter().find(|p| p.ts == start() + 3600).unwrap();
        assert_eq!((flat.lo, flat.hi), (Some(60.0), Some(60.0)));
        let raw = timeline_core(
            &c,
            Some(DAY0),
            "hr",
            Some(start() + 3600),
            Some(start() + 3660),
            None,
            start() + 2 * DAY,
        )
        .unwrap();
        assert!(raw.is_raw && raw.points.iter().all(|p| p.lo.is_none() && p.hi.is_none()));
        let d = downsample(
            &[
                TimelinePoint {
                    ts: 0,
                    value: 1.0,
                    lo: None,
                    hi: None,
                },
                TimelinePoint {
                    ts: 10,
                    value: 3.0,
                    lo: None,
                    hi: None,
                },
                TimelinePoint {
                    ts: 70,
                    value: 5.0,
                    lo: None,
                    hi: None,
                },
            ],
            60,
        );
        assert_eq!((d[0].value, d[0].lo, d[0].hi), (2.0, Some(1.0), Some(3.0)));
        assert_eq!((d[1].lo, d[1].hi), (None, None));
    }

    #[test]
    fn bucket_steps_match_noop() {
        assert_eq!(bucket_seconds(86_400, 600), 300); // 144 s ideal → snapped to 300
        assert_eq!(bucket_seconds(600, 600), 1);
        assert_eq!(bucket_seconds(1200, 600), 2);
        assert_eq!(bucket_seconds(4 * 86_400, 600), 600);
        assert_eq!(bucket_seconds(10_000_000, 600), 3600);
        assert_eq!(hrv_window_seconds(86_400), 600);
        assert_eq!(hrv_window_seconds(600), 120);
        assert_eq!(hrv_window_seconds(9000), 300);
    }

    #[test]
    fn day_scale_is_bucketed_and_never_loads_raw() {
        let mut c = db();
        worn_day(&mut c);
        let r = timeline_core(&c, Some(DAY0), "hr", None, None, None, start() + 2 * DAY).unwrap();
        assert!(!r.is_raw);
        assert_eq!(r.bucket_seconds, 300);
        assert!(r.points.len() <= 289, "{} points", r.points.len());
        assert!(r.points.len() >= 288);
        let ten = r
            .points
            .iter()
            .find(|p| p.ts == start() + 10 * 3600)
            .unwrap();
        assert!((ten.value - 120.0).abs() < 1e-9);
        assert!(
            r.points.iter().all(|p| (59.0..=121.0).contains(&p.value)),
            "artefacts leaked into a bucket"
        );
        assert_eq!(r.empty_reason, None);
        assert_eq!(r.latest_day.as_deref(), Some(DAY0));
    }

    #[test]
    fn zoom_scale_reads_raw_seconds_and_drops_implausible_bpm() {
        let mut c = db();
        worn_day(&mut c);
        let s = start();
        let r = timeline_core(
            &c,
            Some(DAY0),
            "hr",
            Some(s),
            Some(s + 300),
            None,
            s + 2 * DAY,
        )
        .unwrap();
        assert!(r.is_raw);
        assert_eq!(r.bucket_seconds, 1);
        assert_eq!(r.points.len(), 301 - 2); // 0 bpm and 400 bpm are dropped
        assert!(r.points.iter().all(|p| p.ts != s + 5 && p.ts != s + 6));
        assert!(r.points.windows(2).all(|w| w[0].ts < w[1].ts));
    }

    #[test]
    fn empty_window_says_why_and_future_day_clamps_to_today() {
        let c = db();
        let now = start() + 12 * 3600;
        let r = timeline_core(&c, Some("2030-01-01"), "hr", None, None, None, now).unwrap();
        assert_eq!(r.day, DAY0);
        assert!(r.points.is_empty());
        assert_eq!(r.empty_reason.as_deref(), Some(NOTHING_YET));
        assert_eq!(r.latest_day, None);
        let band = timeline_core(&c, Some(DAY0), "bandSleepState", None, None, None, now).unwrap();
        assert_eq!(
            band.empty_reason.as_deref(),
            Some("This strap doesn't report its own sleep state.")
        );
        assert!(timeline_core(&c, Some(DAY0), "ouraMovement", None, None, None, now).is_err());
    }

    #[test]
    fn opens_on_latest_day_and_window_is_clamped() {
        let mut c = db();
        worn_day(&mut c);
        let now = start() + 5 * DAY;
        let r = timeline_core(&c, None, "hr", None, None, None, now).unwrap();
        assert_eq!(r.day, DAY0);
        assert_eq!(r.today, logical_day(now));
        let wide = timeline_core(
            &c,
            Some(DAY0),
            "hr",
            Some(start() - 10 * DAY),
            Some(start() + 9 * DAY),
            None,
            now,
        )
        .unwrap();
        assert_eq!(
            (wide.window_start, wide.window_end),
            (start() - 2 * DAY, start() + DAY)
        );
    }

    #[test]
    fn logical_day_rolls_over_at_four() {
        let s = start();
        assert_eq!(logical_day(s + 3 * 3600), "2026-11-30");
        assert_eq!(logical_day(s + 4 * 3600), DAY0);
    }

    #[test]
    fn windowed_rmssd_matches_hand_math_and_rejects_ectopics() {
        // Alternating 1000/1040 ms beats: every successive difference is 40 ms, so rMSSD = 40.
        let beats: Vec<(i64, f64)> = (0..300)
            .map(|i| (1_000 + i, if i % 2 == 0 { 1000.0 } else { 1040.0 }))
            .collect();
        let pts = rolling_rmssd(&beats, 120, 15);
        assert!(!pts.is_empty());
        assert!(pts.iter().all(|p| (p.value - 40.0).abs() < 1e-9));
        assert!(pts.windows(2).all(|w| w[1].ts - w[0].ts >= 15));
        // One ectopic beat (400 ms) is rejected and its neighbours' difference isn't spliced in.
        let mut ect = beats.clone();
        ect[150].1 = 400.0;
        let (nn, contiguous) = clean_rr_gap_aware(&ect.iter().map(|b| b.1).collect::<Vec<_>>());
        assert_eq!(nn.len(), 299);
        assert!(!contiguous[150]);
        assert!((rmssd_gap_aware(&nn, &contiguous).unwrap() - 40.0).abs() < 1e-9);
        // Too few beats emit nothing rather than a noisy spike.
        assert!(rolling_rmssd(&beats[..7], 120, 15).is_empty());
    }

    #[test]
    fn hrv_series_reads_rr_and_says_why_when_too_sparse() {
        let c = db();
        let s = start() + 3600;
        for i in 0..600 {
            c.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq, srcChannel) VALUES ('my-whoop', ?1, ?2, 0, 1)", params![s + i, if i % 2 == 0 { 1000 } else { 1040 }]).unwrap();
            // A second channel holding fewer beats in the same hour is never merged in.
            if i % 10 == 0 {
                c.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq, srcChannel) VALUES ('my-whoop', ?1, 700, 1, 2)", params![s + i]).unwrap();
            }
        }
        c.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq, srcChannel, tsSuspect) VALUES ('my-whoop', ?1, 1800, 2, 1, 1)", params![s + 300]).unwrap();
        let r = timeline_core(
            &c,
            Some(DAY0),
            "hrv",
            Some(s),
            Some(s + 1200),
            None,
            s + DAY,
        )
        .unwrap();
        assert_eq!(r.hrv_window_seconds, Some(120));
        assert!(!r.points.is_empty());
        assert!(
            r.points.iter().all(|p| (p.value - 40.0).abs() < 1e-9),
            "{:?}",
            r.points.first()
        );
        assert_eq!(r.unit, "ms");
        let sparse = Connection::open_in_memory().unwrap();
        sparse
            .execute_batch(include_str!("testdata/noop-schema-min.sql"))
            .unwrap();
        for i in 0..5 {
            sparse.execute("INSERT INTO rrInterval (deviceId, ts, rrMs, seq) VALUES ('my-whoop', ?1, 1000, 0)", params![s + i * 60]).unwrap();
        }
        let none = timeline_core(
            &sparse,
            Some(DAY0),
            "hrv",
            Some(s),
            Some(s + 1200),
            None,
            s + DAY,
        )
        .unwrap();
        assert!(none.points.is_empty());
        assert_eq!(
            none.empty_reason.as_deref(),
            Some("Not enough clean beat-to-beat data in this window for rMSSD.")
        );
    }

    #[test]
    fn other_metrics_map_like_noop_and_downsample_at_day_scale() {
        let c = db();
        let s = start();
        for i in 0..3600 {
            c.execute("INSERT INTO gravitySample (deviceId, ts, x, y, z) VALUES ('my-whoop', ?1, 0.0, 0.6, 0.8)", [s + i]).unwrap();
        }
        c.execute(
            "INSERT INTO skinTempSample (deviceId, ts, raw) VALUES ('my-whoop', ?1, 846)",
            [s],
        )
        .unwrap();
        c.execute(
            "INSERT INTO skinTempSample (deviceId, ts, raw) VALUES ('my-whoop', ?1, 5000)",
            [s + 1],
        )
        .unwrap();
        c.execute(
            "INSERT INTO spo2Sample (deviceId, ts, red, ir) VALUES ('my-whoop', ?1, 500, 1000)",
            [s],
        )
        .unwrap();
        c.execute(
            "INSERT INTO spo2Sample (deviceId, ts, red, ir) VALUES ('my-whoop', ?1, 500, 0)",
            [s + 1],
        )
        .unwrap();
        let now = s + DAY;
        let m = timeline_core(&c, Some(DAY0), "motion", None, None, None, now).unwrap();
        assert!(!m.is_raw);
        assert_eq!(m.points.len(), 12); // one hour of 1 Hz rows in 300 s buckets
        assert!(m.points.iter().all(|p| (p.value - 1.0).abs() < 1e-9));
        let t =
            timeline_core(&c, Some(DAY0), "skinTemp", Some(s), Some(s + 60), None, now).unwrap();
        assert_eq!(
            t.points,
            vec![TimelinePoint {
                lo: None,
                hi: None,
                ts: s,
                value: 34.0
            }]
        );
        let o = timeline_core(&c, Some(DAY0), "spo2", Some(s), Some(s + 60), None, now).unwrap();
        assert_eq!(
            o.points,
            vec![TimelinePoint {
                lo: None,
                hi: None,
                ts: s,
                value: 0.5
            }]
        );
    }

    #[test]
    fn overlays_pick_the_main_sleep_and_dedupe_workouts() {
        let c = db();
        let s = start();
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('my-whoop', ?1, ?2)",
            params![s - 2 * 3600, s + 6 * 3600 + 30 * 60],
        )
        .unwrap();
        c.execute(
            "INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('my-whoop-noop', ?1, ?2)",
            params![s + 14 * 3600, s + 15 * 3600],
        )
        .unwrap();
        c.execute("INSERT INTO workout (deviceId, startTs, endTs, sport, source) VALUES ('my-whoop', ?1, ?2, 'Run', 'strap')", params![s + 17 * 3600, s + 18 * 3600]).unwrap();
        c.execute("INSERT INTO workout (deviceId, startTs, endTs, sport, source) VALUES ('my-whoop-noop', ?1, ?2, 'run', 'noop')", params![s + 17 * 3600 + 20, s + 18 * 3600]).unwrap();
        c.execute("INSERT INTO workout (deviceId, startTs, endTs, sport, source) VALUES ('my-whoop', ?1, ?2, 'Yoga', 'manual')", params![s + 3 * DAY, s + 3 * DAY + 600]).unwrap();
        let r = timeline_core(&c, Some(DAY0), "hr", None, None, None, s + DAY).unwrap();
        let sl = r.sleep.unwrap();
        assert_eq!((sl.start, sl.label.as_str()), (s - 2 * 3600, "8:30"));
        assert_eq!(r.workouts.len(), 1);
        assert_eq!(r.workouts[0].label, "Run");
    }
}
