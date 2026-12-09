//! Neuro redesign N4: what the Sessions rail and the session detail show, read from a session file's saved
//! `data.neurofeedback` (the training summary). Read-only: computed when sessions are listed, never written.
//! Older files simply have fewer fields (no birds before N3, no per-tick protocol score or artifact events
//! before N4); every field is optional and a raw recording has no detail at all.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// Points in the score timeline (enough for a sparkline and the detail chart; a 30 min session is 15 s a point).
pub const TIMELINE_POINTS: usize = 120;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct SessionDetail {
    /// The followed protocol (N3 `feedback.protocol_name`), else the legacy protocol's name.
    pub protocol_name: Option<String>,
    /// `brain` for Feedback · Brain sessions (N3); none before N3.
    pub follow: Option<String>,
    pub birds: Option<u32>,
    pub calm_seconds: Option<f64>,
    /// Share of training time with a usable signal (decision 0057 `valid_pct`), 0–100.
    pub clean_pct: Option<f64>,
    pub trained_seconds: Option<f64>,
    /// Seconds feedback was held, by reason (`blink`, `jaw`, `movement`, `contact`, …).
    pub held_seconds: BTreeMap<String, f64>,
    /// Artifact events (onsets) by reason, N4 onwards; empty for older sessions.
    pub artifact_events: BTreeMap<String, u32>,
    /// Calm (relaxation) baseline from the calibration ticks, 0–100.
    pub relaxation_baseline: Option<f64>,
    /// Eyes-closed over eyes-open alpha from the session's own baseline.
    pub alpha_eyes_closed_ratio: Option<f64>,
    /// `protocol` when the timeline carries the followed protocol's score (N4), `calm` for older sessions.
    pub score_kind: String,
    /// Score per point, 0–100 (gated ticks left out; none where a point had no valid tick).
    pub score: Vec<Option<f64>>,
    /// Share of valid ticks in the target per point, 0–1 (the calm zones).
    pub in_target: Vec<Option<f64>>,
    /// Seconds from the first to the last timeline tick.
    pub timeline_secs: f64,
}

fn num(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.is_finite())
}

