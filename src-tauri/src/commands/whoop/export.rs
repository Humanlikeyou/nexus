//! WHOOP data-export import (Settings › Health data): the official export is a zip (or a folder) of CSVs,
//! `physiological_cycles.csv`, `sleeps.csv`, `workouts.csv` and `journal_entries.csv`. It is parsed here in
//! Rust (no new crate: a small zip reader on `flate2`, a small RFC 4180 CSV reader) and written into Amara's
//! own health store (`<data>/health/whoop.sqlite`) the way NOOP's own `WhoopImporter` writes it, so every
//! reader that already understands NOOP's rows sees it.
//!
//! Column headers are matched by normalised name, not position (NOOP's rule: lower-case, `%` → `pct`, every
//! run of other characters → `_`), and every column is optional. Sources for the headers are in
//! `tasks/NOOP-BOX-SESSION.md` (WHOOP's own export docs, NOOP's `WhoopExportImporter` + fixtures, and a real
//! export quoted in a public notebook).
//!
//! # Rules
//! * Everything is marked `whoop-export` (`workout.source`, and the `importSource` table for the tables that
//!   have no source column).
//! * Written under the strap's device id (`my-whoop`), where NOOP's importer writes imported history and
//!   where the scoring helper reads its imported baseline. Strap and NOOP-computed rows (`my-whoop`,
//!   `my-whoop-noop`) always win: a day, sleep or workout that overlaps one is kept as it is, and a day with
//!   five minutes or more of strap heart rate is treated as covered by the strap.
//! * Idempotent: a row Amara wrote from an export is remembered with a digest of what it wrote. Importing the
//!   same export again changes nothing; a newer export refreshes only rows still exactly as Amara wrote them.
//!   A row someone else wrote, or that changed since, is never touched.
//! * Never deletes. Only `INSERT`/`REPLACE` of rows Amara itself imported, in one transaction.
//! * Previewing runs the very same code inside a transaction that is rolled back, so the preview counts are
//!   the counts of the import.

use flate2::read::DeflateDecoder;
use rusqlite::{params, types::Value, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::features::{blocking, store_path};

pub const SOURCE: &str = "whoop-export";
const STRAP: &str = "my-whoop";
const COMPUTED: &str = "my-whoop-noop";
const REPORT_NAME: &str = "last-whoop-export.json";
pub const PROGRESS_EVENT: &str = "whoop-export://progress";
/// WHOOP reports Day Strain on 0–21; Amara's strain (NOOP's Effort) is 0–100 (NOOP `dayStrainToEffortScale`).
const STRAIN_TO_EFFORT: f64 = 100.0 / 21.0;
/// Per-CSV ceiling after inflating (a real export is a few MB) and the total kept in memory.
const MAX_CSV_BYTES: u64 = 256 << 20;
const MAX_TOTAL_BYTES: u64 = 512 << 20;
/// Seconds of strap heart rate in a cycle's window that make the day "recorded by the strap".
const STRAP_COVERED_SAMPLES: i64 = 300;

// ───────────────────────────── Report types ─────────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportCounts {
    /// Usable rows in the export.
    pub found: i64,
    /// New rows written (or that would be, in a preview).
    pub added: i64,
    /// Rows Amara imported from an earlier export that this one refreshed.
    pub updated: i64,
    /// Rows already imported and identical.
    pub unchanged: i64,
    /// Left alone because the strap, NOOP or a manual entry already has that time window (or key).
    pub kept_existing: i64,
    /// Rows with no usable time.
    pub invalid: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    /// Always "whoop-export".
    pub source: String,
    /// false for a preview (nothing was written), true once imported.
    pub applied: bool,
    /// "zip" or "folder".
    pub file_kind: String,
    pub file_name: String,
    /// Which of the four CSVs were found.
    pub files: Vec<String>,
    pub days: ExportCounts,
    pub sleeps: ExportCounts,
    pub workouts: ExportCounts,
    pub journal: ExportCounts,
    /// Naps in sleeps.csv. They are counted but not stored (NOOP's importer drops them too).
    pub naps_skipped: i64,
    /// First and last day in the file (yyyy-mm-dd, each cycle's own time zone).
    pub first_day: Option<String>,
    pub last_day: Option<String>,
    /// First and last day among the rows that were (or would be) added.
    pub added_first_day: Option<String>,
    pub added_last_day: Option<String>,
    pub warnings: Vec<String>,
    pub finished_at: i64,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    /// "reading", "days", "sleeps", "workouts", "journal", "saving"
    pub stage: String,
    pub done: i64,
    pub total: i64,
}

// ───────────────────────────── ZIP and folder reading ─────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum Kind {
    Cycles,
    Sleeps,
    Workouts,
    Journal,
}

impl Kind {
    fn file(self) -> &'static str {
        match self {
            Kind::Cycles => "physiological_cycles.csv",
            Kind::Sleeps => "sleeps.csv",
            Kind::Workouts => "workouts.csv",
            Kind::Journal => "journal_entries.csv",
        }
    }
}

/// WHOOP localises some filenames (NOOP issues #3, #76, #79, #692). Lower-cased names only.
fn alias(base: &str) -> Option<Kind> {
    Some(match base {
        "physiological_cycles.csv" | "physiologische_zyklen.csv" | "ciclos_fisiológicos.csv" | "ciclos_fisiologicos.csv" => Kind::Cycles,
        "sleeps.csv" | "schlaf.csv" | "sueño.csv" | "sueno.csv" | "sommeil.csv" | "sonos.csv" => Kind::Sleeps,
        "workouts.csv" | "trainings.csv" | "entrenamientos.csv" | "entrainements.csv" | "entraînements.csv" | "treinos.csv" => Kind::Workouts,
        "journal_entries.csv" | "logbuch_eintraege.csv" | "entradas_diário.csv" | "entradas_diario.csv" => Kind::Journal,
        _ => return None,
    })
}

/// Classify by header when the filename is unknown (NOOP `sniffKind`).
fn sniff(t: &Table) -> Option<Kind> {
    let h = |k: &str| t.has(k);
    if h("activity_name") || h("workout_start_time") {
        Some(Kind::Workouts)
    } else if h("question_text") || h("answered_yes") || h("answered_yes_no") || h("question") {
        Some(Kind::Journal)
    } else if h("nap") && (h("sleep_onset") || h("wake_onset")) {
        Some(Kind::Sleeps)
    } else if h("cycle_start_time") && (h("recovery_score_pct") || h("day_strain")) {
        Some(Kind::Cycles)
    } else if h("sleep_onset") || h("asleep_duration_min") {
        Some(Kind::Sleeps)
    } else {
        None
    }
}

#[derive(Debug)]
struct Loaded {
    files: BTreeMap<Kind, Vec<u8>>,
    warnings: Vec<String>,
    total: u64,
}

impl Loaded {
    fn offer(&mut self, base: &str, data: Vec<u8>) {
        let kind = alias(base).or_else(|| sniff(&Table::parse(&data)));
        let Some(kind) = kind else { return };
        if self.files.contains_key(&kind) {
            return;
        }
        if self.total + data.len() as u64 > MAX_TOTAL_BYTES {
            self.warnings.push("The export is larger than Amara reads; some files were left out.".into());
            return;
        }
        self.total += data.len() as u64;
        self.files.insert(kind, data);
    }
}

fn base_name(p: &str) -> String {
    p.rsplit(['/', '\\']).next().unwrap_or(p).to_lowercase()
}

fn load_export(path: &Path) -> Result<(Loaded, &'static str), String> {
    let meta = std::fs::metadata(path).map_err(|_| "That file or folder can't be read.".to_string())?;
    let mut l = Loaded { files: BTreeMap::new(), warnings: Vec::new(), total: 0 };
    let kind = if meta.is_dir() {
        let mut csvs = Vec::new();
        walk(path, 0, &mut csvs);
        csvs.sort();
        for p in csvs {
            let base = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if std::fs::metadata(&p).map(|m| m.len() > MAX_CSV_BYTES).unwrap_or(true) {
                continue;
            }
            if let Ok(data) = std::fs::read(&p) {
                l.offer(&base, data);
            }
        }
        "folder"
    } else {
        let mut head = [0u8; 4];
        let is_zip = std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).is_ok() && &head == b"PK\x03\x04";
        if is_zip {
            read_zip(path, &mut l)?;
            "zip"
        } else if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("csv")) && meta.len() <= MAX_CSV_BYTES {
            let data = std::fs::read(path).map_err(|_| "That file can't be read.".to_string())?;
            l.offer(&base_name(&path.to_string_lossy()), data);
            "folder"
        } else {
            return Err("Choose the WHOOP export zip, or the folder it unzips to.".into());
        }
    };
    if l.files.is_empty() {
        return Err("This doesn't look like a WHOOP export. Amara looks for physiological_cycles.csv, sleeps.csv, workouts.csv and journal_entries.csv.".into());
    }
    Ok((l, kind))
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if depth > 6 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "__MACOSX" {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let p = e.path();
        if ft.is_dir() {
            walk(&p, depth + 1, out);
        } else if name.to_lowercase().ends_with(".csv") {
            out.push(p);
        }
    }
}

fn le16(b: &[u8], o: usize) -> usize {
    u16::from_le_bytes([b[o], b[o + 1]]) as usize
}
fn le32(b: &[u8], o: usize) -> u64 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as u64
}

