//! What the Charge engine has learned (NOOP IntelligenceView's calibration detail): the personal baselines
//! Charge scores against and the WHOOP 4.0 skin-temperature anchor, recomputed read-only from Amara's store
//! with NOOP's own rules. Shown on the existing Intelligence card (`noop_charge_detail`); no new surface.
//!
//! - **Baselines** (NOOP `ChargeBaselines.resolve` + `Baselines.foldHistory`): nightly HRV, resting heart rate
//!   and respiration over the 21 days ending today (JST). The wearer's own computed nights (`<device>-noop`)
//!   are used once they hold 14 valid nights; before that, imported nights (`<device>`) seed the window and an
//!   imported value wins a shared day. Folded with NOOP's robust EWMA (winsorised at 3 spreads, hard outliers
//!   beyond 5 spreads ignored once settled, faster early adaptation for the first 8 nights), with NOOP's status:
//!   calibrating under 4 valid nights, provisional under 14, trusted from 14, stale after 14 nights without an
//!   update. A recalibration date NOOP saved (`noop.hrvBaselineEpoch`, `noop.recoveryBaselineEpoch` in the
//!   imported NOOP settings) drops older nights, as in NOOP.
//! - **Skin-temperature anchor** (NOOP `Whoop4SkinTemp.deviceAnchorRaw`): the median raw reading inside the worn
//!   band (550–2040) over the default 21-day scoring window, from at least 100 samples; otherwise NOOP's global
//!   anchor (826 → 33.0 °C) applies.
//! - The skin-temperature baseline itself is folded inside each scoring run and not stored: "Not in this build".

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

pub(crate) const WINDOW_DAYS: i64 = 21;
const HANDOFF_NIGHTS: u32 = 14;
const MIN_NIGHTS_SEED: u32 = 4;
const MIN_NIGHTS_TRUST: u32 = 14;
const STALE_DAYS: u32 = 14;
const EARLY_ADAPT_NIGHTS: u32 = 8;
const EARLY_HALF_LIFE_B: f64 = 3.0;
const EARLY_SPREAD_INFLATE: f64 = 2.5;
const WINSOR_K: f64 = 3.0;
const HARD_OUTLIER_K: f64 = 5.0;
const SKIN_WORN: (i64, i64) = (550, 2040);
const SKIN_MIN_SAMPLES: usize = 100;
const SKIN_GLOBAL_ANCHOR: f64 = 826.0;
const SKIN_READ_CAP: i64 = 200_000;
const SCORE_DAYS: i64 = 21;
const LOOKBACK_S: i64 = 30 * 3600;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Cfg {
    pub min: f64,
    pub max: f64,
    pub floor: f64,
    pub half_b: f64,
    pub half_s: f64,
}
pub(crate) const HRV: Cfg = Cfg {
    min: 5.0,
    max: 250.0,
    floor: 5.0,
    half_b: 14.0,
    half_s: 21.0,
};
pub(crate) const RHR: Cfg = Cfg {
    min: 30.0,
    max: 120.0,
    floor: 2.0,
    half_b: 14.0,
    half_s: 21.0,
};
pub(crate) const RESP: Cfg = Cfg {
    min: 4.0,
    max: 40.0,
    floor: 0.5,
    half_b: 14.0,
    half_s: 21.0,
};

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct State {
    pub baseline: f64,
    pub spread: f64,
    pub n_valid: u32,
    pub since_update: u32,
}

pub(crate) fn status(n: u32, since: u32) -> &'static str {
    if since > STALE_DAYS && n >= MIN_NIGHTS_SEED {
        "stale"
    } else if n < MIN_NIGHTS_SEED {
        "calibrating"
    } else if n < MIN_NIGHTS_TRUST {
        "provisional"
    } else {
        "trusted"
    }
}

fn lambda(half: f64) -> f64 {
    1.0 - 0.5f64.powf(1.0 / half)
}

