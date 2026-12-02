//! Neuro page take with or without Muse sessions (Taisun's prompt, 2026-12-02).
//!
//! The numeric take (`amaraTake/facts.ts` `neuroFacts`) still runs on days with a session today. On
//! every other day it used to return nothing (the old gate: `if (!todays.length) return null`, no
//! session TODAY means no take, however many sessions exist). This module gives that page two things:
//!
//! 1. **Words for the mind, always.** A short line in Amara's own words on the qualities Taisun is
//!    cultivating, rotated against the Neuro take log. Practical suggestions (reading, journaling,
//!    attention, reflection) are not in the take: they come through the suggestion catalog's
//!    `general` Neuro entries, the same block Fitness uses (2026-12-02).
//! 2. **A Neuro-informed suggestion, only when the evidence allows it.** Built from the existing
//!    deterministic NEUROSENSE records (`neuro_training`, decision 0059): only eligible sessions
//!    (live, enough valid signal, trained long enough), only trends with `confidence != none` (at
//!    least 5 comparable sessions, the existing 0059 gate), and only one feature direction at a time.
//!    Unreliable or too-few sessions say so and fall back to general practice. EEG figures are never
//!    read as thoughts, ability, emotion or mental health.
//!
//! No model is called and nothing is stored here: the take log records what was shown.

use super::shared::task::{blocking, JoinErr};
use serde::Serialize;
use std::path::Path;

/// How many recent Neuro takes a line must not appear in.
const RECENT_WINDOW: usize = 6;

#[derive(Clone, Copy)]
struct Line {
    id: &'static str,
    theme: &'static str,
    words: &'static str,
}

/// Words for the mind, first in the take (2026-12-02). Amara's own words, never presented as a
/// quotation. The themes are the qualities Taisun is cultivating, taken from his own notes: honest
/// clarity, courage where it matters, presence, breadth of mind, centred composure, and strategy
/// with integrity.
const LINES: &[Line] = &[
    Line { id: "clarity-true-thing", theme: "clarity", words: "Clarity starts with saying the true thing to yourself first. Notice where you're telling yourself a softer story today." },
    Line { id: "clarity-uncomfortable", theme: "clarity", words: "The truth you're avoiding is usually the one that would free up the most room in your head. Look at it for one honest minute." },
    Line { id: "courage-where-it-counts", theme: "courage", words: "Boldness is easy where nothing is at stake. Bring it today to something you actually care about." },
    Line { id: "courage-first-move", theme: "courage", words: "Courage is rarely a big moment. It's the small honest move you make before you feel ready." },
    Line { id: "presence-stay", theme: "presence", words: "Stay with what's in front of you a little longer than is comfortable. Attention given fully is its own kind of strength." },
    Line { id: "presence-closeness", theme: "presence", words: "Closeness asks you to stay when the instinct is to step back. Notice that instinct today, and choose on purpose." },
    Line { id: "breadth-other-channels", theme: "breadth", words: "A sharp mind is fed by poetry and philosophy as much as by physics. Let something outside your usual measuring stick in today." },
    Line { id: "breadth-beginner", theme: "breadth", words: "The mind grows at the edge of what it doesn't know yet. Be a beginner at something today." },
    Line { id: "centre-aikido", theme: "composure", words: "You don't meet force with force; you stay centred and let it pass. Keep your centre in today's friction." },
    Line { id: "centre-breath", theme: "composure", words: "Calm isn't the absence of storms; it's knowing how to breathe through them. Come back to the breath when the day speeds up." },
    Line { id: "strategy-honest-game", theme: "strategy", words: "Think a few moves ahead, but play an honest game. A strategy that costs trust is an expensive one." },
    Line { id: "strategy-pause", theme: "strategy", words: "The strongest move often starts with a pause. Before you react today, take one breath and look at the whole board." },
];