/// Minimal zip reader: central directory, stored and deflated entries, CRC and size checks, no ZIP64, no
/// encryption. Only `.csv` entries are inflated, each capped at `MAX_CSV_BYTES`.
fn read_zip(path: &Path, l: &mut Loaded) -> Result<(), String> {
    let bad = || "That zip can't be read. Download the export again from WHOOP's email.".to_string();
    let mut f = std::fs::File::open(path).map_err(|_| bad())?;
    let len = f.seek(SeekFrom::End(0)).map_err(|_| bad())?;
    let tail_len = len.min(22 + 65_535);
    f.seek(SeekFrom::Start(len - tail_len)).map_err(|_| bad())?;
    let mut tail = vec![0u8; tail_len as usize];
    f.read_exact(&mut tail).map_err(|_| bad())?;
    let eocd = (0..tail.len().saturating_sub(21)).rev().find(|&i| tail[i..i + 4] == *b"PK\x05\x06").ok_or_else(bad)?;
    let count = le16(&tail, eocd + 10);
    let cd_size = le32(&tail, eocd + 12);
    let cd_off = le32(&tail, eocd + 16);
    if count == 0xFFFF || cd_size == 0xFFFF_FFFF || cd_off == 0xFFFF_FFFF {
        return Err("That zip uses ZIP64, which Amara doesn't read. Unzip it and choose the folder.".into());
    }
    if cd_off + cd_size > len || cd_size > 64 << 20 {
        return Err(bad());
    }
    f.seek(SeekFrom::Start(cd_off)).map_err(|_| bad())?;
    let mut cd = vec![0u8; cd_size as usize];
    f.read_exact(&mut cd).map_err(|_| bad())?;
    let mut o = 0usize;
    let mut skipped = 0;
    for _ in 0..count {
        if o + 46 > cd.len() || cd[o..o + 4] != *b"PK\x01\x02" {
            return Err(bad());
        }
        let flags = le16(&cd, o + 8);
        let method = le16(&cd, o + 10);
        let crc = le32(&cd, o + 16);
        let csize = le32(&cd, o + 20);
        let usize_ = le32(&cd, o + 24);
        let (nl, el, cl) = (le16(&cd, o + 28), le16(&cd, o + 30), le16(&cd, o + 32));
        let lho = le32(&cd, o + 42);
        if o + 46 + nl > cd.len() {
            return Err(bad());
        }
        let name = String::from_utf8_lossy(&cd[o + 46..o + 46 + nl]).to_string();
        o += 46 + nl + el + cl;
        let lower = name.to_lowercase();
        if name.ends_with('/') || !lower.ends_with(".csv") || lower.starts_with("__macosx/") || lower.contains("/__macosx/") {
            continue;
        }
        let base = base_name(&name);
        if base.starts_with("._") {
            continue;
        }
        if flags & 1 != 0 || !(method == 0 || method == 8) || usize_ > MAX_CSV_BYTES || csize > MAX_CSV_BYTES || usize_ == 0 {
            skipped += 1;
            continue;
        }
        if f.seek(SeekFrom::Start(lho)).is_err() {
            skipped += 1;
            continue;
        }
        let mut lh = [0u8; 30];
        if f.read_exact(&mut lh).is_err() || lh[..4] != *b"PK\x03\x04" {
            skipped += 1;
            continue;
        }
        let skip = le16(&lh, 26) + le16(&lh, 28);
        if f.seek(SeekFrom::Current(skip as i64)).is_err() {
            skipped += 1;
            continue;
        }
        let mut raw = vec![0u8; csize as usize];
        if f.read_exact(&mut raw).is_err() {
            skipped += 1;
            continue;
        }
        let data = if method == 0 {
            raw
        } else {
            let mut out = Vec::with_capacity(usize_ as usize);
            // One byte past the declared size, so a lying header is caught instead of inflating without bound.
            if DeflateDecoder::new(&raw[..]).take(usize_ + 1).read_to_end(&mut out).is_err() {
                skipped += 1;
                continue;
            }
            out
        };
        let mut c = flate2::Crc::new();
        c.update(&data);
        if data.len() as u64 != usize_ || c.sum() as u64 != crc {
            skipped += 1;
            continue;
        }
        l.offer(&base, data);
    }
    if skipped > 0 {
        l.warnings.push(format!("{skipped} file(s) in the zip were unreadable and skipped."));
    }
    Ok(())
}

// ───────────────────────────── CSV ─────────────────────────────

/// `Heart rate variability (ms)` → `heart_rate_variability_ms`; `Recovery score %` → `recovery_score_pct`.
pub(crate) fn norm_header(h: &str) -> String {
    let s = h.trim().to_lowercase().replace('%', "pct");
    let mut out = String::with_capacity(s.len());
    let mut last_us = false;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_us = false;
        } else if !last_us {
            out.push('_');
            last_us = true;
        }
    }
    out.trim_matches('_').to_string()
}

pub(crate) struct Table {
    index: HashMap<String, Vec<usize>>,
    rows: Vec<Vec<String>>,
}

impl Table {
    fn has(&self, key: &str) -> bool {
        self.index.contains_key(key)
    }

    pub(crate) fn parse(data: &[u8]) -> Table {
        let data = data.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(data);
        let text: String = match std::str::from_utf8(data) {
            Ok(s) => s.to_string(),
            Err(_) => data.iter().map(|&b| b as char).collect(), // latin-1 fallback, like NOOP
        };
        let first_line = text.lines().next().unwrap_or("");
        let delim = [',', ';', '\t'].into_iter().max_by_key(|d| first_line.matches(*d).count()).filter(|d| first_line.contains(*d)).unwrap_or(',');
        let mut records = parse_records(&text, delim);
        if records.is_empty() {
            return Table { index: HashMap::new(), rows: Vec::new() };
        }
        let header = records.remove(0);
        let mut index: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, h) in header.iter().enumerate() {
            let k = norm_header(h);
            if !k.is_empty() {
                index.entry(k).or_default().push(i);
            }
        }
        let rows = records.into_iter().filter(|r| r.iter().any(|c| !c.trim().is_empty())).collect();
        Table { index, rows }
    }

    /// First non-empty cell among the keys (and among duplicate columns).
    fn cell<'a>(&self, row: &'a [String], keys: &[&str]) -> Option<&'a str> {
        for k in keys {
            for &i in self.index.get(*k).into_iter().flatten() {
                if let Some(v) = row.get(i).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    return Some(v);
                }
            }
        }
        None
    }

    fn num(&self, row: &[String], keys: &[&str]) -> Option<f64> {
        self.cell(row, keys).and_then(parse_num)
    }
}

fn parse_records(text: &str, delim: char) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut rec: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    let mut any = false;
    while let Some(c) = chars.next() {
        any = true;
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' && field.is_empty() {
            quoted = true;
        } else if c == delim {
            rec.push(std::mem::take(&mut field));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            rec.push(std::mem::take(&mut field));
            out.push(std::mem::take(&mut rec));
            any = false;
        } else {
            field.push(c);
        }
    }
    if any || !field.is_empty() || !rec.is_empty() {
        rec.push(field);
        out.push(rec);
    }
    out
}

fn parse_num(s: &str) -> Option<f64> {
    let t = s.trim();
    if let Ok(v) = t.parse::<f64>() {
        return v.is_finite().then_some(v);
    }
    let cleaned: String = t.replace(',', "").chars().filter(|c| c.is_ascii_digit() || matches!(c, '.' | '+' | '-' | 'e' | 'E')).collect();
    cleaned.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_bool(s: &str) -> Option<bool> {
    match s.trim().to_lowercase().as_str() {
        "true" | "yes" | "1" | "y" => Some(true),
        "false" | "no" | "0" | "n" => Some(false),
        _ => None,
    }
}

/// `UTC+01:00`, `UTC-05:00`, `+0530`, `Z`, `UTC` → minutes east of UTC.
pub(crate) fn tz_minutes(raw: Option<&str>) -> i32 {
    let Some(raw) = raw else { return 0 };
    let up = raw.trim().to_uppercase();
    let mut s = up.as_str();
    if let Some(r) = s.strip_prefix("UTC").or_else(|| s.strip_prefix("GMT")) {
        s = r;
    }
    let s = s.trim();
    if s.is_empty() || s == "Z" {
        return 0;
    }
    let (sign, s) = match s.as_bytes()[0] {
        b'-' => (-1, &s[1..]),
        b'+' => (1, &s[1..]),
        _ => (1, s),
    };
    let (h, m) = match s.split_once(':') {
        Some((h, m)) => (h.parse::<i32>().unwrap_or(0), m.parse::<i32>().unwrap_or(0)),
        None => {
            let d: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
            if d.len() >= 3 {
                (d[..d.len() - 2].parse().unwrap_or(0), d[d.len() - 2..].parse().unwrap_or(0))
            } else {
                (d.parse().unwrap_or(0), 0)
            }
        }
    };
    let total = sign * (h * 60 + m);
    if total.abs() > 14 * 60 {
        0
    } else {
        total
    }
}

/// A WHOOP timestamp (`2024-01-02 06:30:00`, read in the row's own offset) or an ISO one with its own offset.
pub(crate) fn parse_ts(raw: Option<&str>, tz: i32) -> Option<i64> {
    use chrono::{DateTime, NaiveDate, NaiveDateTime};
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        return Some(d.timestamp());
    }
    for f in ["%Y-%m-%d %H:%M:%S%.f%z", "%Y-%m-%d %H:%M:%S%z", "%Y-%m-%d %H:%M:%S%.f%:z"] {
        if let Ok(d) = DateTime::parse_from_str(s, f) {
            return Some(d.timestamp());
        }
    }
    let n = s.replace('T', " ");
    for f in ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M"] {
        if let Ok(d) = NaiveDateTime::parse_from_str(&n, f) {
            return Some(d.and_utc().timestamp() - tz as i64 * 60);
        }
    }
    NaiveDate::parse_from_str(&n, "%Y-%m-%d").ok().map(|d| d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp() - tz as i64 * 60)
}

pub(crate) fn day_of(ts: i64, tz: i32) -> Option<String> {
    chrono::DateTime::from_timestamp(ts + tz as i64 * 60, 0).map(|d| d.format("%Y-%m-%d").to_string())
}

// ───────────────────────────── Parsed rows ─────────────────────────────

#[derive(Debug, Clone, Default)]
struct Cycle {
    start: Option<i64>,
    end: Option<i64>,
    day: String,
    recovery: Option<f64>,
    rhr: Option<f64>,
    hrv: Option<f64>,
    skin_c: Option<f64>,
    spo2: Option<f64>,
    strain: Option<f64>,
    kcal: Option<f64>,
    max_hr: Option<f64>,
    avg_hr: Option<f64>,
    onset: Option<i64>,
    wake: Option<i64>,
    perf: Option<f64>,
    resp: Option<f64>,
    asleep: Option<f64>,
    in_bed: Option<f64>,
    light: Option<f64>,
    deep: Option<f64>,
    rem: Option<f64>,
    awake: Option<f64>,
    eff_pct: Option<f64>,
    consistency: Option<f64>,
    need: Option<f64>,
    debt: Option<f64>,
}

#[derive(Debug, Clone, Default)]
struct SleepRow {
    onset: i64,
    wake: i64,
    /// Wake day in the row's own time zone.
    day: String,
    light: Option<f64>,
    deep: Option<f64>,
    rem: Option<f64>,
    awake: Option<f64>,
    eff_pct: Option<f64>,
}

#[derive(Debug, Clone, Default)]
struct WorkoutRow {
    start: i64,
    end: i64,
    /// Start day in the row's own time zone.
    day: String,
    sport: String,
    strain: Option<f64>,
    kcal: Option<f64>,
    avg_hr: Option<f64>,
    max_hr: Option<f64>,
    zones: [Option<f64>; 5],
    distance_m: Option<f64>,
}

#[derive(Debug, Clone)]
struct JournalRow {
    day: String,
    question: String,
    yes: bool,
    notes: Option<String>,
}

#[derive(Default)]
pub(crate) struct Parsed {
    cycles: Vec<Cycle>,
    sleeps: Vec<SleepRow>,
    workouts: Vec<WorkoutRow>,
    journal: Vec<JournalRow>,
    cycles_invalid: i64,
    sleeps_invalid: i64,
    workouts_invalid: i64,
    journal_invalid: i64,
    naps: i64,
    files: Vec<String>,
    warnings: Vec<String>,
}

fn plausible(ts: i64) -> bool {
    // 2010-01-01 .. 2100-01-01
    (1_262_304_000..4_102_444_800).contains(&ts)
}

