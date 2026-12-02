//! Neuro take tests: real session files in a temp folder, written with the 0059 test helpers.

use super::*;
use crate::commands::neuro_training::tests::{progress, write_session};
use serde_json::json;
use std::path::PathBuf;

fn tmp(tag: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("nexus-neuro-take-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&p).unwrap();
    p
}

/// `n` sessions, one a day from Nov 1, each with the given final threshold scale and valid %.
fn sessions(d: &Path, n: u32, scale: impl Fn(u32) -> f64, valid: f64) {
    for i in 0..n {
        let s = scale(i);
        write_session(
            &d.join("sessions"),
            &format!("s{i}"),
            &format!("2026-11-{:02}T07:00:00+09:00", i + 1),
            "live",
            json!({ "progress_record": progress(valid, 540.0, &[s]) }),
        );
    }
}

const FORBIDDEN: &[&str] = &[
    "you are anxious",
    "your intelligence",
    "you feel",
    "diagnos",
    "disorder",
    "treat",
    "your brain is",
];

fn honest(b: &NeuroTakeBasis) {
    let t = b.text.to_lowercase();
    for f in FORBIDDEN {
        assert!(!t.contains(f), "{f} in {t}");
    }
    // Words for the mind first, then the suggestion, labelled.
    let line = LINES
        .iter()
        .find(|l| l.id == b.line_id)
        .expect("a known line");
    assert!(b.text.starts_with(line.words), "words first: {}", b.text);
    assert!(
        !b.text.contains('"') && !b.text.contains('“'),
        "Amara's own words, not a quotation"
    );
}

#[test]
fn zero_sessions_still_give_a_useful_general_suggestion_and_no_neuro_claim() {
    let d = tmp("zero");
    let b = basis_in(&d, "2026-12-02");
    assert!(b.evidence.is_none());
    assert!(b
        .evidence_note
        .as_deref()
        .unwrap()
        .contains("No Muse training sessions yet"));
    assert!(!b.text.contains("From your sessions"));
    honest(&b);
}

#[test]
fn one_session_keeps_the_general_suggestion_and_reads_no_trend() {
    let d = tmp("one");
    sessions(&d, 1, |_| 1.1, 92.0);
    let b = basis_in(&d, "2026-12-02");
    assert!(b.evidence.is_none(), "one session is not a trend");
    assert!(b
        .evidence_note
        .as_deref()
        .unwrap()
        .contains("at least 5 comparable sessions"));
    honest(&b);
}

#[test]
fn several_good_sessions_give_an_evidence_informed_part_with_its_confidence() {
    let d = tmp("several");
    sessions(&d, 8, |i| 1.0 + 0.05 * f64::from(i), 92.0);
    let b = basis_in(&d, "2026-12-02");
    let e = b
        .evidence
        .clone()
        .expect("8 eligible comparable sessions with a rising target");
    assert_ne!(e.confidence, "none");
    assert!(e.sessions >= 5);
    assert!(
        !e.observed.is_empty()
            && !e.interpretation.is_empty()
            && !e.hypothesis.is_empty()
            && !e.recommendation.is_empty()
    );
    assert!(b.text.contains("From your sessions") && b.text.contains(&e.confidence));
    honest(&b);
}

#[test]
fn unreliable_sessions_are_not_interpreted() {
    let d = tmp("unreliable");
    // Valid signal far under the 70% eligibility rule.
    sessions(&d, 8, |i| 1.0 + 0.05 * f64::from(i), 30.0);
    let b = basis_in(&d, "2026-12-02");
    assert!(b.evidence.is_none());
    assert!(b
        .evidence_note
        .as_deref()
        .unwrap()
        .contains("signal-quality"));
    honest(&b);
}

#[test]
fn a_mixed_or_flat_record_is_never_presented_as_a_clear_change() {
    let d = tmp("mixed");
    // Up and down around the same level: no clear direction.
    sessions(&d, 8, |i| if i % 2 == 0 { 1.10 } else { 0.90 }, 92.0);
    let b = basis_in(&d, "2026-12-02");
    if let Some(e) = &b.evidence {
        assert!(e.observed.contains("no clear change"), "{}", e.observed);
        assert!(
            e.recommendation.contains("Keep the same"),
            "{}",
            e.recommendation
        );
    }
    honest(&b);
}

#[test]
fn recent_neuro_takes_are_not_repeated() {
    let d = tmp("rotate");
    std::fs::create_dir_all(d.join("takes")).unwrap();
    let mut seen = Vec::new();
    let mut lines = Vec::new();
    for day in 1..=6 {
        let b = basis_in(&d, &format!("2026-12-{day:02}"));
        seen.push(b.line_id.clone());
        assert!(
            !lines.contains(&b.line_id),
            "{} repeated within the window",
            b.line_id
        );
        lines.push(b.line_id.clone());
        // The page logs what it showed; the next pick reads it.
        let line = json!({"id": format!("t{day}"), "page": "neuro", "day": format!("2026-12-{day:02}"), "generatedAt": 0, "kind": "take", "text": b.text});
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(d.join("takes/take_log.jsonl"))
            .unwrap();
        use std::io::Write;
        writeln!(f, "{line}").unwrap();
    }
    // Same day, same log: the same suggestion (stable within a day).
    assert_eq!(
        basis_in(&d, "2026-12-09").line_id,
        basis_in(&d, "2026-12-09").line_id
    );
    // Today's own logged take doesn't move today's pick.
    let today = basis_in(&d, "2026-12-06");
    assert_eq!(today.line_id, seen[5]);
    assert!(recent_neuro_texts(&d, "2026-12-07").len() <= RECENT_WINDOW);
}

#[test]
fn the_fingerprint_changes_with_the_practice_or_the_evidence() {
    let d = tmp("fp");
    let a = basis_in(&d, "2026-12-02");
    sessions(&d, 8, |i| 1.0 + 0.05 * f64::from(i), 92.0);
    let b = basis_in(&d, "2026-12-02");
    assert_ne!(a.fingerprint, b.fingerprint);
}