/// A line not shown in the recent Neuro takes, stable for the day, avoiding the last take's theme.
fn pick_line(day: &str, recent: &[String]) -> Line {
    let used = |l: &Line| recent.iter().any(|t| t.contains(l.words));
    let last_theme = LINES
        .iter()
        .find(|l| recent.first().is_some_and(|t| t.contains(l.words)))
        .map(|l| l.theme);
    let mut pool: Vec<Line> = LINES
        .iter()
        .copied()
        .filter(|l| !used(l) && Some(l.theme) != last_theme)
        .collect();
    if pool.is_empty() {
        pool = LINES.iter().copied().filter(|l| !used(l)).collect();
    }
    if pool.is_empty() {
        pool = LINES.to_vec();
    }
    let seed = day
        .bytes()
        .fold(7919u64, |h, b| h.wrapping_mul(31) ^ u64::from(b));
    pool[(seed % pool.len() as u64) as usize]
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NeuroEvidence {
    /// What the records show.
    pub observed: String,
    /// What it might mean (never a claim about the mind itself).
    pub interpretation: String,
    /// A possible explanation that needs more sessions to test.
    pub hypothesis: String,
    /// What to try.
    pub recommendation: String,
    /// none | low | medium | high (the 0059 trend confidence).
    pub confidence: String,
    pub sessions: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NeuroTakeBasis {
    /// The words for the mind shown first, and their theme.
    pub line_id: String,
    pub line_theme: String,
    /// Present only when the evidence supports it.
    pub evidence: Option<NeuroEvidence>,
    /// Why there is no Neuro-informed part, when there isn't one.
    pub evidence_note: Option<String>,
    /// The full take text the page shows.
    pub text: String,
    /// Changes when the line or the evidence changes (the take cache key).
    pub fingerprint: String,
}

/// Neuro takes from days before `day` (today's own take must not push today's pick along).
fn recent_neuro_texts(data: &Path, day: &str) -> Vec<String> {
    let Ok(raw) = std::fs::read_to_string(data.join("takes").join("take_log.jsonl")) else {
        return vec![];
    };
    raw.lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .filter(|v| v["page"].as_str() == Some("neuro") && v["day"].as_str() != Some(day))
        .filter_map(|v| v["text"].as_str().map(str::to_string))
        .take(RECENT_WINDOW)
        .collect()
}

/// Neuro-informed part from the existing 0059 records and trends, or why there is none.
fn evidence_of(
    records: &[super::neuro_training::TrainingRecord],
) -> (Option<NeuroEvidence>, Option<String>) {
    if records.is_empty() {
        return (
            None,
            Some("No Muse training sessions yet, so this is general practice.".into()),
        );
    }
    let eligible = records.iter().filter(|r| r.eligible).count();
    if eligible == 0 {
        return (None, Some("Recent sessions didn't meet the signal-quality rules, so nothing is read from them.".into()));
    }
    let trends = super::neuro_training::trends_from(records);
    // The strongest single feature with a real trend (confidence above none), from one protocol.
    let best = trends
        .protocols
        .iter()
        .flat_map(|p| p.features.iter().map(move |f| (p, f)))
        .filter(|(_, f)| {
            f.confidence != "none"
                && matches!(f.feature.as_str(), "valid_pct" | "final_threshold_scale")
        })
        .max_by_key(|(_, f)| f.n);
    let Some((p, f)) = best else {
        return (
            None,
            Some(format!("{eligible} session(s) met the quality rules; at least 5 comparable sessions are needed before a trend is read.")),
        );
    };
    let (interpretation, hypothesis, recommendation) = match (f.feature.as_str(), f.direction.as_str()) {
        ("valid_pct", "lower") => (
            "Recent sessions kept less clean signal than earlier ones.",
            "Headband fit or movement may differ between sessions; it isn't a sign about your mind.",
            "Before the next session, re-seat the headband and sit still for the first minute; keep the session short.",
        ),
        ("final_threshold_scale", "higher") => (
            "The training target has been rising over sessions, as the protocol adapts to you.",
            "The practice may be getting more familiar; more sessions would show whether it holds.",
            "Try extending the next session by 2 to 3 minutes and see whether it stays comfortable.",
        ),
        ("final_threshold_scale", "lower") => (
            "The training target has been easing over sessions.",
            "Sessions may have been harder to settle into lately; time of day or fatigue could play a part.",
            "Try a shorter session, or a different time of day, for the next few sessions.",
        ),
        _ => (
            "No clear change across comparable sessions.",
            "The practice is steady; a change would need more sessions to show.",
            "Keep the same length and protocol for a few more sessions before changing anything.",
        ),
    };
    (
        Some(NeuroEvidence {
            observed: format!(
                "{}: {} across {} comparable {} sessions ({}).",
                f.feature.replace('_', " "),
                match f.direction.as_str() {
                    "higher" => "higher in later sessions",
                    "lower" => "lower in later sessions",
                    _ => "no clear change",
                },
                f.n,
                p.protocol_id,
                f.uncertainty
            ),
            interpretation: interpretation.into(),
            hypothesis: hypothesis.into(),
            recommendation: recommendation.into(),
            confidence: f.confidence.clone(),
            sessions: f.n,
        }),
        None,
    )
}

pub(crate) fn basis_in(data: &Path, day: &str) -> NeuroTakeBasis {
    let recent = recent_neuro_texts(data, day);
    let line = pick_line(day, &recent);
    let records = super::neuro_training::records_in(&data.join("sessions"));
    let (evidence, evidence_note) = evidence_of(&records);
    // Words for the mind; the Neuro-informed part only when the evidence allows. Suggestions are
    // offered separately, through the same suggestion block as Fitness (catalog `general` entries).
    let text = match &evidence {
        Some(e) => format!(
            "{} From your sessions ({} confidence): {}",
            line.words, e.confidence, e.recommendation
        ),
        None => line.words.to_string(),
    };
    let fingerprint = format!(
        "neuro-general:{}:{}",
        line.id,
        evidence
            .as_ref()
            .map(|e| format!("{}-{}", e.confidence, e.sessions))
            .unwrap_or_else(|| "none".into())
    );
    NeuroTakeBasis {
        line_id: line.id.into(),
        line_theme: line.theme.into(),
        evidence,
        evidence_note,
        text,
        fingerprint,
    }
}

/// The Neuro page's take when there are no facts for today (the frontend's fallback).
#[tauri::command]
#[specta::specta]
pub async fn neuro_take_basis(day: String) -> Result<NeuroTakeBasis, String> {
    if chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").is_err() {
        return Err("day must be YYYY-MM-DD".into());
    }
    blocking(JoinErr::Plain, move || {
        Ok(basis_in(&crate::app_paths::data_dir(), &day))
    })
    .await
}

#[cfg(test)]
mod tests;