fn parse_cycles(t: &Table, p: &mut Parsed) {
    for r in &t.rows {
        let tz = tz_minutes(t.cell(r, &["cycle_timezone"]));
        let start = parse_ts(t.cell(r, &["cycle_start_time"]), tz);
        let end = parse_ts(t.cell(r, &["cycle_end_time"]), tz);
        let onset = parse_ts(t.cell(r, &["sleep_onset"]), tz);
        let wake = parse_ts(t.cell(r, &["wake_onset"]), tz);
        let Some(key) = wake.or(end).or(start).filter(|&k| plausible(k)) else {
            p.cycles_invalid += 1;
            continue;
        };
        // A cycle that has only just begun (no wake, no end) and carries no scores yet has nothing to import.
        if wake.is_none() && end.is_none() && ["recovery_score_pct", "resting_heart_rate_bpm", "heart_rate_variability_ms", "day_strain"].iter().all(|k| t.num(r, &[k]).is_none()) {
            p.cycles_invalid += 1;
            continue;
        }
        // WHOOP cycles run sleep to sleep: the scores belong to the day you woke (NOOP WhoopDayKeying).
        let Some(day) = day_of(key, tz) else {
            p.cycles_invalid += 1;
            continue;
        };
        let skin_c = t.num(r, &["skin_temp_celsius"]).or_else(|| t.num(r, &["skin_temp_f", "skin_temp_fahrenheit"]).map(|f| (f - 32.0) * 5.0 / 9.0));
        p.cycles.push(Cycle {
            start,
            end,
            day,
            recovery: t.num(r, &["recovery_score_pct"]),
            rhr: t.num(r, &["resting_heart_rate_bpm", "resting_heart_rate"]),
            hrv: t.num(r, &["heart_rate_variability_ms", "heart_rate_variability_rmssd_ms"]),
            skin_c,
            spo2: t.num(r, &["blood_oxygen_pct", "blood_oxygen_pct_pct"]),
            strain: t.num(r, &["day_strain"]),
            kcal: t.num(r, &["energy_burned_cal"]),
            max_hr: t.num(r, &["max_hr_bpm", "max_heart_rate_bpm"]),
            avg_hr: t.num(r, &["average_hr_bpm", "average_heart_rate_bpm"]),
            onset,
            wake,
            perf: t.num(r, &["sleep_performance_pct"]),
            resp: t.num(r, &["respiratory_rate_rpm", "respiratory_rate"]),
            asleep: t.num(r, &["asleep_duration_min"]),
            in_bed: t.num(r, &["in_bed_duration_min"]),
            light: t.num(r, &["light_sleep_duration_min"]),
            deep: t.num(r, &["deep_sws_duration_min", "deep_sleep_duration_min"]),
            rem: t.num(r, &["rem_duration_min"]),
            awake: t.num(r, &["awake_duration_min"]),
            eff_pct: t.num(r, &["sleep_efficiency_pct"]),
            consistency: t.num(r, &["sleep_consistency_pct"]),
            need: t.num(r, &["sleep_need_min"]),
            debt: t.num(r, &["sleep_debt_min"]),
        });
    }
}

fn parse_sleeps(t: &Table, p: &mut Parsed) {
    for r in &t.rows {
        let tz = tz_minutes(t.cell(r, &["cycle_timezone"]));
        let nap = t.cell(r, &["nap"]).and_then(parse_bool).unwrap_or(false);
        let (Some(onset), Some(wake)) = (parse_ts(t.cell(r, &["sleep_onset"]), tz), parse_ts(t.cell(r, &["wake_onset"]), tz)) else {
            p.sleeps_invalid += 1;
            continue;
        };
        if nap {
            p.naps += 1;
            continue;
        }
        if !plausible(onset) || wake <= onset || wake - onset > 24 * 3600 {
            p.sleeps_invalid += 1;
            continue;
        }
        p.sleeps.push(SleepRow {
            onset,
            wake,
            day: day_of(wake, tz).unwrap_or_default(),
            light: t.num(r, &["light_sleep_duration_min"]),
            deep: t.num(r, &["deep_sws_duration_min", "deep_sleep_duration_min"]),
            rem: t.num(r, &["rem_duration_min"]),
            awake: t.num(r, &["awake_duration_min"]),
            eff_pct: t.num(r, &["sleep_efficiency_pct"]),
        });
    }
}

fn parse_workouts(t: &Table, p: &mut Parsed) {
    for r in &t.rows {
        let tz = tz_minutes(t.cell(r, &["cycle_timezone"]));
        let (Some(start), Some(end)) = (parse_ts(t.cell(r, &["workout_start_time"]), tz), parse_ts(t.cell(r, &["workout_end_time"]), tz)) else {
            p.workouts_invalid += 1;
            continue;
        };
        if !plausible(start) || end <= start || end - start > 24 * 3600 {
            p.workouts_invalid += 1;
            continue;
        }
        let z = |n: usize| t.num(r, &[&format!("hr_zone_{n}_pct"), &format!("zone_{n}_pct"), &format!("hr_zone_{n}_pct_pct")]);
        p.workouts.push(WorkoutRow {
            start,
            end,
            day: day_of(start, tz).unwrap_or_default(),
            sport: t.cell(r, &["activity_name"]).map(|s| s.chars().take(60).collect()).unwrap_or_else(|| "Workout".into()),
            strain: t.num(r, &["activity_strain"]),
            kcal: t.num(r, &["energy_burned_cal"]),
            avg_hr: t.num(r, &["average_hr_bpm", "average_heart_rate_bpm"]),
            max_hr: t.num(r, &["max_hr_bpm", "max_heart_rate_bpm"]),
            zones: [z(1), z(2), z(3), z(4), z(5)],
            distance_m: t.num(r, &["distance_meters", "distance_meter"]),
        });
    }
}

fn parse_journal(t: &Table, cycles: &[Cycle], p: &mut Parsed) {
    // journal_entries.csv is keyed by the cycle's start; put each entry on the same wake day as that cycle's scores.
    let by_start: HashMap<i64, &str> = cycles.iter().filter_map(|c| c.start.map(|s| (s, c.day.as_str()))).collect();
    let mut rows = Vec::new();
    for r in &t.rows {
        let tz = tz_minutes(t.cell(r, &["cycle_timezone"]));
        let Some(q) = t.cell(r, &["question_text", "question"]) else {
            p.journal_invalid += 1;
            continue;
        };
        let Some(start) = parse_ts(t.cell(r, &["cycle_start_time"]), tz).filter(|&s| plausible(s)) else {
            p.journal_invalid += 1;
            continue;
        };
        let Some(day) = by_start.get(&start).map(|d| d.to_string()).or_else(|| day_of(start, tz)) else {
            p.journal_invalid += 1;
            continue;
        };
        // The real header is "Answered yes"; NOOP's own exporter writes "Answered yes/no".
        let yes = t.cell(r, &["answered_yes", "answered_yes_no", "answer", "answer_text"]).and_then(parse_bool).unwrap_or(false);
        rows.push(JournalRow { day, question: q.chars().take(120).collect(), yes, notes: t.cell(r, &["notes"]).map(str::to_string) });
    }
    p.journal = rows;
}

fn parse_export(l: Loaded) -> Parsed {
    let mut p = Parsed { warnings: l.warnings, ..Default::default() };
    for k in l.files.keys() {
        p.files.push(k.file().to_string());
    }
    let tables: BTreeMap<Kind, Table> = l.files.iter().map(|(k, d)| (*k, Table::parse(d))).collect();
    if let Some(t) = tables.get(&Kind::Cycles) {
        parse_cycles(t, &mut p);
    }
    if let Some(t) = tables.get(&Kind::Sleeps) {
        parse_sleeps(t, &mut p);
    }
    if let Some(t) = tables.get(&Kind::Workouts) {
        parse_workouts(t, &mut p);
    }
    if let Some(t) = tables.get(&Kind::Journal) {
        let cycles = std::mem::take(&mut p.cycles);
        parse_journal(t, &cycles, &mut p);
        p.cycles = cycles;
    }
    // With no sleeps.csv, the main sleep of each cycle (onset and wake are columns of the cycles file) stands in.
    if !tables.contains_key(&Kind::Sleeps) {
        let from_cycles: Vec<SleepRow> = p
            .cycles
            .iter()
            .filter_map(|c| {
                let (o, w) = (c.onset?, c.wake?);
                (plausible(o) && w > o && w - o <= 24 * 3600).then(|| SleepRow { onset: o, wake: w, day: c.day.clone(), light: c.light, deep: c.deep, rem: c.rem, awake: c.awake, eff_pct: c.eff_pct })
            })
            .collect();
        p.sleeps = from_cycles;
    }
    // One daily row per wake day: if two cycles land on a day, the later one wins.
    p.cycles.sort_by_key(|c| (c.day.clone(), c.start.unwrap_or(0)));
    let before = p.cycles.len();
    let richness = |c: &Cycle| [c.recovery, c.rhr, c.hrv, c.strain, c.asleep].iter().filter(|v| v.is_some()).count();
    let mut last: HashMap<String, usize> = HashMap::new();
    for (i, c) in p.cycles.iter().enumerate() {
        // the cycle with the most scores keeps the day; on a tie the later one
        if last.get(&c.day).map_or(true, |&j| richness(c) >= richness(&p.cycles[j])) {
            last.insert(c.day.clone(), i);
        }
    }
    let keep: HashSet<usize> = last.values().copied().collect();
    p.cycles = p.cycles.iter().enumerate().filter(|(i, _)| keep.contains(i)).map(|(_, c)| c.clone()).collect();
    if p.cycles.len() < before {
        p.warnings.push(format!("{} cycle(s) shared a day with another and were merged into it.", before - p.cycles.len()));
    }
    p.sleeps.sort_by_key(|s| s.onset);
    p.sleeps.dedup_by_key(|s| s.onset);
    p.workouts.sort_by_key(|w| (w.start, w.sport.clone()));
    p.workouts.dedup_by_key(|w| (w.start, w.sport.clone()));
    p.journal.sort_by(|a, b| (&a.day, &a.question).cmp(&(&b.day, &b.question)));
    p.journal.dedup_by(|a, b| a.day == b.day && a.question == b.question);
    p
}

// ───────────────────────────── Store writes ─────────────────────────────