/// NOOP `Baselines.update` (rejectHardOutliers on, as the Charge scorer folds).
pub(crate) fn update(state: Option<State>, value: Option<f64>, cfg: Cfg) -> State {
    let plausible = |v: f64| cfg.min <= v && v <= cfg.max;
    let Some(s) = state else {
        return match value {
            Some(v) if plausible(v) => State {
                baseline: v,
                spread: cfg.floor,
                n_valid: 1,
                since_update: 0,
            },
            _ => State {
                baseline: (cfg.min + cfg.max) / 2.0,
                spread: cfg.floor,
                n_valid: 0,
                since_update: 1,
            },
        };
    };
    let hold = State {
        since_update: s.since_update + 1,
        ..s
    };
    let Some(v) = value else { return hold };
    if !plausible(v) {
        return hold;
    }
    let young = s.n_valid < EARLY_ADAPT_NIGHTS;
    if s.n_valid >= MIN_NIGHTS_SEED && !young && (v - s.baseline).abs() > HARD_OUTLIER_K * s.spread
    {
        return State {
            since_update: 0,
            ..s
        };
    }
    if s.n_valid == 0 {
        return State {
            baseline: v,
            spread: cfg.floor,
            n_valid: 1,
            since_update: 0,
        };
    }
    let eff_spread = if young {
        s.spread * EARLY_SPREAD_INFLATE
    } else {
        s.spread
    };
    let lb = if young {
        lambda(EARLY_HALF_LIFE_B)
    } else {
        lambda(cfg.half_b)
    };
    let clamped = v.clamp(
        s.baseline - WINSOR_K * eff_spread,
        s.baseline + WINSOR_K * eff_spread,
    );
    let baseline = lb * clamped + (1.0 - lb) * s.baseline;
    let ls = lambda(cfg.half_s);
    let spread = cfg
        .floor
        .max(ls * (v - baseline).abs() + (1.0 - ls) * s.spread);
    State {
        baseline,
        spread,
        n_valid: s.n_valid + 1,
        since_update: 0,
    }
}

fn day_start_utc(day: &str) -> Option<i64> {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .ok()?
        .and_hms_opt(0, 0, 0)
        .map(|t| t.and_utc().timestamp())
}

/// NOOP `Baselines.foldHistory(values, dayKeys:, cfg:, baselineEpoch:)`: a night whose UTC day start is before the
/// recalibration instant is dropped (not held).
pub(crate) fn fold(values: &[(String, Option<f64>)], cfg: Cfg, epoch: Option<i64>) -> State {
    let mut st: Option<State> = None;
    for (day, v) in values {
        if let (Some(e), Some(d)) = (epoch, day_start_utc(day)) {
            if d < e {
                continue;
            }
        }
        st = Some(update(st, *v, cfg));
    }
    st.unwrap_or(State {
        baseline: (cfg.min + cfg.max) / 2.0,
        spread: cfg.floor,
        n_valid: 0,
        since_update: 0,
    })
}

fn add_days(day: &str, n: i64) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some(
        (d + chrono::Duration::days(n))
            .format("%Y-%m-%d")
            .to_string(),
    )
}

/// NOOP `ChargeBaselines.history`: own nights once they hold 14 valid nights, else imported seeding (imported wins a day).
pub(crate) fn history(
    imported: &BTreeMap<String, Option<f64>>,
    own: &BTreeMap<String, Option<f64>>,
    anchor: &str,
    cfg: Cfg,
    epoch: Option<i64>,
) -> (Vec<(String, Option<f64>)>, bool, u32, u32) {
    let Some(first) = add_days(anchor, -(WINDOW_DAYS - 1)) else {
        return (vec![], false, 0, 0);
    };
    let in_win = |d: &str| d >= first.as_str() && d <= anchor;
    let own_w: Vec<(String, Option<f64>)> = own
        .iter()
        .filter(|(d, _)| in_win(d))
        .map(|(d, v)| (d.clone(), *v))
        .collect();
    let own_valid = fold(&own_w, cfg, epoch).n_valid;
    let imp_w: BTreeMap<String, Option<f64>> = imported
        .iter()
        .filter(|(d, _)| in_win(d))
        .map(|(d, v)| (d.clone(), *v))
        .collect();
    if own_valid >= HANDOFF_NIGHTS || imp_w.is_empty() {
        return (own_w, false, own_valid, 0);
    }
    let imported_n = imp_w.len() as u32;
    let mut merged = imp_w;
    for (d, v) in own_w {
        if merged.get(&d).is_some_and(|x| x.is_some()) {
            continue;
        }
        merged.insert(d, v);
    }
    (merged.into_iter().collect(), true, own_valid, imported_n)
}

