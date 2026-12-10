//! `health_snapshot` and `metric_series` answered inside Amara, read-only, instead of spawning NOOP's
//! `noop-local-access` helper (Taisun 2026-12-10: the Mind–Body overview "loads so slowly"; the helper's
//! health_snapshot took 2.9 s cold, 0.4 s warm).
//!
//! A line-for-line port of NoopLocalAccess `LocalAccessCore.swift` (`healthSnapshot`, `metricSeries`,
//! `mergedDaily`, `dailyJSON`, `appleDailyJSON`, `freshnessPayload`, `sourceCandidates`, `dayRange`,
//! `logicalDayKey`), so every caller gets the same JSON it got from the helper. The helper runs with a
//! cleared environment, so its device id is always NOOP's default `my-whoop`; so is this one.
//! The store is opened strictly read-only (`noop::open_store`). Never logs values.

use chrono::{DateTime, Duration, Local, NaiveDate, Utc};
use rusqlite::{params, types::Value as Sql, Connection};
use serde_json::{json, Map, Value};
use std::path::Path;

pub const DEVICE_ID: &str = "my-whoop";
const APPLE: &str = "apple-health";
/// NOOP's argument bounds (ToolDispatcher.swift).
const SNAPSHOT_DEFAULT_DAYS: i64 = 14;
const SNAPSHOT_MAX_DAYS: i64 = 120;
const SERIES_DEFAULT_DAYS: i64 = 90;
const SERIES_MAX_DAYS: i64 = 4000;
const SERIES_DEFAULT_LIMIT: i64 = 500;
const SERIES_MAX_LIMIT: i64 = 2000;

/// The clock and the local calendar, injected so tests are deterministic.
#[derive(Debug, Clone, Copy)]
pub struct Clock {
    pub now: DateTime<Utc>,
    /// The local date now (Swift `DateFormatter` in the Mac's time zone).
    pub today: NaiveDate,
    /// The local date four hours ago (`logicalDayKey`).
    pub logical: NaiveDate,
}

impl Clock {
    pub fn system() -> Self {
        let now = Local::now();
        Clock {
            now: now.with_timezone(&Utc),
            today: now.date_naive(),
            logical: (now - Duration::hours(4)).date_naive(),
        }
    }
}

fn day(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

/// `dayRange(days)`: from (days-1) days ago to tomorrow, local dates.
fn day_range(days: i64, c: &Clock) -> (String, String) {
    (
        day(c.today - Duration::days(days.max(1) - 1)),
        day(c.today + Duration::days(1)),
    )
}

fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn bounded(args: &Map<String, Value>, key: &str, default: i64, max: i64) -> i64 {
    args.get(key)
        .and_then(Value::as_i64)
        .map_or(default, |v| v.clamp(1, max))
}

fn has_table(conn: &Connection, name: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        params![name],
        |r| r.get(0),
    )
}

/// GRDB's `Double?`: integers and reals read as numbers, anything else as null.
fn dbl(v: &Sql) -> Value {
    match v {
        Sql::Integer(i) => json!(*i as f64),
        Sql::Real(r) if r.is_finite() => json!(*r),
        _ => Value::Null,
    }
}

/// GRDB's `Int?`: an integer, or a real with no fraction; anything else null.
fn int(v: &Sql) -> Value {
    match v {
        Sql::Integer(i) => json!(*i),
        Sql::Real(r) if r.is_finite() && r.fract() == 0.0 => json!(*r as i64),
        _ => Value::Null,
    }
}

fn text(v: &Sql) -> Option<String> {
    match v {
        Sql::Text(s) => Some(s.clone()),
        _ => None,
    }
}

/// dailyMetric's columns after `day`, in NOOP's order; `true` = read as an Int.
const DAILY_COLS: [(&str, bool); 16] = [
    ("totalSleepMin", false),
    ("efficiency", false),
    ("deepMin", false),
    ("remMin", false),
    ("lightMin", false),
    ("disturbances", true),
    ("restingHr", true),
    ("avgHrv", false),
    ("recovery", false),
    ("strain", false),
    ("exerciseCount", true),
    ("spo2Pct", false),
    ("skinTempDevC", false),
    ("respRateBpm", false),
    ("steps", true),
    ("activeKcalEst", false),
];