const DDL: &str = r#"
CREATE TABLE IF NOT EXISTS "dailyMetric" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "totalSleepMin" DOUBLE, "efficiency" DOUBLE, "deepMin" DOUBLE, "remMin" DOUBLE, "lightMin" DOUBLE, "disturbances" INTEGER, "restingHr" INTEGER, "avgHrv" DOUBLE, "recovery" DOUBLE, "strain" DOUBLE, "exerciseCount" INTEGER, "spo2Pct" DOUBLE, "skinTempDevC" DOUBLE, "respRateBpm" DOUBLE, "steps" INTEGER, "activeKcalEst" DOUBLE, "spo2Red" INTEGER, "spo2Ir" INTEGER, "avgSdnn" DOUBLE, "skinTempC" DOUBLE, "sleepHrOnly" BOOLEAN, PRIMARY KEY ("deviceId", "day"));
CREATE TABLE IF NOT EXISTS "sleepSession" ("deviceId" TEXT NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "efficiency" DOUBLE, "restingHr" INTEGER, "avgHrv" DOUBLE, "stagesJSON" TEXT, "userEdited" BOOLEAN NOT NULL DEFAULT 0, "startTsAdjusted" INTEGER, "motionJSON" TEXT, "sleepStateJSON" TEXT, "stagingSparse" INTEGER, PRIMARY KEY ("deviceId", "startTs"));
CREATE TABLE IF NOT EXISTS "workout" ("deviceId" TEXT NOT NULL, "startTs" INTEGER NOT NULL, "endTs" INTEGER NOT NULL, "sport" TEXT NOT NULL, "source" TEXT NOT NULL, "durationS" DOUBLE, "energyKcal" DOUBLE, "avgHr" INTEGER, "maxHr" INTEGER, "strain" DOUBLE, "distanceM" DOUBLE, "zonesJSON" TEXT, "notes" TEXT, "steps" INTEGER, PRIMARY KEY ("deviceId", "startTs", "sport"));
CREATE TABLE IF NOT EXISTS "journal" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "question" TEXT NOT NULL, "answeredYes" INTEGER NOT NULL, "notes" TEXT, "numericValue" DOUBLE, PRIMARY KEY ("deviceId", "day", "question"));
CREATE TABLE IF NOT EXISTS "metricSeries" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "key" TEXT NOT NULL, "value" DOUBLE NOT NULL, PRIMARY KEY ("deviceId", "day", "key"));
CREATE TABLE IF NOT EXISTS "importSource" ("kind" TEXT NOT NULL, "deviceId" TEXT NOT NULL, "k1" TEXT NOT NULL, "k2" TEXT NOT NULL DEFAULT '', "source" TEXT NOT NULL, "digest" TEXT NOT NULL, "importedAt" INTEGER NOT NULL, PRIMARY KEY ("kind", "deviceId", "k1", "k2"));
CREATE TABLE IF NOT EXISTS "hrSample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "bpm" INTEGER NOT NULL, "synced" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("deviceId", "ts"));
"#;

fn columns(tx: &Transaction, table: &str) -> HashSet<String> {
    let Ok(mut st) = tx.prepare(&format!("PRAGMA table_info(\"{table}\")")) else { return HashSet::new() };
    st.query_map([], |r| r.get::<_, String>(1)).map(|it| it.flatten().collect()).unwrap_or_default()
}

/// `INSERT OR REPLACE` of the named columns that exist in this store's table (older stores lack a few).
fn put(tx: &Transaction, table: &str, cols: &HashSet<String>, vals: Vec<(&str, Value)>) -> Result<(), String> {
    let (names, vs): (Vec<&str>, Vec<Value>) = vals.into_iter().filter(|(c, _)| cols.contains(*c)).unzip();
    let sql = format!("INSERT OR REPLACE INTO \"{table}\" ({}) VALUES ({})", names.iter().map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(","), (1..=names.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(","));
    tx.execute(&sql, rusqlite::params_from_iter(vs)).map_err(|e| e.to_string())?;
    Ok(())
}

fn real(v: Option<f64>) -> Value {
    v.map_or(Value::Null, Value::Real)
}
fn int(v: Option<f64>) -> Value {
    v.map_or(Value::Null, |x| Value::Integer(x.round() as i64))
}
fn text(v: Option<&str>) -> Value {
    v.map_or(Value::Null, |s| Value::Text(s.to_string()))
}

/// A digest of one stored row (every column), to recognise "still exactly as Amara wrote it".
fn digest(tx: &Transaction, sql: &str, p: &[&dyn rusqlite::ToSql]) -> Option<String> {
    let mut st = tx.prepare(sql).ok()?;
    let n = st.column_count();
    st.query_row(p, |r| {
        let mut h = Sha256::new();
        for i in 0..n {
            h.update(format!("{:?}|", r.get_ref(i)?).as_bytes());
        }
        Ok(hex::encode(&h.finalize()[..12]))
    })
    .optional()
    .ok()
    .flatten()
}

fn prov_get(tx: &Transaction, kind: &str, k1: &str, k2: &str) -> Option<String> {
    tx.query_row("SELECT digest FROM importSource WHERE kind=?1 AND deviceId=?2 AND k1=?3 AND k2=?4 AND source=?5", params![kind, STRAP, k1, k2, SOURCE], |r| r.get(0)).optional().ok().flatten()
}

fn prov_set(tx: &Transaction, kind: &str, k1: &str, k2: &str, digest: &str, now: i64) -> Result<(), String> {
    tx.execute("INSERT OR REPLACE INTO importSource (kind, deviceId, k1, k2, source, digest, importedAt) VALUES (?1,?2,?3,?4,?5,?6,?7)", params![kind, STRAP, k1, k2, SOURCE, digest, now]).map_err(|e| e.to_string())?;
    Ok(())
}

enum Outcome {
    Added,
    Updated,
    Unchanged,
    Kept,
}

fn tally(c: &mut ExportCounts, o: Outcome) {
    match o {
        Outcome::Added => c.added += 1,
        Outcome::Updated => c.updated += 1,
        Outcome::Unchanged => c.unchanged += 1,
        Outcome::Kept => c.kept_existing += 1,
    }
}

const SERIES_DAILY_SQL: &str = "SELECT * FROM dailyMetric WHERE deviceId=?1 AND day=?2";

fn write_day(tx: &Transaction, cols: &HashSet<String>, c: &Cycle, now: i64) -> Result<Outcome, String> {
    let cur = digest(tx, SERIES_DAILY_SQL, &[&STRAP, &c.day]);
    let ours = prov_get(tx, "dailyMetric", &c.day, "");
    let is_ours = matches!((&cur, &ours), (Some(a), Some(b)) if a == b);
    if cur.is_some() && !is_ours {
        return Ok(Outcome::Kept); // a row under the strap id that Amara did not write (or that changed since)
    }
    if cur.is_none() {
        // Strap preference by time window: NOOP/strap rows for the day, or strap heart rate across the cycle.
        let has_row: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM dailyMetric WHERE deviceId IN (?1, ?2) AND day=?3)", params![STRAP, COMPUTED, c.day], |r| r.get(0)).map_err(|e| e.to_string())?;
        if has_row {
            return Ok(Outcome::Kept);
        }
        let lo = c.onset.or(c.start);
        let hi = c.end.or(lo.map(|l| l + 36 * 3600));
        if let (Some(lo), Some(hi)) = (lo, hi) {
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM (SELECT 1 FROM hrSample WHERE deviceId=?1 AND ts BETWEEN ?2 AND ?3 LIMIT ?4)", params![STRAP, lo, hi, STRAP_COVERED_SAMPLES], |r| r.get(0)).map_err(|e| e.to_string())?;
            if n >= STRAP_COVERED_SAMPLES {
                return Ok(Outcome::Kept);
            }
        }
    }
    let effort = c.strain.map(|s| s * STRAIN_TO_EFFORT);
    put(
        tx,
        "dailyMetric",
        cols,
        vec![
            ("deviceId", Value::Text(STRAP.into())),
            ("day", Value::Text(c.day.clone())),
            ("totalSleepMin", real(c.asleep)),
            ("efficiency", real(c.eff_pct.map(|e| e / 100.0))),
            ("deepMin", real(c.deep)),
            ("remMin", real(c.rem)),
            ("lightMin", real(c.light)),
            ("restingHr", int(c.rhr)),
            ("avgHrv", real(c.hrv)),
            ("recovery", real(c.recovery)),
            ("strain", real(effort)),
            ("spo2Pct", real(c.spo2)),
            // WHOOP gives absolute °C, not a deviation from baseline, so it goes in skinTempC (NOOP's importer
            // puts it in skinTempDevC, which would read as a 34 °C fever).
            ("skinTempC", real(c.skin_c)),
            ("respRateBpm", real(c.resp)),
        ],
    )?;
    // The same per-day series NOOP's importer writes (Explore, correlations).
    let mut series: Vec<(&str, f64)> = Vec::new();
    let mut add = |k: &'static str, v: Option<f64>| {
        if let Some(v) = v {
            series.push((k, v));
        }
    };
    add("recovery", c.recovery);
    add("strain", effort);
    add("rhr", c.rhr);
    add("hrv", c.hrv);
    add("spo2", c.spo2);
    add("skin_temp", c.skin_c);
    add("resp_rate", c.resp);
    add("energy_kcal", c.kcal);
    add("avg_hr", c.avg_hr);
    add("max_hr", c.max_hr);
    add("sleep_total_min", c.asleep);
    add("in_bed_min", c.in_bed);
    add("sleep_deep_min", c.deep);
    add("sleep_rem_min", c.rem);
    add("sleep_light_min", c.light);
    add("awake_min", c.awake);
    add("sleep_efficiency", c.eff_pct);
    add("sleep_performance", c.perf);
    add("sleep_consistency", c.consistency);
    add("sleep_need_min", c.need);
    add("sleep_debt_min", c.debt);
    if let (Some(d), Some(r)) = (c.deep, c.rem) {
        add("restorative_min", Some(d + r));
        if let Some(a) = c.asleep.filter(|a| *a > 0.0) {
            add("restorative_pct", Some((d + r) / a * 100.0));
        }
    }
    if let (Some(a), Some(n)) = (c.asleep, c.need.filter(|n| *n > 0.0)) {
        add("hours_vs_needed_pct", Some(a / n * 100.0));
    }
    for (k, v) in series {
        tx.execute("INSERT OR REPLACE INTO metricSeries (deviceId, day, key, value) VALUES (?1,?2,?3,?4)", params![STRAP, c.day, k, v]).map_err(|e| e.to_string())?;
    }
    let new = digest(tx, SERIES_DAILY_SQL, &[&STRAP, &c.day]).unwrap_or_default();
    prov_set(tx, "dailyMetric", &c.day, "", &new, now)?;
    Ok(match cur {
        None => Outcome::Added,
        Some(old) if old == new => Outcome::Unchanged,
        Some(_) => Outcome::Updated,
    })
}

const SLEEP_SQL: &str = "SELECT * FROM sleepSession WHERE deviceId=?1 AND startTs=?2";

