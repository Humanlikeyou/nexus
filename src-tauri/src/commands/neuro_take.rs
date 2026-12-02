//! Neuro page take with or without Muse sessions (Taisun's prompt, 2026-12-02).
//!
//! The numeric take (`amaraTake/facts.ts` `neuroFacts`) still runs on days with a session today. On
//! every other day it used to return nothing (the old gate: `if (!todays.length) return null`, no
//! session TODAY means no take, however many sessions exist). This module gives that page two things:
//!
//! 1. **A general mental-development suggestion, always.** Reading, journaling, attention practice,
//!    reflection and recovery. It is rotated against the Neuro take log so the last few aren't
//!    repeated, and it is labelled as general practice, not as something measured.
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

#[derive(Clone, Copy)]
struct Practice {
    id: &'static str,
    category: &'static str,
    text: &'static str,
}

/// General practices. Short, concrete, and not all productivity tasks.
const PRACTICES: &[Practice] = &[
    Practice { id: "read-challenging", category: "reading", text: "Read something challenging for 15 to 20 minutes, a page you have to slow down for." },
    Practice { id: "read-concept", category: "reading", text: "Pick one idea from philosophy or neuroscience and read about it until you could explain it to a friend." },
    Practice { id: "read-other-view", category: "reading", text: "Read a short piece by someone who sees the world differently from you, and note one point that holds up." },
    Practice { id: "journal-two-pages", category: "journaling", text: "Write two pages without editing. Let the pen move faster than the inner critic." },
    Practice { id: "journal-open-thought", category: "journaling", text: "Write about a thought that keeps coming back unresolved. You don't need an answer, just a clearer question." },
    Practice { id: "journal-assumption", category: "journaling", text: "Name one belief you rely on every day and write what would have to be true for it to be wrong." },
    Practice { id: "journal-attention", category: "journaling", text: "Jot down what pulled your attention today and what you gave it to on purpose." },
    Practice { id: "attend-breath", category: "attention", text: "Rest your attention on the breath for 5 to 10 minutes. Each time it wanders, notice where it went and come back." },
    Practice { id: "attend-observe", category: "attention", text: "Sit for a few minutes and watch thoughts arrive and pass without following any of them." },
    Practice { id: "think-hard-problem", category: "thinking", text: "Spend 20 minutes on one hard problem with no phone nearby. Staying with it is the exercise." },
    Practice { id: "learn-unfamiliar", category: "thinking", text: "Learn the basics of something unfamiliar today: a word, a chord, a rule of a game you don't play." },
    Practice { id: "rest-no-input", category: "recovery", text: "Take 10 minutes with no screen, music or podcast. Just sit, walk, or look out of a window." },
    Practice { id: "reflect-week", category: "recovery", text: "Look back over the past few days: what has filled your attention, and is that what you'd choose?" },
    Practice { id: "deliberate-break", category: "recovery", text: "When you next feel scattered, take a deliberate five-minute break before pushing on." },
];

/// How many recent Neuro takes a practice must not appear in.
const RECENT_WINDOW: usize = 6;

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
    /// The practice shown (its id, for rotation and tests).
    pub practice_id: String,
    pub practice_category: String,
    /// The general suggestion, labelled as general practice.
    pub general: String,
    /// Present only when the evidence supports it.
    pub evidence: Option<NeuroEvidence>,
    /// Why there is no Neuro-informed part, when there isn't one.
    pub evidence_note: Option<String>,
    /// The full take text the page shows.
    pub text: String,
    /// Changes when the practice or the evidence changes (the take cache key).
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

/// A practice not shown in the recent Neuro takes, stable for the day, preferring a category the
/// last take didn't use.
fn pick_practice(day: &str, recent: &[String]) -> Practice {
    let used = |p: &Practice| recent.iter().any(|t| t.contains(p.text));
    let last_cat = PRACTICES
        .iter()
        .find(|p| recent.first().is_some_and(|t| t.contains(p.text)))
        .map(|p| p.category);
    let mut pool: Vec<Practice> = PRACTICES
        .iter()
        .copied()
        .filter(|p| !used(p) && Some(p.category) != last_cat)
        .collect();
    if pool.is_empty() {
        pool = PRACTICES.iter().copied().filter(|p| !used(p)).collect();
    }
    if pool.is_empty() {
        pool = PRACTICES.to_vec();
    }
    let seed = day
        .bytes()
        .fold(5381u64, |h, b| h.wrapping_mul(33) ^ u64::from(b));
    pool[(seed % pool.len() as u64) as usize]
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
    let practice = pick_practice(day, &recent_neuro_texts(data, day));
    let records = super::neuro_training::records_in(&data.join("sessions"));
    let (evidence, evidence_note) = evidence_of(&records);
    let general = format!("General practice: {}", practice.text);
    let text = match &evidence {
        Some(e) => format!(
            "{} From your sessions ({} confidence): {}",
            general, e.confidence, e.recommendation
        ),
        None => general.clone(),
    };
    let fingerprint = format!(
        "neuro-general:{}:{}",
        practice.id,
        evidence
            .as_ref()
            .map(|e| format!("{}-{}", e.confidence, e.sessions))
            .unwrap_or_else(|| "none".into())
    );
    NeuroTakeBasis {
        practice_id: practice.id.into(),
        practice_category: practice.category.into(),
        general,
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