/// `dailyMetrics` + `dailyJSON` for one device: rows as JSON objects (without `source`), ascending by day.
fn daily_rows(
    conn: &Connection,
    device: &str,
    from: &str,
    to: &str,
) -> rusqlite::Result<Vec<(String, Map<String, Value>)>> {
    if !has_table(conn, "dailyMetric")? {
        return Ok(vec![]);
    }
    let mut st = conn.prepare(
        "SELECT day, totalSleepMin, efficiency, deepMin, remMin, lightMin, disturbances, restingHr, avgHrv, recovery, \
         strain, exerciseCount, spo2Pct, skinTempDevC, respRateBpm, steps, activeKcalEst \
         FROM dailyMetric WHERE deviceId = ?1 AND day >= ?2 AND day <= ?3 ORDER BY day ASC",
    )?;
    let rows = st.query_map(params![device, from, to], |r| {
        let mut m = Map::new();
        let d = text(&r.get::<_, Sql>(0)?).unwrap_or_default();
        for (i, (name, is_int)) in DAILY_COLS.iter().enumerate() {
            let v: Sql = r.get(i + 1)?;
            m.insert((*name).to_string(), if *is_int { int(&v) } else { dbl(&v) });
        }
        Ok((d, m))
    })?;
    rows.collect()
}

fn daily_json(d: &str, source: &str, cols: &Map<String, Value>) -> Value {
    let mut m = Map::new();
    m.insert("day".into(), json!(d));
    m.insert("source".into(), json!(source));
    for (name, _) in DAILY_COLS.iter() {
        m.insert(
            (*name).to_string(),
            cols.get(*name).cloned().unwrap_or(Value::Null),
        );
    }
    Value::Object(m)
}