fn write_sleep(tx: &Transaction, cols: &HashSet<String>, s: &SleepRow, cycles: &[Cycle], now: i64) -> Result<Outcome, String> {
    let k1 = s.onset.to_string();
    let cur = digest(tx, SLEEP_SQL, &[&STRAP, &s.onset]);
    let ours = prov_get(tx, "sleepSession", &k1, "");
    let is_ours = matches!((&cur, &ours), (Some(a), Some(b)) if a == b);
    if cur.is_some() && !is_ours {
        return Ok(Outcome::Kept);
    }
    if cur.is_none() {
        // Any strap or NOOP-computed night that overlaps this one wins (rows Amara imported don't count).
        let overlap: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sleepSession s WHERE s.deviceId IN (?1, ?2) AND s.startTs < ?4 AND s.endTs > ?3
                   AND NOT EXISTS (SELECT 1 FROM importSource i WHERE i.kind='sleepSession' AND i.deviceId=s.deviceId AND i.k1=CAST(s.startTs AS TEXT)))",
                params![STRAP, COMPUTED, s.onset, s.wake],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if overlap {
            return Ok(Outcome::Kept);
        }
    }
    let mins = [("light", s.light), ("deep", s.deep), ("rem", s.rem), ("awake", s.awake)];
    // NOOP's own shape for imported nights: stage minutes (the export has no per-epoch timeline).
    let stages = mins.iter().any(|(_, v)| v.is_some()).then(|| {
        let m: serde_json::Map<String, serde_json::Value> = mins.iter().map(|(k, v)| ((*k).to_string(), serde_json::json!(v.unwrap_or(0.0)))).collect();
        serde_json::Value::Object(m).to_string()
    });
    // Resting HR and HRV live on the cycle row; borrow them when the cycle's sleep is this one.
    let cyc = cycles.iter().find(|c| c.onset == Some(s.onset) || c.wake == Some(s.wake));
    put(
        tx,
        "sleepSession",
        cols,
        vec![
            ("deviceId", Value::Text(STRAP.into())),
            ("startTs", Value::Integer(s.onset)),
            ("endTs", Value::Integer(s.wake)),
            ("efficiency", real(s.eff_pct.map(|e| e / 100.0))),
            ("restingHr", int(cyc.and_then(|c| c.rhr))),
            ("avgHrv", real(cyc.and_then(|c| c.hrv))),
            ("stagesJSON", text(stages.as_deref())),
            ("userEdited", Value::Integer(0)),
        ],
    )?;
    let new = digest(tx, SLEEP_SQL, &[&STRAP, &s.onset]).unwrap_or_default();
    prov_set(tx, "sleepSession", &k1, "", &new, now)?;
    Ok(match cur {
        None => Outcome::Added,
        Some(old) if old == new => Outcome::Unchanged,
        Some(_) => Outcome::Updated,
    })
}

const WORKOUT_SQL: &str = "SELECT * FROM workout WHERE deviceId=?1 AND startTs=?2 AND sport=?3";

fn write_workout(tx: &Transaction, cols: &HashSet<String>, w: &WorkoutRow, now: i64) -> Result<Outcome, String> {
    let k1 = w.start.to_string();
    let cur = digest(tx, WORKOUT_SQL, &[&STRAP, &w.start, &w.sport]);
    let ours = prov_get(tx, "workout", &k1, &w.sport);
    let is_ours = matches!((&cur, &ours), (Some(a), Some(b)) if a == b);
    if cur.is_some() && !is_ours {
        return Ok(Outcome::Kept);
    }
    if cur.is_none() {
        let overlap: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM workout x WHERE x.deviceId IN (?1, ?2) AND x.startTs < ?4 AND x.endTs > ?3 AND x.source <> ?5
                   AND NOT EXISTS (SELECT 1 FROM importSource i WHERE i.kind='workout' AND i.deviceId=x.deviceId AND i.k1=CAST(x.startTs AS TEXT) AND i.k2=x.sport))",
                params![STRAP, COMPUTED, w.start, w.end, SOURCE],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if overlap {
            return Ok(Outcome::Kept);
        }
    }
    let dur = (w.end - w.start) as f64;
    // Amara reads zonesJSON as seconds per zone ({"z1":…}); the CSV gives each zone as a share of the workout.
    let zones = w.zones.iter().any(Option::is_some).then(|| {
        let m: serde_json::Map<String, serde_json::Value> = w.zones.iter().enumerate().filter_map(|(i, z)| z.map(|p| (format!("z{}", i + 1), serde_json::json!((dur * p / 100.0).round())))).collect();
        serde_json::Value::Object(m).to_string()
    });
    put(
        tx,
        "workout",
        cols,
        vec![
            ("deviceId", Value::Text(STRAP.into())),
            ("startTs", Value::Integer(w.start)),
            ("endTs", Value::Integer(w.end)),
            ("sport", Value::Text(w.sport.clone())),
            ("source", Value::Text(SOURCE.into())),
            ("durationS", Value::Real(dur)),
            ("energyKcal", real(w.kcal)),
            ("avgHr", int(w.avg_hr)),
            ("maxHr", int(w.max_hr)),
            ("strain", real(w.strain.map(|s| s * STRAIN_TO_EFFORT))),
            ("distanceM", real(w.distance_m)),
            ("zonesJSON", text(zones.as_deref())),
        ],
    )?;
    let new = digest(tx, WORKOUT_SQL, &[&STRAP, &w.start, &w.sport]).unwrap_or_default();
    prov_set(tx, "workout", &k1, &w.sport, &new, now)?;
    Ok(match cur {
        None => Outcome::Added,
        Some(old) if old == new => Outcome::Unchanged,
        Some(_) => Outcome::Updated,
    })
}

const JOURNAL_SQL: &str = "SELECT * FROM journal WHERE deviceId=?1 AND day=?2 AND question=?3";

fn write_journal(tx: &Transaction, cols: &HashSet<String>, j: &JournalRow, now: i64) -> Result<Outcome, String> {
    let cur = digest(tx, JOURNAL_SQL, &[&STRAP, &j.day, &j.question]);
    let ours = prov_get(tx, "journal", &j.day, &j.question);
    let is_ours = matches!((&cur, &ours), (Some(a), Some(b)) if a == b);
    if cur.is_some() && !is_ours {
        return Ok(Outcome::Kept);
    }
    if cur.is_none() {
        // The same question already answered that day, by the journal or by an earlier import of the same data.
        let other: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM journal WHERE day=?1 AND question=?2)", params![j.day, j.question], |r| r.get(0)).map_err(|e| e.to_string())?;
        if other {
            return Ok(Outcome::Kept);
        }
    }
    put(
        tx,
        "journal",
        cols,
        vec![
            ("deviceId", Value::Text(STRAP.into())),
            ("day", Value::Text(j.day.clone())),
            ("question", Value::Text(j.question.clone())),
            ("answeredYes", Value::Integer(j.yes as i64)),
            ("notes", text(j.notes.as_deref())),
        ],
    )?;
    let new = digest(tx, JOURNAL_SQL, &[&STRAP, &j.day, &j.question]).unwrap_or_default();
    prov_set(tx, "journal", &j.day, &j.question, &new, now)?;
    Ok(match cur {
        None => Outcome::Added,
        Some(old) if old == new => Outcome::Unchanged,
        Some(_) => Outcome::Updated,
    })
}

/// Plan and (when `apply`) write the export in ONE transaction; without `apply` the transaction is rolled back,
/// so the preview's counts are exactly the import's counts.
pub(crate) fn run(conn: &mut Connection, p: &Parsed, file_name: &str, file_kind: &str, apply: bool, now: i64, progress: &mut dyn FnMut(&str, i64, i64)) -> Result<ExportReport, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(DDL).map_err(|e| e.to_string())?;
    let mut r = ExportReport { source: SOURCE.into(), applied: apply, file_kind: file_kind.into(), file_name: file_name.into(), files: p.files.clone(), naps_skipped: p.naps, warnings: p.warnings.clone(), finished_at: now, ..Default::default() };
    r.days.found = p.cycles.len() as i64;
    r.days.invalid = p.cycles_invalid;
    r.sleeps.found = p.sleeps.len() as i64;
    r.sleeps.invalid = p.sleeps_invalid;
    r.workouts.found = p.workouts.len() as i64;
    r.workouts.invalid = p.workouts_invalid;
    r.journal.found = p.journal.len() as i64;
    r.journal.invalid = p.journal_invalid;

    let (dc, sc, wc, jc) = (columns(&tx, "dailyMetric"), columns(&tx, "sleepSession"), columns(&tx, "workout"), columns(&tx, "journal"));
    let mut added_days: Vec<String> = Vec::new();
    let mut all_days: Vec<String> = p.cycles.iter().map(|c| c.day.clone()).collect();

    let step = |i: usize, total: usize| i % 100 == 0 || i + 1 == total;
    for (i, c) in p.cycles.iter().enumerate() {
        let o = write_day(&tx, &dc, c, now)?;
        if matches!(o, Outcome::Added) {
            added_days.push(c.day.clone());
        }
        tally(&mut r.days, o);
        if step(i, p.cycles.len()) {
            progress("days", i as i64 + 1, p.cycles.len() as i64);
        }
    }
    for (i, s) in p.sleeps.iter().enumerate() {
        let o = write_sleep(&tx, &sc, s, &p.cycles, now)?;
        if matches!(o, Outcome::Added) {
            added_days.push(s.day.clone());
        }
        tally(&mut r.sleeps, o);
        if step(i, p.sleeps.len()) {
            progress("sleeps", i as i64 + 1, p.sleeps.len() as i64);
        }
    }
    for (i, w) in p.workouts.iter().enumerate() {
        let o = write_workout(&tx, &wc, w, now)?;
        if matches!(o, Outcome::Added) {
            added_days.push(w.day.clone());
        }
        all_days.push(w.day.clone());
        tally(&mut r.workouts, o);
        if step(i, p.workouts.len()) {
            progress("workouts", i as i64 + 1, p.workouts.len() as i64);
        }
    }
    for (i, j) in p.journal.iter().enumerate() {
        let o = write_journal(&tx, &jc, j, now)?;
        if matches!(o, Outcome::Added) {
            added_days.push(j.day.clone());
        }
        all_days.push(j.day.clone());
        tally(&mut r.journal, o);
        if step(i, p.journal.len()) {
            progress("journal", i as i64 + 1, p.journal.len() as i64);
        }
    }
    all_days.extend(p.sleeps.iter().map(|s| s.day.clone()));
    r.first_day = all_days.iter().min().cloned();
    r.last_day = all_days.iter().max().cloned();
    r.added_first_day = added_days.iter().min().cloned();
    r.added_last_day = added_days.iter().max().cloned();
    progress("saving", 0, 0);
    if apply {
        tx.commit().map_err(|e| e.to_string())?;
    } else {
        tx.rollback().map_err(|e| e.to_string())?;
    }
    Ok(r)
}

// ───────────────────────────── Commands ─────────────────────────────

/// The file the user picked in the last preview. The import command takes no path, so only a file the user
/// chose in the native dialog can be imported.
static PICKED: Mutex<Option<PathBuf>> = Mutex::new(None);

fn health_store() -> Result<PathBuf, String> {
    let p = store_path();
    if !p.is_file() {
        return Err("Amara's health store isn't set up yet. Import NOOP history first (Settings › Health data).".into());
    }
    let home = dirs::home_dir().unwrap_or_default();
    if super::score::is_noop_store(&p, super::super::noop::resolve_noop_source().ok().as_deref(), &home) {
        return Err("Refusing to use NOOP's own database.".into());
    }
    Ok(p)
}