fn text(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn number_map(v: Option<&Value>) -> BTreeMap<String, f64> {
    v.and_then(Value::as_object)
        .map(|o| {
            o.iter()
                .filter_map(|(k, x)| x.as_f64().filter(|f| f.is_finite()).map(|f| (k.clone(), f)))
                .collect()
        })
        .unwrap_or_default()
}

/// The detail for one session's saved `data`, or none for a plain recording (no training summary).
pub fn session_detail(data: &Value) -> Option<SessionDetail> {
    let nf = data.get("neurofeedback").filter(|v| v.is_object())?;
    let fb = nf.get("feedback").filter(|v| v.is_object());
    let guided = nf.get("guided").filter(|v| v.is_object());
    let (score_kind, score, in_target, timeline_secs) = timeline(nf.get("timeline"));
    Some(SessionDetail {
        protocol_name: fb
            .and_then(|f| text(f.get("protocol_name")))
            .or_else(|| text(nf.get("protocol_name"))),
        follow: fb.and_then(|f| text(f.get("follow"))),
        birds: fb
            .and_then(|f| f.get("birds"))
            .and_then(Value::as_u64)
            .map(|b| b.min(u32::MAX as u64) as u32),
        calm_seconds: fb.and_then(|f| num(f.get("calm_seconds"))),
        clean_pct: guided.and_then(|g| num(g.get("valid_pct"))),
        trained_seconds: guided.and_then(|g| num(g.get("trained_seconds"))),
        held_seconds: number_map(guided.and_then(|g| g.get("held_seconds"))),
        artifact_events: number_map(nf.get("artifact_events"))
            .into_iter()
            .map(|(k, v)| (k, v.max(0.0).min(u32::MAX as f64) as u32))
            .collect(),
        relaxation_baseline: num(nf.get("relaxation_baseline")),
        alpha_eyes_closed_ratio: guided.and_then(|g| num(g.get("alpha_eyes_closed_ratio"))),
        score_kind,
        score,
        in_target,
        timeline_secs,
    })
}

/// Buckets the training timeline into at most `TIMELINE_POINTS` points. A tick's score is its protocol
/// `score` (0–1, N4) when present, else its `relaxation` (0–100, the calm score older sessions have).
fn timeline(v: Option<&Value>) -> (String, Vec<Option<f64>>, Vec<Option<f64>>, f64) {
    struct Tick {
        t: f64,
        score: Option<f64>,
        protocol: bool,
        reward: bool,
        gated: bool,
    }
    let ticks: Vec<Tick> = v
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|e| {
                    let t = num(e.get("timestamp"))?;
                    let protocol = num(e.get("score"));
                    Some(Tick {
                        t,
                        score: protocol
                            .map(|s| s * 100.0)
                            .or_else(|| num(e.get("relaxation"))),
                        protocol: protocol.is_some(),
                        reward: e.get("action").and_then(Value::as_str) == Some("reward"),
                        gated: e.get("gated").and_then(Value::as_bool).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let kind = if ticks.iter().any(|t| t.protocol) { "protocol" } else { "calm" }.to_string();
    if ticks.is_empty() {
        return (kind, Vec::new(), Vec::new(), 0.0);
    }
    let (t0, t1) = (ticks[0].t, ticks[ticks.len() - 1].t);
    let n = ticks.len().min(TIMELINE_POINTS);
    let span = (t1 - t0).max(1.0);
    let mut sums = vec![(0.0_f64, 0_u32, 0_u32, 0_u32); n];
    for tick in ticks.iter().filter(|t| !t.gated) {
        let i = (((tick.t - t0) / span) * n as f64).floor().clamp(0.0, (n - 1) as f64) as usize;
        let b = &mut sums[i];
        b.2 += 1;
        if tick.reward {
            b.3 += 1;
        }
        if let Some(s) = tick.score {
            b.0 += s.clamp(0.0, 100.0);
            b.1 += 1;
        }
    }
    let round1 = |x: f64| (x * 10.0).round() / 10.0;
    let score = sums
        .iter()
        .map(|b| (b.1 > 0).then(|| round1(b.0 / b.1 as f64)))
        .collect();
    let in_target = sums
        .iter()
        .map(|b| (b.2 > 0).then(|| (b.3 as f64 / b.2 as f64 * 100.0).round() / 100.0))
        .collect();
    (kind, score, in_target, ((t1 - t0) / 1000.0).max(0.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tick(t: f64, relaxation: f64, action: &str, gated: bool) -> Value {
        json!({ "timestamp": t, "focus": 50, "relaxation": relaxation, "action": action, "gated": gated })
    }

    #[test]
    fn a_plain_recording_has_no_detail() {
        assert_eq!(session_detail(&json!({ "neurofeedback": null, "recording_summary": {} })), None);
        assert_eq!(session_detail(&Value::Null), None);
        assert_eq!(session_detail(&json!([1, 2, 3])), None, "the oldest files store a bare array");
    }

    #[test]
    fn an_n3_brain_session_gives_birds_calm_clean_time_and_a_calm_timeline() {
        let timeline: Vec<Value> = (0..20)
            .map(|i| tick(1_000_000.0 + i as f64 * 500.0, 40.0 + i as f64, if i >= 10 { "reward" } else { "neutral" }, i == 3))
            .collect();
        let d = session_detail(&json!({ "neurofeedback": {
            "protocol_name": "Calm & Relax", "relaxation_baseline": 48.5, "timeline": timeline,
            "guided": { "valid_pct": 91.5, "trained_seconds": 600.0, "held_seconds": { "blink": 4.5, "jaw": 1.0 }, "alpha_eyes_closed_ratio": 1.9 },
            "feedback": { "follow": "brain", "protocol_id": "composite", "protocol_name": "Overall calm", "birds": 3, "calm_seconds": 135 }
        }}))
        .unwrap();
        assert_eq!(d.protocol_name.as_deref(), Some("Overall calm"));
        assert_eq!((d.follow.as_deref(), d.birds, d.calm_seconds, d.clean_pct), (Some("brain"), Some(3), Some(135.0), Some(91.5)));
        assert_eq!(d.held_seconds.get("blink"), Some(&4.5));
        assert!(d.artifact_events.is_empty(), "N3 files have no event counts");
        assert_eq!(d.score_kind, "calm");
        assert_eq!(d.score.len(), 20);
        assert_eq!(d.score[3], None, "a gated tick is left out");
        assert_eq!(d.score[19], Some(59.0));
        assert_eq!(d.in_target[0], Some(0.0));
        assert_eq!(d.in_target[19], Some(1.0));
        assert_eq!(d.timeline_secs, 9.5);
    }

    #[test]
    fn an_n4_timeline_uses_the_protocol_score_and_counts_artifact_events_in_at_most_120_points() {
        let timeline: Vec<Value> = (0..1200)
            .map(|i| json!({ "timestamp": i as f64 * 500.0, "focus": 1, "relaxation": 1, "score": 0.5, "action": "reward", "gated": false }))
            .collect();
        let d = session_detail(&json!({ "neurofeedback": { "timeline": timeline, "artifact_events": { "jaw": 2, "blink": 7, "movement": 1 } } })).unwrap();
        assert_eq!(d.score_kind, "protocol");
        assert_eq!(d.score.len(), TIMELINE_POINTS);
        assert!(d.score.iter().all(|s| *s == Some(50.0)));
        assert_eq!(d.artifact_events.get("blink"), Some(&7));
        assert_eq!((d.birds, d.follow.clone(), d.clean_pct), (None, None, None), "fields it doesn't have stay empty");
    }

    #[test]
    fn junk_values_are_ignored_not_fatal() {
        let d = session_detail(&json!({ "neurofeedback": { "timeline": "nope", "feedback": { "birds": -1, "calm_seconds": "x" }, "guided": { "held_seconds": { "blink": "a" } } } })).unwrap();
        assert_eq!((d.birds, d.calm_seconds), (None, None));
        assert!(d.held_seconds.is_empty() && d.score.is_empty());
    }
}