/// NOOP `Whoop4SkinTemp.deviceAnchorRaw`: median of in-band raws, or None under 100 samples.
pub(crate) fn device_anchor(raws: &[i64]) -> Option<f64> {
    let mut v: Vec<i64> = raws
        .iter()
        .copied()
        .filter(|r| (SKIN_WORN.0..=SKIN_WORN.1).contains(r))
        .collect();
    if v.len() < SKIN_MIN_SAMPLES {
        return None;
    }
    v.sort_unstable();
    let n = v.len();
    Some(if n % 2 == 1 {
        v[n / 2] as f64
    } else {
        (v[n / 2 - 1] + v[n / 2]) as f64 / 2.0
    })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BaselineView {
    pub label: String,
    pub unit: String,
    /// The personal centre, or None while there are no valid nights.
    pub baseline: Option<f64>,
    /// NOOP's σ (1.253 × the robust spread).
    pub sigma: Option<f64>,
    pub valid_nights: u32,
    /// `calibrating`, `provisional`, `trusted` or `stale`.
    pub status: String,
    pub nights_since_update: u32,
    /// True while imported nights seed the window (fewer than 14 own nights yet).
    pub seeded_by_import: bool,
    pub own_nights: u32,
    pub imported_nights: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkinAnchor {
    /// The raw reading that maps to 33.0 °C for this strap.
    pub raw: f64,
    /// `device` (learned from this strap's worn readings) or `default` (NOOP's global anchor).
    pub source: String,
    pub samples: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Calibration {
    /// The JST day the 21-day window ends on.
    pub anchor_day: String,
    pub window_days: u32,
    pub hrv: BaselineView,
    pub resting_hr: BaselineView,
    pub respiration: BaselineView,
    pub skin_anchor: Option<SkinAnchor>,
    /// Recalibration days NOOP saved, if any (nights before them are left out).
    pub hrv_since: Option<String>,
    pub recovery_since: Option<String>,
    /// Figures NOOP shows that Amara's store doesn't hold.
    pub not_in_build: Vec<String>,
}

fn nightly(c: &Connection, device: &str, col: &str) -> BTreeMap<String, Option<f64>> {
    let sql = format!(
        "SELECT day, CAST({col} AS REAL) FROM dailyMetric WHERE deviceId = ?1 ORDER BY day"
    );
    c.prepare(&sql)
        .and_then(|mut s| {
            s.query_map([device], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<f64>>(1)?))
            })?
            .collect()
        })
        .unwrap_or_default()
}

fn view(
    label: &str,
    unit: &str,
    h: (Vec<(String, Option<f64>)>, bool, u32, u32),
    cfg: Cfg,
    epoch: Option<i64>,
) -> BaselineView {
    let (vals, seeded, own, imported) = h;
    let s = fold(&vals, cfg, epoch);
    let round1 = |x: f64| (x * 10.0).round() / 10.0;
    BaselineView {
        label: label.into(),
        unit: unit.into(),
        baseline: (s.n_valid > 0).then(|| round1(s.baseline)),
        sigma: (s.n_valid > 0).then(|| round1((1.253 * s.spread).max(1e-9))),
        valid_nights: s.n_valid,
        status: status(s.n_valid, s.since_update).into(),
        nights_since_update: s.since_update,
        seeded_by_import: seeded,
        own_nights: own,
        imported_nights: imported,
    }
}