fn name_of(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().chars().take(120).collect()).unwrap_or_default()
}

pub(crate) fn preview_core(src: &Path, store: &Path, now: i64) -> Result<ExportReport, String> {
    let (loaded, kind) = load_export(src)?;
    let parsed = parse_export(loaded);
    let mut conn = super::store::open_rw(store).map_err(|_| "Amara's health store couldn't be opened.".to_string())?;
    run(&mut conn, &parsed, &name_of(src), kind, false, now, &mut |_, _, _| {})
}

/// Choose the export (a zip, or the unzipped folder) and show what importing it would do. Writes nothing.
#[tauri::command]
#[specta::specta]
pub async fn whoop_export_preview(app: tauri::AppHandle, kind: String) -> Result<Option<ExportReport>, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let store = health_store()?;
    let folder = kind == "folder";
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut d = app.dialog().file().set_title(if folder { "Choose the unzipped WHOOP export folder" } else { "Choose your WHOOP export (.zip)" });
        if !folder {
            d = d.add_filter("WHOOP export", &["zip", "csv"]);
        }
        if let Some(w) = app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        if folder { d.blocking_pick_folder() } else { d.blocking_pick_file() }
    })
    .await
    .map_err(|_| "The file picker couldn't open.".to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let src = path.clone();
    let report = blocking(move || preview_core(&src, &store, chrono::Utc::now().timestamp())).await?;
    *PICKED.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
    Ok(Some(report))
}

pub(crate) fn import_core(src: &Path, store: &Path, health: &Path, now: i64, progress: &mut dyn FnMut(&str, i64, i64)) -> Result<ExportReport, String> {
    let (loaded, kind) = load_export(src)?;
    let parsed = parse_export(loaded);
    let mut conn = super::store::open_rw(store).map_err(|_| "Amara's health store couldn't be opened.".to_string())?;
    let report = run(&mut conn, &parsed, &name_of(src), kind, true, now, progress)?;
    let _ = std::fs::write(health.join(REPORT_NAME), serde_json::to_vec(&report).unwrap_or_default());
    Ok(report)
}

/// Import the export chosen in the last preview. Rows are added in one transaction; nothing is deleted.
#[tauri::command]
#[specta::specta]
pub async fn whoop_export_import(app: tauri::AppHandle) -> Result<ExportReport, String> {
    use tauri::Emitter;
    let store = health_store()?;
    let src = PICKED.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Choose an export first.")?;
    let health = super::score::health_dir();
    let report = blocking(move || {
        let mut last = (String::new(), -1i64);
        import_core(&src, &store, &health, chrono::Utc::now().timestamp(), &mut |stage, done, total| {
            if last.0 != stage || done - last.1 >= 50 || done == total {
                last = (stage.to_string(), done);
                let _ = app.emit(PROGRESS_EVENT, ExportProgress { stage: stage.into(), done, total });
            }
        })
    })
    .await?;
    super::super::unified_log::log_line(
        "whoop_export",
        super::super::unified_log::Level::Info,
        &format!("days+{} sleeps+{} workouts+{} journal+{}", report.days.added, report.sleeps.added, report.workouts.added, report.journal.added),
    );
    *PICKED.lock().unwrap_or_else(|e| e.into_inner()) = None;
    Ok(report)
}