/// `mergedDaily`: NOOP-computed rows, then imported rows over them (imported wins on the same day).
fn merged_daily(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<Vec<Value>> {
    let computed = format!("{DEVICE_ID}-noop");
    let mut by_day: std::collections::BTreeMap<String, Value> = std::collections::BTreeMap::new();
    for (d, cols) in daily_rows(conn, &computed, from, to)? {
        let v = daily_json(&d, &computed, &cols);
        by_day.insert(d, v);
    }
    for (d, cols) in daily_rows(conn, DEVICE_ID, from, to)? {
        let v = daily_json(&d, DEVICE_ID, &cols);
        by_day.insert(d, v);
    }
    Ok(by_day.into_values().collect())
}

fn apple_daily(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<Vec<Value>> {
    if !has_table(conn, "appleDaily")? {
        return Ok(vec![]);
    }
    let mut st = conn.prepare(
        "SELECT day, steps, activeKcal, basalKcal, vo2max, avgHr, maxHr, walkingHr, weightKg \
         FROM appleDaily WHERE deviceId = ?1 AND day >= ?2 AND day <= ?3 ORDER BY day ASC",
    )?;
    let rows = st.query_map(params![APPLE, from, to], |r| {
        let g = |i: usize| r.get::<_, Sql>(i);
        Ok(json!({
            "day": text(&g(0)?).unwrap_or_default(),
            "steps": int(&g(1)?), "activeKcal": dbl(&g(2)?), "basalKcal": dbl(&g(3)?), "vo2max": dbl(&g(4)?),
            "avgHr": int(&g(5)?), "maxHr": int(&g(6)?), "walkingHr": int(&g(7)?), "weightKg": dbl(&g(8)?),
        }))
    })?;
    rows.collect()
}

/// `latestHRSampleTs`: newest beat time across hrSample and ppgHrSample. Two index seeks (the helper's
/// UNION ALL form gives the same answer).
fn latest_hr_ts(conn: &Connection) -> rusqlite::Result<Option<i64>> {
    let mut best: Option<i64> = None;
    for t in ["hrSample", "ppgHrSample"] {
        if has_table(conn, t)? {
            let v: Option<i64> = conn.query_row(
                &format!("SELECT MAX(ts) FROM {t} WHERE deviceId = ?1"),
                params![DEVICE_ID],
                |r| r.get(0),
            )?;
            best = best.max(v);
        }
    }
    Ok(best)
}

fn sources() -> Value {
    json!({
        "whoopImported": "my-whoop", "noopComputed": "my-whoop-noop", "appleHealth": "apple-health",
        "nutrition": "nutrition-csv", "mood": "noop-mood", "journal": "noop-journal",
    })
}

/// `healthSnapshot(days)`.
pub fn health_snapshot(
    conn: &Connection,
    args: &Map<String, Value>,
    c: &Clock,
) -> rusqlite::Result<Value> {
    let days = bounded(args, "days", SNAPSHOT_DEFAULT_DAYS, SNAPSHOT_MAX_DAYS);
    let (from, to) = day_range(days, c);
    let daily = merged_daily(conn, &from, &to)?;
    let apple = apple_daily(conn, &from, &to)?;
    let latest = latest_hr_ts(conn)?;
    let logical = day(c.logical);
    let displayed = daily
        .iter()
        .rev()
        .find(|d| d["day"] == logical.as_str())
        .or_else(|| daily.last())
        .cloned()
        .unwrap_or(Value::Null);
    let hr = latest.map_or(Value::Null, |ts| {
        let at = DateTime::<Utc>::from_timestamp(ts, 0).unwrap_or(c.now);
        json!({ "ts": ts, "iso": iso(at), "ageSeconds": (c.now - at).num_seconds().max(0) })
    });
    let recent: Vec<Value> = daily
        .iter()
        .skip(daily.len().saturating_sub(days as usize))
        .cloned()
        .collect();
    Ok(json!({
        "generatedAt": iso(c.now),
        "logicalToday": logical,
        "sources": sources(),
        "freshness": {
            "latestHeartRateSample": hr,
            "latestDailyMetricDay": daily.last().map_or(Value::Null, |d| d["day"].clone()),
            "latestAppleHealthDay": apple.last().map_or(Value::Null, |d| d["day"].clone()),
            "dailyRows": daily.len(),
            "appleDailyRows": apple.len(),
        },
        "today": displayed,
        "recentDays": recent,
        "appleDaily": apple,
    }))
}

/// `sourceCandidates` for the default source: imported, NOOP-computed, then Apple Health's key when it has one.
fn candidates(key: &str) -> Vec<(String, String)> {
    let mut out = vec![
        (DEVICE_ID.to_string(), key.to_string()),
        (format!("{DEVICE_ID}-noop"), key.to_string()),
    ];
    let apple = match key {
        "rhr" => Some("resting_hr"),
        "hrv" | "spo2" | "resp_rate" => Some(key),
        _ => None,
    };
    if let Some(k) = apple {
        out.push((APPLE.to_string(), k.to_string()));
    }
    out
}

/// `metricSeries` for the default source (`my-whoop`) with `key`, `days` and optionally `limit`.
pub fn metric_series(
    conn: &Connection,
    args: &Map<String, Value>,
    c: &Clock,
) -> rusqlite::Result<Value> {
    let key = args
        .get("key")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let days = bounded(args, "days", SERIES_DEFAULT_DAYS, SERIES_MAX_DAYS);
    let limit = bounded(args, "limit", SERIES_DEFAULT_LIMIT, SERIES_MAX_LIMIT) as usize;
    let (from, to) = day_range(days, c);
    let cands = candidates(&key);
    let mut by_day: std::collections::BTreeMap<String, Value> = std::collections::BTreeMap::new();
    let mut used: Vec<String> = Vec::new();
    if has_table(conn, "metricSeries")? {
        let mut st = conn.prepare(
            "SELECT day, key, value FROM metricSeries WHERE deviceId = ?1 AND key = ?2 AND day >= ?3 AND day <= ?4 ORDER BY day ASC",
        )?;
        for (source, k) in &cands {
            let rows: Vec<(String, String, Sql)> = st
                .query_map(params![source, k, from, to], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<rusqlite::Result<_>>()?;
            if !rows.is_empty() && !used.contains(source) {
                used.push(source.clone());
            }
            for (d, rk, v) in rows {
                by_day.entry(d.clone()).or_insert_with(|| {
                    json!({ "day": d, "key": rk, "value": dbl(&v), "source": source, "sourceKey": k })
                });
            }
        }
    }
    let points: Vec<Value> = by_day.into_values().collect();
    let points: Vec<Value> = points
        .iter()
        .skip(points.len().saturating_sub(limit))
        .cloned()
        .collect();
    Ok(json!({
        "key": key,
        "requestedSource": DEVICE_ID,
        "range": { "from": from, "to": to },
        "resolution": {
            "candidates": cands.iter().map(|(s, k)| json!({ "source": s, "key": k })).collect::<Vec<_>>(),
            "usedSources": used,
        },
        "returned": points.len(),
        "points": points,
    }))
}

/// Whether Amara answers this call itself: health_snapshot always; metric_series for the default
/// source without an explicit day range. Anything else still goes to NOOP's helper. `NOOP_LOCAL_QUERIES=0`
/// sends everything to the helper.
pub fn serves(tool: &str, args: &Map<String, Value>) -> bool {
    if std::env::var("NOOP_LOCAL_QUERIES").is_ok_and(|v| v.trim() == "0") {
        return false;
    }
    match tool {
        "health_snapshot" => true,
        "metric_series" => {
            let default_source = args
                .get("source")
                .is_none_or(|s| s.as_str() == Some(DEVICE_ID));
            default_source && !args.contains_key("from_day") && !args.contains_key("to_day")
        }
        _ => false,
    }
}

/// Answer one already-validated call from the store at `db`.
pub fn answer(
    db: &Path,
    tool: &str,
    args: &Map<String, Value>,
    c: &Clock,
) -> Result<Value, String> {
    let conn = super::noop::open_store(db).map_err(|e| format!("store: {e}"))?;
    match tool {
        "health_snapshot" => health_snapshot(&conn, args, c),
        "metric_series" => metric_series(&conn, args, c),
        _ => return Err("not served locally".into()),
    }
    .map_err(|e| format!("query: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clock() -> Clock {
        // 2026-12-10 13:00 JST.
        let now = DateTime::parse_from_rfc3339("2026-12-10T04:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        Clock {
            now,
            today: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
            logical: NaiveDate::from_ymd_opt(2026, 12, 10).unwrap(),
        }
    }

    fn store() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE dailyMetric (deviceId TEXT, day TEXT, totalSleepMin DOUBLE, efficiency DOUBLE, deepMin DOUBLE, remMin DOUBLE,
               lightMin DOUBLE, disturbances INTEGER, restingHr INTEGER, avgHrv DOUBLE, recovery DOUBLE, strain DOUBLE, exerciseCount INTEGER,
               spo2Pct DOUBLE, skinTempDevC DOUBLE, respRateBpm DOUBLE, steps INTEGER, activeKcalEst DOUBLE, PRIMARY KEY (deviceId, day));
             CREATE TABLE hrSample (deviceId TEXT, ts INTEGER, bpm INTEGER);
             CREATE TABLE metricSeries (deviceId TEXT, day TEXT, key TEXT, value DOUBLE);
             INSERT INTO dailyMetric (deviceId, day, recovery, restingHr, avgHrv) VALUES
               ('my-whoop-noop', '2026-12-08', 70.1, 65, 37.0), ('my-whoop-noop', '2026-12-09', 48.6, 66, 30.8),
               ('my-whoop-noop', '2026-12-10', 63.5, 65.0, 36.0), ('my-whoop', '2026-12-09', 99.0, 50, 80.0),
               ('my-whoop-noop', '2026-11-01', 10.0, 60, 30.0);
             INSERT INTO hrSample VALUES ('my-whoop', 1796875000, 60), ('my-whoop', 1796870000, 61), ('other', 1796879999, 70);
             INSERT INTO metricSeries VALUES ('my-whoop', '2026-12-01', 'rhr', 61), ('my-whoop-noop', '2026-12-01', 'rhr', 99),
               ('my-whoop-noop', '2026-12-02', 'rhr', 62), ('apple-health', '2026-12-03', 'resting_hr', 63), ('apple-health', '2026-12-03', 'rhr', 1);",
        )
        .unwrap();
        c
    }

    #[test]
    fn snapshot_merges_imported_over_computed_and_matches_noops_shape() {
        let s = health_snapshot(
            &store(),
            &Map::from_iter([("days".into(), json!(3))]),
            &clock(),
        )
        .unwrap();
        let days: Vec<&str> = s["recentDays"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["day"].as_str().unwrap())
            .collect();
        assert_eq!(
            days,
            ["2026-12-08", "2026-12-09", "2026-12-10"],
            "3 days back from today; Nov 1 is outside"
        );
        let d9 = &s["recentDays"][1];
        assert_eq!(
            (d9["source"].as_str(), d9["recovery"].as_f64()),
            (Some("my-whoop"), Some(99.0)),
            "imported wins"
        );
        assert_eq!(s["today"]["day"], "2026-12-10");
        assert_eq!(
            s["today"]["restingHr"],
            json!(65),
            "a whole real reads as an Int, like GRDB"
        );
        assert_eq!(s["today"]["source"], "my-whoop-noop");
        assert_eq!(
            s["freshness"]["latestHeartRateSample"]["ts"],
            json!(1796875000),
            "only my-whoop beats"
        );
        assert_eq!(s["freshness"]["latestDailyMetricDay"], "2026-12-10");
        assert_eq!(s["freshness"]["dailyRows"], json!(3));
        assert_eq!(s["generatedAt"], "2026-12-10T04:00:00Z");
        assert_eq!(s["logicalToday"], "2026-12-10");
        assert_eq!(
            s["appleDaily"],
            json!([]),
            "no appleDaily table: an empty list, not an error"
        );
        let keys: Vec<&String> = s["today"].as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 18, "day, source and the 16 metric columns");
    }

    #[test]
    fn snapshot_today_falls_back_to_the_newest_day() {
        let mut c = clock();
        c.logical = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        let s = health_snapshot(&store(), &Map::new(), &c).unwrap();
        assert_eq!(s["today"]["day"], "2026-12-10");
    }

    #[test]
    fn series_takes_the_first_source_per_day_and_apples_own_key() {
        let s = metric_series(
            &store(),
            &Map::from_iter([("key".into(), json!("rhr")), ("days".into(), json!(30))]),
            &clock(),
        )
        .unwrap();
        let pts: Vec<(String, f64, String)> = s["points"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                (
                    p["day"].as_str().unwrap().into(),
                    p["value"].as_f64().unwrap(),
                    p["source"].as_str().unwrap().into(),
                )
            })
            .collect();
        assert_eq!(
            pts,
            [
                ("2026-12-01".into(), 61.0, "my-whoop".into()),
                ("2026-12-02".into(), 62.0, "my-whoop-noop".into()),
                ("2026-12-03".into(), 63.0, "apple-health".into())
            ]
        );
        assert_eq!(
            s["resolution"]["usedSources"],
            json!(["my-whoop", "my-whoop-noop", "apple-health"])
        );
        assert_eq!(
            s["range"],
            json!({ "from": "2026-11-11", "to": "2026-12-11" })
        );
        assert_eq!(s["returned"], json!(3));
        let limited = metric_series(
            &store(),
            &Map::from_iter([
                ("key".into(), json!("rhr")),
                ("days".into(), json!(30)),
                ("limit".into(), json!(1)),
            ]),
            &clock(),
        )
        .unwrap();
        assert_eq!(
            limited["points"][0]["day"], "2026-12-03",
            "the limit keeps the newest"
        );
    }

    /// Parity with NOOP's own helper on a real store, read-only on both sides. Run by hand:
    /// `NOOP_PARITY_DB=<store> NOOP_PARITY_CLI=<noop-local-access> cargo test --lib noop_local -- --ignored`.
    #[test]
    #[ignore]
    fn matches_noops_helper_on_a_real_store() {
        use std::io::Write;
        let (Ok(db), Ok(cli)) = (
            std::env::var("NOOP_PARITY_DB"),
            std::env::var("NOOP_PARITY_CLI"),
        ) else {
            panic!("set NOOP_PARITY_DB and NOOP_PARITY_CLI");
        };
        let mut calls = vec![
            ("health_snapshot", json!({ "days": 29 })),
            ("health_snapshot", json!({ "days": 120 })),
        ];
        for k in [
            "sleep_total_min",
            "hrv",
            "recovery",
            "rhr",
            "strain",
            "resp_rate",
            "spo2",
            "steps",
            "active_kcal",
        ] {
            calls.push(("metric_series", json!({ "key": k, "days": 365 })));
        }
        let mut lines = vec![r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#.to_string()];
        for (i, (t, a)) in calls.iter().enumerate() {
            lines.push(json!({"jsonrpc":"2.0","id": i + 2,"method":"tools/call","params":{"name": t,"arguments": a}}).to_string());
        }
        let mut child = std::process::Command::new(&cli)
            .arg("mcp")
            .env_clear()
            .env("HOME", std::env::var("HOME").unwrap())
            .env("NOOP_DB_PATH", &db)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        writeln!(child.stdin.take().unwrap(), "{}", lines.join("\n")).unwrap();
        let out = String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap();
        let mut theirs: std::collections::HashMap<i64, Value> = std::collections::HashMap::new();
        for l in out.lines() {
            let Ok(v) = serde_json::from_str::<Value>(l) else {
                continue;
            };
            let Some(id) = v["id"].as_i64() else { continue };
            if let Some(t) = v["result"]["content"][0]["text"].as_str() {
                theirs.insert(id, serde_json::from_str(t).unwrap());
            }
        }
        let t0 = std::time::Instant::now();
        let conn = super::super::noop::open_store(Path::new(&db)).unwrap();
        let clock = Clock::system();
        // What the Mind–Body overview asks for, timed here.
        let page: [(&str, Value); 6] = [
            ("health_snapshot", json!({ "days": 29 })),
            (
                "metric_series",
                json!({ "key": "sleep_total_min", "days": 365 }),
            ),
            ("metric_series", json!({ "key": "hrv", "days": 365 })),
            ("metric_series", json!({ "key": "recovery", "days": 365 })),
            ("metric_series", json!({ "key": "rhr", "days": 365 })),
            ("metric_series", json!({ "key": "strain", "days": 365 })),
        ];
        for (t, a) in &page {
            answer(Path::new(&db), t, a.as_object().unwrap(), &clock).unwrap();
        }
        eprintln!(
            "overview reads, answered in Amara: {} ms",
            t0.elapsed().as_millis()
        );
        // Fields that depend on the instant each side ran (the strap streams beats in between).
        fn scrub(v: &mut Value) {
            if let Some(o) = v.as_object_mut() {
                o.remove("generatedAt");
                o.remove("ageSeconds");
                o.remove("latestHeartRateSample");
                for x in o.values_mut() {
                    scrub(x);
                }
            } else if let Some(a) = v.as_array_mut() {
                for x in a {
                    scrub(x);
                }
            }
        }
        // Numbers: 62 and 62.0 are the same reading, and Swift and Rust may print the 16th digit differently.
        fn norm(v: &Value) -> Value {
            match v {
                Value::Number(n) => json!(format!("{:.9e}", n.as_f64().unwrap())),
                Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
                Value::Object(o) => {
                    Value::Object(o.iter().map(|(k, x)| (k.clone(), norm(x))).collect())
                }
                x => x.clone(),
            }
        }
        for (i, (t, a)) in calls.iter().enumerate() {
            let args = a.as_object().unwrap().clone();
            let mut ours = if *t == "health_snapshot" {
                health_snapshot(&conn, &args, &clock)
            } else {
                metric_series(&conn, &args, &clock)
            }
            .unwrap();
            let mut helper = theirs
                .remove(&(i as i64 + 2))
                .unwrap_or_else(|| panic!("no helper answer for {t} {a}"));
            scrub(&mut ours);
            scrub(&mut helper);
            assert_eq!(norm(&ours), norm(&helper), "{t} {a}");
        }
    }

    #[test]
    fn only_default_source_reads_without_a_day_range_are_served_here() {
        let a = |v: Value| v.as_object().unwrap().clone();
        assert!(serves("health_snapshot", &a(json!({ "days": 29 }))));
        assert!(serves(
            "metric_series",
            &a(json!({ "key": "hrv", "days": 365 }))
        ));
        assert!(serves(
            "metric_series",
            &a(json!({ "key": "hrv", "source": "my-whoop" }))
        ));
        assert!(!serves(
            "metric_series",
            &a(json!({ "key": "hrv", "source": "apple-health" }))
        ));
        assert!(!serves(
            "metric_series",
            &a(json!({ "key": "hrv", "from_day": "2026-01-01" }))
        ));
        assert!(!serves("sleep_summary", &a(json!({}))));
    }
}