/// A saved NOOP recalibration epoch (unix seconds) from the imported NOOP settings; 0 or missing means none.
pub(crate) fn epoch_of(prefs: &serde_json::Value, key: &str) -> Option<i64> {
    prefs
        .get(key)?
        .as_f64()
        .filter(|v| *v > 0.0)
        .map(|v| v.ceil() as i64)
}

/// The first night an epoch keeps: the first UTC day starting at or after it.
pub(crate) fn first_kept_day(epoch: i64) -> String {
    let d = chrono::DateTime::from_timestamp(epoch, 0)
        .unwrap_or_default()
        .date_naive();
    let start = d
        .and_hms_opt(0, 0, 0)
        .map(|t| t.and_utc().timestamp())
        .unwrap_or(epoch);
    let d = if start < epoch {
        d + chrono::Duration::days(1)
    } else {
        d
    };
    d.format("%Y-%m-%d").to_string()
}

pub(crate) fn calibration_in(
    c: &Connection,
    device: &str,
    prefs: Option<&Path>,
    now: i64,
) -> Calibration {
    let jst = chrono::FixedOffset::east_opt(9 * 3600).expect("JST");
    let local = chrono::DateTime::from_timestamp(now, 0)
        .unwrap_or_default()
        .with_timezone(&jst);
    let anchor = local.format("%Y-%m-%d").to_string();
    let prefs: serde_json::Value = prefs
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let hrv_epoch = epoch_of(&prefs, "noop.hrvBaselineEpoch");
    let rec_epoch = epoch_of(&prefs, "noop.recoveryBaselineEpoch");
    let own = format!("{device}-noop");
    let pair = |col: &str| (nightly(c, device, col), nightly(c, &own, col));
    let (hi, ho) = pair("avgHrv");
    let (ri, ro) = pair("restingHr");
    let (pi, po) = pair("respRateBpm");
    let hrv = view(
        "HRV",
        "ms",
        history(&hi, &ho, &anchor, HRV, hrv_epoch),
        HRV,
        hrv_epoch,
    );
    let resting_hr = view(
        "Resting heart rate",
        "bpm",
        history(&ri, &ro, &anchor, RHR, rec_epoch),
        RHR,
        rec_epoch,
    );
    let respiration = view(
        "Respiration",
        "br/min",
        history(&pi, &po, &anchor, RESP, rec_epoch),
        RESP,
        rec_epoch,
    );

    // The skin anchor's scan window: the default 21 scored days plus NOOP's 30 h lookback, to 18:00 today.
    let midnight = local
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .and_then(|t| t.and_local_timezone(jst).single())
        .map(|t| t.timestamp())
        .unwrap_or(now);
    let (from, to) = (
        midnight - (SCORE_DAYS - 1) * 86_400 - LOOKBACK_S,
        midnight + 18 * 3600,
    );
    let raws: Option<Vec<i64>> = c
        .prepare("SELECT raw FROM skinTempSample WHERE deviceId = ?1 AND ts >= ?2 AND ts <= ?3 ORDER BY ts LIMIT ?4")
        .and_then(|mut s| s.query_map(params![device, from, to, SKIN_READ_CAP], |r| r.get::<_, i64>(0))?.collect())
        .ok();
    let skin_anchor = raws.map(|r| {
        let samples = r
            .iter()
            .filter(|v| (SKIN_WORN.0..=SKIN_WORN.1).contains(*v))
            .count() as u32;
        match device_anchor(&r) {
            Some(raw) => SkinAnchor {
                raw,
                source: "device".into(),
                samples,
            },
            None => SkinAnchor {
                raw: SKIN_GLOBAL_ANCHOR,
                source: "default".into(),
                samples,
            },
        }
    });
    Calibration {
        anchor_day: anchor,
        window_days: WINDOW_DAYS as u32,
        hrv,
        resting_hr,
        respiration,
        skin_anchor,
        hrv_since: hrv_epoch.map(first_kept_day),
        recovery_since: rec_epoch.map(first_kept_day),
        not_in_build: vec!["Skin-temperature baseline".into()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn days(start: &str, vals: &[Option<f64>]) -> Vec<(String, Option<f64>)> {
        vals.iter()
            .enumerate()
            .map(|(i, v)| (add_days(start, i as i64).unwrap(), *v))
            .collect()
    }

    fn close(s: State, baseline: f64, spread: f64, n: u32, st: &str) {
        assert!(
            (s.baseline - baseline).abs() < 1e-8,
            "baseline {} vs {}",
            s.baseline,
            baseline
        );
        assert!(
            (s.spread - spread).abs() < 1e-8,
            "spread {} vs {}",
            s.spread,
            spread
        );
        assert_eq!((s.n_valid, status(s.n_valid, s.since_update)), (n, st));
    }

    /// Expected values printed by NOOP's own Baselines.swift (compiled standalone with swiftc) over the same series.
    #[test]
    fn fold_matches_noops_swift_oracle() {
        let n = None;
        let a = [
            Some(60.0),
            Some(62.0),
            Some(58.0),
            Some(61.0),
            n,
            Some(64.0),
            Some(59.0),
            Some(57.0),
            Some(63.0),
            Some(66.0),
            Some(60.0),
            Some(300.0),
            Some(55.0),
            Some(61.0),
            Some(62.0),
            Some(140.0),
            Some(58.0),
            Some(60.0),
            n,
            Some(59.0),
        ];
        close(
            fold(&days("2026-11-01", &a), HRV, None),
            60.316649353,
            5.0,
            16,
            "trusted",
        );
        close(
            fold(
                &days("2026-11-01", &[Some(52.0), Some(54.0), Some(53.0)]),
                RHR,
                None,
            ),
            52.533779476,
            2.0,
            3,
            "calibrating",
        );
        let c = [
            15.2, 15.0, 2.0, 14.8, 15.1, 15.3, 14.9, 15.0, 15.2, 15.1, 14.7, 15.0, 15.4, 15.1,
            15.0, 22.0,
        ]
        .map(Some);
        close(
            fold(&days("2026-11-01", &c), RESP, None),
            15.083885529,
            0.5,
            14,
            "trusted",
        );
        let d = [95.0, 54.0, 52.0, 55.0, 53.0, 56.0, 51.0, 54.0, 52.0, 50.0].map(Some);
        close(
            fold(&days("2026-11-01", &d), HRV, None),
            60.900308666,
            7.868732987,
            10,
            "provisional",
        );
    }

    #[test]
    fn epoch_drops_earlier_nights_like_noop() {
        let v = days(
            "2026-11-01",
            &[Some(90.0), Some(91.0), Some(60.0), Some(61.0)],
        );
        let epoch = day_start_utc("2026-11-02").unwrap() + 3600; // mid-day: Nov 2 starts before it, so it's dropped too
        let s = fold(&v, HRV, Some(epoch));
        assert_eq!(s.n_valid, 2);
        assert!(s.baseline < 62.0);
        assert_eq!(first_kept_day(epoch), "2026-11-03");
        assert_eq!(
            first_kept_day(day_start_utc("2026-11-02").unwrap()),
            "2026-11-02"
        );
        assert_eq!(
            epoch_of(
                &serde_json::json!({ "noop.hrvBaselineEpoch": 0 }),
                "noop.hrvBaselineEpoch"
            ),
            None
        );
    }

    #[test]
    fn history_seeds_from_import_until_14_own_nights() {
        let map = |start: &str, vals: &[Option<f64>]| {
            days(start, vals).into_iter().collect::<BTreeMap<_, _>>()
        };
        let imported = map("2026-11-01", &[Some(70.0); 30]);
        let own_few = map("2026-11-20", &[Some(60.0), None, Some(62.0)]);
        let (vals, seeded, own_n, imp_n) = history(&imported, &own_few, "2026-11-30", HRV, None);
        assert!(seeded);
        assert_eq!((own_n, imp_n, vals.len()), (2, 21, 21)); // the 21-day window Nov 10–30
        assert_eq!(
            vals.iter().find(|(d, _)| d == "2026-11-20").unwrap().1,
            Some(70.0)
        ); // an imported value wins the day
        let own_many = map("2026-11-10", &[Some(60.0); 21]);
        let (vals, seeded, own_n, imp_n) = history(&imported, &own_many, "2026-11-30", HRV, None);
        assert!(!seeded);
        assert_eq!((own_n, imp_n), (21, 0));
        assert!(vals.iter().all(|(_, v)| *v == Some(60.0)));
    }

    #[test]
    fn skin_anchor_is_the_worn_band_median_from_100_samples() {
        let mut raws: Vec<i64> = (0..120).map(|i| 800 + (i % 40)).collect();
        raws.extend([509, 2047, 100]);
        assert_eq!(device_anchor(&raws), Some(819.5));
        assert_eq!(device_anchor(&raws[..99]), None);
    }

    #[test]
    fn calibration_reads_the_store() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("testdata/noop-schema-min.sql"))
            .unwrap();
        c.execute_batch(super::super::store::SCHEMA).unwrap();
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-03T12:00:00+09:00")
            .unwrap()
            .timestamp();
        for i in 0..21 {
            let day = add_days("2026-11-13", i).unwrap();
            c.execute("INSERT INTO dailyMetric (deviceId, day, avgHrv, restingHr, respRateBpm) VALUES ('my-whoop-noop', ?1, ?2, 52, 15.0)", params![day, 60.0 + (i % 3) as f64]).unwrap();
        }
        for i in 0..150 {
            c.execute(
                "INSERT INTO skinTempSample (deviceId, ts, raw) VALUES ('my-whoop', ?1, ?2)",
                params![now - 3600 - i, 830 + (i % 5)],
            )
            .unwrap();
        }
        let dir = std::env::temp_dir().join(format!("amara-calib-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let prefs = dir.join("noop-settings.json");
        std::fs::write(&prefs, r#"{"noop.recoveryBaselineEpoch": 0, "other": "x"}"#).unwrap();
        let k = calibration_in(&c, "my-whoop", Some(&prefs), now);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(k.anchor_day, "2026-12-03");
        assert_eq!(
            (
                k.hrv.valid_nights,
                k.hrv.status.as_str(),
                k.hrv.seeded_by_import
            ),
            (21, "trusted", false)
        );
        assert!(k.hrv.baseline.is_some_and(|b| (60.0..=62.0).contains(&b)));
        assert_eq!(k.resting_hr.baseline, Some(52.0));
        assert_eq!(k.respiration.unit, "br/min");
        assert_eq!(
            k.skin_anchor,
            Some(SkinAnchor {
                raw: 832.0,
                source: "device".into(),
                samples: 150
            })
        );
        assert_eq!(
            (k.hrv_since.clone(), k.recovery_since.clone()),
            (None, None)
        );
        assert_eq!(
            k.not_in_build,
            vec!["Skin-temperature baseline".to_string()]
        );
        let empty = Connection::open_in_memory().unwrap();
        let e = calibration_in(&empty, "my-whoop", None, now);
        assert_eq!(
            (e.hrv.baseline, e.hrv.status.as_str(), e.skin_anchor.clone()),
            (None, "calibrating", None)
        );
    }

    #[test]
    fn status_follows_noop() {
        assert_eq!(
            [
                status(0, 0),
                status(3, 0),
                status(4, 0),
                status(13, 0),
                status(14, 0),
                status(14, 15),
                status(3, 30)
            ],
            [
                "calibrating",
                "calibrating",
                "provisional",
                "provisional",
                "trusted",
                "stale",
                "calibrating"
            ]
        );
    }
}