/// The summary of the last WHOOP export import, if there was one.
#[tauri::command]
#[specta::specta]
pub async fn whoop_export_last() -> Option<ExportReport> {
    std::fs::read(super::score::health_dir().join(REPORT_NAME)).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    // Synthetic data only (invented numbers, 2024 dates). Headers are WHOOP's own export headers; see
    // tasks/NOOP-BOX-SESSION.md for where they were checked.
    const CYCLES: &str = "\u{feff}Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Resting heart rate (bpm),Heart rate variability (ms),Skin temp (celsius),Blood oxygen %,Day Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),Sleep onset,Wake onset,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep efficiency %,Sleep consistency %,Sleep need (min),Sleep debt (min)\r\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,UTC+09:00,72,52,68.4,33.1,96.0,10.5,2450,165,68,2024-01-01 23:15:00,2024-01-02 06:30:00,85,14.2,420,455,210,95,115,35,92.3,88.0,480,60\r\n\
2024-01-02 23:40:00,2024-01-03 23:10:00,UTC+09:00,55,58,41.2,33.4,95.0,16.8,2980,178,74,2024-01-02 23:40:00,2024-01-03 07:10:00,70,15.0,390,430,220,70,100,40,90.0,80.0,500,110\r\n\
2024-01-03 23:10:00,,UTC+09:00,,,,,,,,,,,,,,,,,,,,,,,\r\n";
    const SLEEPS: &str = "Cycle start time,Cycle end time,Sleep onset,Wake onset,Cycle timezone,Nap,Sleep performance %,Respiratory rate (rpm),Asleep duration (min),In bed duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Awake duration (min),Sleep efficiency %,Sleep consistency %,Sleep need (min),Sleep debt (min)\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,2024-01-01 23:15:00,2024-01-02 06:30:00,UTC+09:00,false,85,14.2,420,455,210,95,115,35,92.3,88.0,480,60\n\
2024-01-02 23:40:00,2024-01-03 23:10:00,2024-01-02 23:40:00,2024-01-03 07:10:00,UTC+09:00,false,70,15.0,390,430,220,70,100,40,90.0,80.0,500,110\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,2024-01-02 14:00:00,2024-01-02 14:25:00,UTC+09:00,true,,,25,25,20,5,0,0,,,,\n";
    const WORKOUTS: &str = "Cycle start time,Cycle end time,Cycle timezone,Workout start time,Workout end time,Duration (min),Activity name,Activity Strain,Energy burned (cal),Max HR (bpm),Average HR (bpm),HR Zone 1 %,HR Zone 2 %,HR Zone 3 %,HR Zone 4 %,HR Zone 5 %,GPS enabled,Distance (meters),Altitude gain (meters),Altitude change (meters)\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,UTC+09:00,2024-01-02 17:00:00,2024-01-02 17:45:00,45,Running,10.5,540,182,158,5.0,20.0,40.0,30.0,5.0,true,7200.5,35,3\n\
2024-01-02 23:40:00,2024-01-03 23:10:00,UTC+09:00,2024-01-03 18:30:00,2024-01-03 19:15:00,45,Weightlifting,8.4,310,150,120,30.0,40.0,20.0,8.0,2.0,false,,,\n";
    const JOURNAL: &str = "Cycle start time,Cycle end time,Cycle timezone,Question text,Answered yes,Notes\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,UTC+09:00,Did you drink any alcohol?,false,\n\
2024-01-01 23:15:00,2024-01-02 23:40:00,UTC+09:00,Did you have any caffeine?,true,\"One coffee, in the morning\"\n";

    struct Dir(PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn dir() -> Dir {
        let d = std::env::temp_dir().join(format!("amara-whoop-export-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        Dir(d)
    }

    fn folder(d: &Path, files: &[(&str, &str)]) -> PathBuf {
        let f = d.join("export");
        std::fs::create_dir_all(&f).unwrap();
        for (n, c) in files {
            std::fs::write(f.join(n), c).unwrap();
        }
        f
    }

    fn all_files() -> Vec<(&'static str, &'static str)> {
        vec![("physiological_cycles.csv", CYCLES), ("sleeps.csv", SLEEPS), ("workouts.csv", WORKOUTS), ("journal_entries.csv", JOURNAL)]
    }

    /// A zip writer for the tests: stored or deflated entries, central directory, no ZIP64.
    fn make_zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
        let mut out: Vec<u8> = Vec::new();
        let mut cd: Vec<u8> = Vec::new();
        for (name, data, deflate) in entries {
            let mut crc = flate2::Crc::new();
            crc.update(data);
            let comp: Vec<u8> = if *deflate {
                let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                e.write_all(data).unwrap();
                e.finish().unwrap()
            } else {
                data.to_vec()
            };
            let method: u16 = if *deflate { 8 } else { 0 };
            let off = out.len() as u32;
            out.extend(b"PK\x03\x04");
            out.extend(20u16.to_le_bytes());
            out.extend(0u16.to_le_bytes());
            out.extend(method.to_le_bytes());
            out.extend([0u8; 4]);
            out.extend(crc.sum().to_le_bytes());
            out.extend((comp.len() as u32).to_le_bytes());
            out.extend((data.len() as u32).to_le_bytes());
            out.extend((name.len() as u16).to_le_bytes());
            out.extend(0u16.to_le_bytes());
            out.extend(name.as_bytes());
            out.extend(&comp);
            cd.extend(b"PK\x01\x02");
            cd.extend(20u16.to_le_bytes());
            cd.extend(20u16.to_le_bytes());
            cd.extend(0u16.to_le_bytes());
            cd.extend(method.to_le_bytes());
            cd.extend([0u8; 4]);
            cd.extend(crc.sum().to_le_bytes());
            cd.extend((comp.len() as u32).to_le_bytes());
            cd.extend((data.len() as u32).to_le_bytes());
            cd.extend((name.len() as u16).to_le_bytes());
            cd.extend([0u8; 12]);
            cd.extend(off.to_le_bytes());
            cd.extend(name.as_bytes());
        }
        let cd_off = out.len() as u32;
        out.extend(&cd);
        out.extend(b"PK\x05\x06");
        out.extend([0u8; 4]);
        out.extend((entries.len() as u16).to_le_bytes());
        out.extend((entries.len() as u16).to_le_bytes());
        out.extend((cd.len() as u32).to_le_bytes());
        out.extend(cd_off.to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out
    }

    fn store(d: &Path) -> PathBuf {
        let p = d.join("whoop.sqlite");
        super::super::store::open_rw(&p).unwrap();
        p
    }

    fn run_import(src: &Path, store: &Path, apply: bool) -> ExportReport {
        let (l, k) = load_export(src).unwrap();
        let p = parse_export(l);
        let mut c = super::super::store::open_rw(store).unwrap();
        run(&mut c, &p, "x", k, apply, 1_700_000_000, &mut |_, _, _| {}).unwrap()
    }

    fn count(c: &Connection, table: &str) -> i64 {
        c.query_row(&format!("SELECT COUNT(*) FROM \"{table}\""), [], |r| r.get(0)).unwrap_or(0)
    }

    fn snapshot(c: &Connection) -> Vec<(String, i64)> {
        ["dailyMetric", "sleepSession", "workout", "journal", "metricSeries", "importSource", "hrSample"].iter().map(|t| (t.to_string(), count(c, t))).collect()
    }

    #[test]
    fn headers_normalise_like_noop() {
        assert_eq!(norm_header("Heart rate variability (ms)"), "heart_rate_variability_ms");
        assert_eq!(norm_header("Recovery score %"), "recovery_score_pct");
        assert_eq!(norm_header("Deep (SWS) duration (min)"), "deep_sws_duration_min");
        assert_eq!(norm_header(" Cycle start time "), "cycle_start_time");
        assert_eq!(norm_header("HR Zone 1 %"), "hr_zone_1_pct");
        assert_eq!(norm_header("Skin temp (f)"), "skin_temp_f");
    }

    #[test]
    fn csv_reader_handles_bom_quotes_crlf_and_delimiters() {
        let t = Table::parse("\u{feff}a,b,c\r\n1,\"x, \"\"y\"\"\",3\r\n\r\n4,\"multi\nline\",6".as_bytes());
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.cell(&t.rows[0], &["b"]), Some("x, \"y\""));
        assert_eq!(t.cell(&t.rows[1], &["b"]), Some("multi\nline"));
        assert!(t.has("a"));
        let semi = Table::parse(b"cycle_start_time;recovery_score_pct\n2024-01-01 00:00:00;50\n");
        assert_eq!(semi.num(&semi.rows[0], &["recovery_score_pct"]), Some(50.0));
        let latin = Table::parse(&[b'a', b',', b'b', b'\n', 0xE9, b',', b'2', b'\n']);
        assert_eq!(latin.rows.len(), 1);
        assert_eq!(parse_num("1,234"), Some(1234.0));
        assert_eq!(parse_num("62 ms"), Some(62.0));
        assert_eq!(parse_num("nan"), None);
    }

    #[test]
    fn times_use_the_rows_own_offset_and_wake_day() {
        assert_eq!(tz_minutes(Some("UTC+01:00")), 60);
        assert_eq!(tz_minutes(Some("UTC-05:00")), -300);
        assert_eq!(tz_minutes(Some("+02:30")), 150);
        assert_eq!(tz_minutes(Some("UTC+0530")), 330);
        assert_eq!((tz_minutes(Some("Z")), tz_minutes(None), tz_minutes(Some("UTC+99:00"))), (0, 0, 0));
        // 06:30 at UTC+01:00 is 05:30 UTC
        assert_eq!(parse_ts(Some("2024-01-02 06:30:00"), 60), Some(1_704_173_400));
        assert_eq!(parse_ts(Some("2024-01-02T05:30:00Z"), 60), Some(1_704_173_400));
        assert_eq!(parse_ts(Some("2024-01-02 06:30:00+0100"), 0), Some(1_704_173_400));
        assert_eq!(parse_ts(Some("nonsense"), 0), None);
        // 23:40 in Tokyo is still the same day there, though it is 14:40 UTC.
        assert_eq!(day_of(parse_ts(Some("2024-01-02 23:40:00"), 540).unwrap(), 540).as_deref(), Some("2024-01-02"));
    }

    #[test]
    fn reads_a_folder_a_stored_zip_a_deflated_zip_and_ignores_the_rest() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        std::fs::create_dir_all(f.join("__MACOSX")).unwrap();
        std::fs::write(f.join("__MACOSX").join("._sleeps.csv"), "junk").unwrap();
        std::fs::write(f.join("notes.txt"), "x").unwrap();
        let (l, kind) = load_export(&f).unwrap();
        assert_eq!((kind, l.files.len()), ("folder", 4));

        for deflate in [false, true] {
            let entries: Vec<(&str, &[u8], bool)> = vec![
                ("my_whoop_data_2024/physiological_cycles.csv", CYCLES.as_bytes(), deflate),
                ("my_whoop_data_2024/sleeps.csv", SLEEPS.as_bytes(), deflate),
                ("my_whoop_data_2024/workouts.csv", WORKOUTS.as_bytes(), deflate),
                ("my_whoop_data_2024/journal_entries.csv", JOURNAL.as_bytes(), deflate),
                ("__MACOSX/my_whoop_data_2024/._sleeps.csv", b"junk", false),
                ("my_whoop_data_2024/readme.txt", b"hello", false),
            ];
            let z = d.0.join(format!("e{deflate}.zip"));
            std::fs::write(&z, make_zip(&entries)).unwrap();
            let (l, kind) = load_export(&z).unwrap();
            assert_eq!((kind, l.files.len()), ("zip", 4), "deflate={deflate}");
            let p = parse_export(l);
            assert_eq!((p.cycles.len(), p.sleeps.len(), p.workouts.len(), p.journal.len(), p.naps), (2, 2, 2, 2, 1));
        }
    }

    #[test]
    fn zip_guards_bad_crc_garbage_and_wrong_input() {
        let d = dir();
        let mut z = make_zip(&[("physiological_cycles.csv", CYCLES.as_bytes(), false), ("sleeps.csv", SLEEPS.as_bytes(), false)]);
        // Flip a byte inside the first entry's data: its CRC no longer matches, so it is skipped, not half-read.
        z[30 + "physiological_cycles.csv".len() + 10] ^= 0xFF;
        let p = d.0.join("bad.zip");
        std::fs::write(&p, &z).unwrap();
        let (l, _) = load_export(&p).unwrap();
        assert_eq!(l.files.keys().copied().collect::<Vec<_>>(), vec![Kind::Sleeps]);
        assert!(l.warnings.iter().any(|w| w.contains("unreadable")));
        // Not a zip, a zip with no WHOOP files, and a missing path
        let t = d.0.join("notes.txt");
        std::fs::write(&t, "hi").unwrap();
        assert!(load_export(&t).unwrap_err().contains("zip"));
        let other = d.0.join("other.zip");
        std::fs::write(&other, make_zip(&[("a.csv", b"x,y\n1,2\n", false)])).unwrap();
        assert!(load_export(&other).unwrap_err().contains("doesn't look like a WHOOP export"));
        let trunc = d.0.join("trunc.zip");
        std::fs::write(&trunc, &z[..z.len() / 2]).unwrap();
        assert!(load_export(&trunc).is_err());
        assert!(load_export(&d.0.join("missing")).is_err());
    }

    #[test]
    fn localised_names_and_renamed_files_are_found_by_name_or_header() {
        let d = dir();
        let f = folder(&d.0, &[("physiologische_zyklen.csv", CYCLES), ("Schlaf.csv", SLEEPS), ("x1.csv", WORKOUTS), ("x2.csv", JOURNAL)]);
        let (l, _) = load_export(&f).unwrap();
        assert_eq!(l.files.len(), 4);
    }

    #[test]
    fn maps_the_export_into_noops_tables() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = store(&d.0);
        let r = run_import(&f, &s, true);
        assert_eq!(r.source, "whoop-export");
        assert_eq!(r.files.len(), 4);
        assert_eq!((r.days.found, r.days.added, r.days.invalid), (2, 2, 1)); // the open cycle has no wake or end yet
        assert_eq!((r.sleeps.added, r.workouts.added, r.journal.added, r.naps_skipped), (2, 2, 2, 1));
        assert_eq!((r.first_day.as_deref(), r.last_day.as_deref()), (Some("2024-01-02"), Some("2024-01-03")));
        let c = Connection::open(&s).unwrap();
        // Day: keyed by the wake day, efficiency as a fraction, Day Strain on Amara's 0-100 axis, °C in skinTempC
        let (rec, hrv, rhr, eff, strain, skin_dev, skin, asleep, deep): (f64, f64, i64, f64, f64, Option<f64>, f64, f64, f64) = c
            .query_row("SELECT recovery, avgHrv, restingHr, efficiency, strain, skinTempDevC, skinTempC, totalSleepMin, deepMin FROM dailyMetric WHERE deviceId='my-whoop' AND day='2024-01-02'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))
            .unwrap();
        assert_eq!((rec, hrv, rhr, asleep, deep), (72.0, 68.4, 52, 420.0, 95.0));
        assert!((eff - 0.923).abs() < 1e-9 && (strain - 10.5 * 100.0 / 21.0).abs() < 1e-9 && (skin - 33.1).abs() < 1e-9);
        assert_eq!(skin_dev, None);
        let series: f64 = c.query_row("SELECT value FROM metricSeries WHERE deviceId='my-whoop' AND day='2024-01-02' AND key='restorative_min'", [], |r| r.get(0)).unwrap();
        assert_eq!(series, 210.0);
        // Sleep: stage minutes in NOOP's dictionary shape, rhr/hrv borrowed from the cycle; the nap is not stored
        let (st, e, shr, sh): (String, f64, i64, f64) = c.query_row("SELECT stagesJSON, efficiency, restingHr, avgHrv FROM sleepSession WHERE deviceId='my-whoop' AND startTs=?1", [parse_ts(Some("2024-01-01 23:15:00"), 540).unwrap()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
        let v: serde_json::Value = serde_json::from_str(&st).unwrap();
        assert_eq!((v["light"].as_f64(), v["deep"].as_f64(), v["rem"].as_f64(), v["awake"].as_f64()), (Some(210.0), Some(95.0), Some(115.0), Some(35.0)));
        assert!((e - 0.923).abs() < 1e-9 && shr == 52 && sh == 68.4);
        assert_eq!(count(&c, "sleepSession"), 2);
        // Workout: source, zones as seconds, strain scaled, distance
        let (src, zones, dur, ws, dist, avg): (String, String, f64, f64, f64, i64) = c.query_row("SELECT source, zonesJSON, durationS, strain, distanceM, avgHr FROM workout WHERE sport='Running'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).unwrap();
        let z: serde_json::Value = serde_json::from_str(&zones).unwrap();
        assert_eq!((src.as_str(), dur, avg), ("whoop-export", 2700.0, 158));
        assert_eq!((z["z1"].as_f64(), z["z3"].as_f64(), z["z5"].as_f64()), (Some(135.0), Some(1080.0), Some(135.0)));
        assert!((ws - 10.5 * 100.0 / 21.0).abs() < 1e-9 && dist == 7200.5);
        // Amara's own zone reader turns them into minutes
        assert_eq!(crate::commands::noop::decode_zone_minutes(Some(&zones)).map(|m| m[2]), Some(18.0));
        // Journal: real header "Answered yes", quoted comma kept, on the cycle's wake day
        let (yes, notes): (i64, String) = c.query_row("SELECT answeredYes, notes FROM journal WHERE question='Did you have any caffeine?'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((yes, notes.as_str()), (1, "One coffee, in the morning"));
        let day: String = c.query_row("SELECT day FROM journal LIMIT 1", [], |r| r.get(0)).unwrap();
        assert_eq!(day, "2024-01-02");
        // Every imported row is marked
        assert_eq!(count(&c, "importSource"), 2 + 2 + 2 + 2);
        let sources: i64 = c.query_row("SELECT COUNT(DISTINCT source) FROM importSource WHERE source='whoop-export'", [], |r| r.get(0)).unwrap();
        assert_eq!(sources, 1);
    }

    #[test]
    fn importing_twice_changes_nothing() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = store(&d.0);
        run_import(&f, &s, true);
        let before = snapshot(&Connection::open(&s).unwrap());
        let dump = |c: &Connection| -> String {
            ["dailyMetric", "sleepSession", "workout", "journal", "metricSeries", "importSource"].iter().map(|t| {
                let mut st = c.prepare(&format!("SELECT * FROM \"{t}\" ORDER BY 1,2,3")).unwrap();
                let n = st.column_count();
                st.query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get_ref(i).unwrap())).collect::<Vec<_>>().join("|"))).unwrap().flatten().collect::<Vec<_>>().join("\n")
            }).collect::<Vec<_>>().join("\n--\n")
        };
        let first = dump(&Connection::open(&s).unwrap());
        let r2 = run_import(&f, &s, true);
        assert_eq!((r2.days.added, r2.days.updated, r2.days.unchanged), (0, 0, 2));
        assert_eq!((r2.sleeps.added, r2.sleeps.unchanged, r2.workouts.unchanged, r2.journal.unchanged), (0, 2, 2, 2));
        assert_eq!(r2.days.kept_existing + r2.sleeps.kept_existing + r2.workouts.kept_existing + r2.journal.kept_existing, 0);
        let c = Connection::open(&s).unwrap();
        assert_eq!(snapshot(&c), before);
        assert_eq!(dump(&c), first);
        // Also from a zip of the same files
        let z = d.0.join("e.zip");
        let entries: Vec<(&str, &[u8], bool)> = vec![("physiological_cycles.csv", CYCLES.as_bytes(), true), ("sleeps.csv", SLEEPS.as_bytes(), true), ("workouts.csv", WORKOUTS.as_bytes(), true), ("journal_entries.csv", JOURNAL.as_bytes(), true)];
        std::fs::write(&z, make_zip(&entries)).unwrap();
        let r3 = run_import(&z, &s, true);
        assert_eq!((r3.days.added, r3.sleeps.added, r3.workouts.added, r3.journal.added), (0, 0, 0, 0));
        assert_eq!(dump(&Connection::open(&s).unwrap()), first);
    }

    #[test]
    fn a_newer_export_refreshes_only_rows_amara_still_owns() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = store(&d.0);
        run_import(&f, &s, true);
        // A newer export carries a corrected recovery for day 1 and the open cycle's scores for day 3.
        let newer = CYCLES.replace(",72,52,68.4,", ",74,52,68.4,");
        let d2 = dir();
        let f2 = folder(&d2.0, &[("physiological_cycles.csv", &newer), ("sleeps.csv", SLEEPS)]);
        // Someone edits day 2 by hand after the first import: it must never be overwritten.
        Connection::open(&s).unwrap().execute("UPDATE dailyMetric SET recovery = 99 WHERE day='2024-01-03'", []).unwrap();
        let r = run_import(&f2, &s, true);
        assert_eq!((r.days.updated, r.days.kept_existing, r.days.unchanged), (1, 1, 0));
        let c = Connection::open(&s).unwrap();
        let rec = |day: &str| -> f64 { c.query_row("SELECT recovery FROM dailyMetric WHERE day=?1", [day], |r| r.get(0)).unwrap() };
        assert_eq!((rec("2024-01-02"), rec("2024-01-03")), (74.0, 99.0));
    }

    #[test]
    fn strap_and_noop_rows_win_by_time_window_and_nothing_is_deleted() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = store(&d.0);
        let t = |x: &str| parse_ts(Some(x), 540).unwrap();
        {
            let c = Connection::open(&s).unwrap();
            c.execute_batch(DDL).unwrap();
            // NOOP-computed day for 2024-01-02, a strap-recorded night overlapping 01-02..03, a strap workout
            // overlapping the run, a manual weightlifting entry at a different time, and a journal answer.
            c.execute("INSERT INTO dailyMetric (deviceId, day, recovery) VALUES ('my-whoop-noop','2024-01-02',61)", []).unwrap();
            c.execute("INSERT INTO sleepSession (deviceId, startTs, endTs) VALUES ('my-whoop-noop', ?1, ?2)", params![t("2024-01-02 23:50:00"), t("2024-01-03 06:50:00")]).unwrap();
            c.execute("INSERT INTO workout (deviceId, startTs, endTs, sport, source) VALUES ('my-whoop', ?1, ?2, 'Run', 'strap')", params![t("2024-01-02 17:10:00"), t("2024-01-02 17:30:00")]).unwrap();
            c.execute("INSERT INTO workout (deviceId, startTs, endTs, sport, source) VALUES ('my-whoop', ?1, ?2, 'Weightlifting', 'manual')", params![t("2024-01-03 07:00:00"), t("2024-01-03 07:30:00")]).unwrap();
            c.execute("INSERT INTO journal (deviceId, day, question, answeredYes) VALUES ('noop-journal','2024-01-02','Did you have any caffeine?',0)", []).unwrap();
            // strap heart rate across the 01-03 cycle (>= 5 minutes of seconds)
            let mut ins = c.prepare("INSERT INTO hrSample (deviceId, ts, bpm) VALUES ('my-whoop', ?1, 60)").unwrap();
            for i in 0..400 {
                ins.execute([t("2024-01-02 23:50:00") + i]).unwrap();
            }
        }
        let before: Vec<String> = {
            let c = Connection::open(&s).unwrap();
            let mut st = c.prepare("SELECT 'd'||deviceId||day||IFNULL(recovery,'') FROM dailyMetric UNION ALL SELECT 's'||deviceId||startTs||endTs FROM sleepSession UNION ALL SELECT 'w'||deviceId||startTs||sport||source FROM workout UNION ALL SELECT 'j'||deviceId||day||question||answeredYes FROM journal").unwrap();
            st.query_map([], |r| r.get(0)).unwrap().flatten().collect()
        };
        let r = run_import(&f, &s, true);
        // Both days are covered (a NOOP row for the 2nd, strap heart rate over the 3rd's window): nothing added.
        assert_eq!((r.days.added, r.days.kept_existing), (0, 2));
        // The 01-01..02 night is free (added); the 01-02..03 night overlaps the NOOP night (kept).
        assert_eq!((r.sleeps.added, r.sleeps.kept_existing), (1, 1));
        // The run overlaps the strap workout (kept); weightlifting doesn't overlap the manual one (added).
        assert_eq!((r.workouts.added, r.workouts.kept_existing), (1, 1));
        // The caffeine answer exists on another device that day (kept); alcohol is new.
        assert_eq!((r.journal.added, r.journal.kept_existing), (1, 1));
        let c = Connection::open(&s).unwrap();
        let mut st = c.prepare("SELECT 'd'||deviceId||day||IFNULL(recovery,'') FROM dailyMetric UNION ALL SELECT 's'||deviceId||startTs||endTs FROM sleepSession UNION ALL SELECT 'w'||deviceId||startTs||sport||source FROM workout UNION ALL SELECT 'j'||deviceId||day||question||answeredYes FROM journal").unwrap();
        let after: Vec<String> = st.query_map([], |r| r.get(0)).unwrap().flatten().collect();
        for row in &before {
            assert!(after.contains(row), "existing row changed or removed: {row}");
        }
        assert_eq!(after.len(), before.len() + 3);
        assert_eq!(count(&c, "hrSample"), 400);
    }

    #[test]
    fn preview_counts_match_the_import_and_write_nothing() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = store(&d.0);
        let rep = preview_core(&f, &s, 5).unwrap();
        assert!(!rep.applied);
        let c = Connection::open(&s).unwrap();
        // the tables the import needs may exist (rolled-back DDL is gone with the transaction), but hold no rows
        for t in ["dailyMetric", "sleepSession", "workout", "journal", "metricSeries", "importSource"] {
            assert_eq!(count(&c, t), 0, "{t}");
        }
        let real = import_core(&f, &s, &d.0, 6, &mut |_, _, _| {}).unwrap();
        assert!(real.applied);
        assert_eq!((rep.days.clone(), rep.sleeps.clone(), rep.workouts.clone(), rep.journal.clone()), (real.days.clone(), real.sleeps.clone(), real.workouts.clone(), real.journal.clone()));
        assert_eq!((rep.added_first_day.clone(), rep.added_last_day.clone()), (real.added_first_day.clone(), real.added_last_day.clone()));
        // a second preview now shows everything as already imported
        let again = preview_core(&f, &s, 7).unwrap();
        assert_eq!((again.days.added, again.days.unchanged), (0, 2));
        // the summary is saved for the UI
        let saved: ExportReport = serde_json::from_slice(&std::fs::read(d.0.join(REPORT_NAME)).unwrap()).unwrap();
        assert_eq!(saved.days.added, 2);
    }

    #[test]
    fn handles_missing_files_columns_fahrenheit_and_junk_rows() {
        let d = dir();
        // Cycles only, Fahrenheit skin temp, a missing column set, a junk row, no sleeps.csv (sleep comes from the cycle)
        let cyc = "Cycle start time,Cycle end time,Cycle timezone,Recovery score %,Skin temp (f),Sleep onset,Wake onset,Asleep duration (min)\n\
2024-02-01 22:00:00,2024-02-02 22:30:00,UTC-05:00,80,93.2,2024-02-01 22:00:00,2024-02-02 06:00:00,450\n\
not a date,,,,,,,\n\
,,,,,,,\n";
        let f = folder(&d.0, &[("physiological_cycles.csv", cyc)]);
        let s = store(&d.0);
        let r = run_import(&f, &s, true);
        assert_eq!((r.days.added, r.days.invalid, r.sleeps.added, r.workouts.found, r.journal.found), (1, 1, 1, 0, 0));
        let c = Connection::open(&s).unwrap();
        let (skin, day): (f64, String) = c.query_row("SELECT skinTempC, day FROM dailyMetric", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert!((skin - 34.0).abs() < 1e-9);
        assert_eq!(day, "2024-02-02");
        let st: Option<String> = c.query_row("SELECT stagesJSON FROM sleepSession", [], |r| r.get(0)).unwrap();
        assert_eq!(st, None);
        // an empty folder or a CSV with the wrong columns is a clear error, not an empty import
        let d3 = dir();
        let e = folder(&d3.0, &[("a.csv", "x,y\n1,2\n")]);
        assert!(load_export(&e).is_err());
    }

    #[test]
    fn older_stores_without_optional_columns_still_import() {
        let d = dir();
        let f = folder(&d.0, &all_files());
        let s = d.0.join("old.sqlite");
        let c = Connection::open(&s).unwrap();
        c.execute_batch(
            r#"CREATE TABLE "dailyMetric" ("deviceId" TEXT NOT NULL, "day" TEXT NOT NULL, "totalSleepMin" DOUBLE, "efficiency" DOUBLE, "recovery" DOUBLE, "strain" DOUBLE, PRIMARY KEY ("deviceId","day"));
               CREATE TABLE "hrSample" ("deviceId" TEXT NOT NULL, "ts" INTEGER NOT NULL, "bpm" INTEGER NOT NULL, PRIMARY KEY ("deviceId","ts"));"#,
        )
        .unwrap();
        drop(c);
        let r = run_import(&f, &s, true);
        assert_eq!(r.days.added, 2);
    }
}
