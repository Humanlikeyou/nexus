//! 0053 store tests: real SQLite files in a temp folder; checks rows on disk, not just returns.

use super::*;

struct Tmp(PathBuf);
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn tmp(tag: &str) -> Tmp {
    let p = std::env::temp_dir().join(format!("nexus-amara-store-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&p).unwrap();
    Tmp(p)
}

/// Real records for the evidence the tests cite (the resolver checks they exist).
fn seed(data: &Path) {
    std::fs::write(
        data.join("goals.json"),
        r#"[{"id":"g-1","title":"Meditate","category":"life","target":10,"current":3,"unit":"x","deadline":null}]"#,
    )
    .unwrap();
    std::fs::create_dir_all(data.join("habits")).unwrap();
    std::fs::write(
        data.join("habits/days.json"),
        r#"{"days":[{"habitId":"g-1","day":"2026-11-20","done":true,"source":"manual","at":"2026-11-20T07:00:00+09:00"}]}"#,
    )
    .unwrap();
    std::fs::create_dir_all(data.join("checkins")).unwrap();
    std::fs::write(
        data.join("checkins/checkins.json"),
        r#"{"entries":[{"id":"c-1"}]}"#,
    )
    .unwrap();
    std::fs::create_dir_all(data.join("replays")).unwrap();
    std::fs::write(data.join("replays/eeg_20261106_073914.ndjson"), "{}\n").unwrap();
}

fn habit_done<'a>(subject: &'a str, at: &'a str) -> NewActivity<'a> {
    NewActivity {
        certainty: "confirmed",
        scope: Scope::Personal,
        kind: "habit.completed",
        subject_ref: subject,
        occurred_at: at,
        source: "user",
        source_ref: None,
        actor: "taisun",
        summary: Some("Meditation done"),
        data_json: Some(r#"{"streak":12}"#),
    }
}

fn rec<'a>(scope: Scope, kind: &'a str) -> NewRecommendation<'a> {
    NewRecommendation {
        observation: None,
        rationale: None,
        suggested_action: None,
        uncertainty: None,
        impact: None,
        effort: None,
        evaluation_json: None,
        period_start: None,
        period_end: None,
        fingerprint: None,
        id: None,
        scope,
        domain: "life",
        kind,
        title: "Move meditation to mornings",
        body: "You completed it 9/10 mornings vs 3/10 evenings.",
        expires_at: None,
        produced_by: "rules:habit_timing",
        model_tier: None,
        confidence: Some(0.7),
        confidence_basis: Some("n=20 days"),
        target_ref: Some("goals:g-1"),
        supersedes_id: None,
    }
}

fn obs<'a>(r: &'a str) -> NewEvidence<'a> {
    NewEvidence {
        record_ref: r,
        window_start: Some("2026-11-01T00:00:00Z"),
        window_end: Some("2026-11-20T00:00:00Z"),
        role: "observation",
        quality: "self_report",
        note: None,
    }
}

#[test]
fn init_creates_both_files_once_logs_it_and_is_idempotent() {
    let t = tmp("init");
    init_on_startup(&t.0);
    init_on_startup(&t.0);
    assert!(t.0.join("amara.db").is_file());
    assert!(t.0.join("business/amara_business.db").is_file());
    let log = std::fs::read_to_string(t.0.join("migrations/log.jsonl")).unwrap();
    assert_eq!(
        log.lines().count(),
        2,
        "one line per file, first creation only"
    );
    use std::os::unix::fs::PermissionsExt;
    for f in [
        "amara.db",
        "business/amara_business.db",
        "migrations/log.jsonl",
    ] {
        assert_eq!(
            std::fs::metadata(t.0.join(f)).unwrap().permissions().mode() & 0o777,
            0o600,
            "{f}"
        );
    }
}

#[test]
fn activity_is_idempotent_append_only_and_scope_checked() {
    let t = tmp("activity");
    let s = store_for(&t.0, Scope::Personal);
    let a = habit_done("habit_day:g-1:2026-11-20", "2026-11-20T07:00:00+09:00");
    let first = s.record_activity(&a).unwrap();
    let again = s.record_activity(&a).unwrap();
    let Recorded::Inserted(id) = first else {
        panic!()
    };
    assert_eq!(again, Recorded::Duplicate(id));
    let conn = s.open().unwrap();
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    assert!(conn.execute("UPDATE activity SET summary='x'", []).is_err());
    // Business never lands in the personal file, and a business subject is refused here.
    let mut b = habit_done("ledger:venture:v1", "2026-11-20T07:00:00Z");
    b.scope = Scope::Business;
    assert!(s.record_activity(&b).is_err());
    let mut b2 = habit_done("ledger:venture:v1", "2026-11-20T07:00:00Z");
    b2.kind = "business.action_done";
    assert!(s
        .record_activity(&b2)
        .unwrap_err()
        .contains("another boundary"));
    // The DB itself refuses a business row in the personal file.
    assert!(conn
        .execute(
            "INSERT INTO activity VALUES ('x','business','habit.completed','goals:g','t','t','user',NULL,'taisun',NULL,NULL,1)",
            [],
        )
        .is_err());
    // Unknown kinds, sources and refs are refused.
    let mut bad = habit_done("habit_day:g-1:2026-11-21", "2026-11-21T07:00:00Z");
    bad.kind = "anything.goes";
    assert!(s.record_activity(&bad).is_err());
    assert!(s
        .record_activity(&habit_done("shell:rm", "2026-11-21T07:00:00Z"))
        .is_err());
}

#[test]
fn a_recommendation_needs_observed_evidence_and_respects_scopes() {
    let t = tmp("reco");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    // No observation: refused.
    assert!(s
        .create_recommendation(&rec(Scope::Personal, "habit_nudge"), &[])
        .unwrap_err()
        .contains("observation"));
    // Personal + neural evidence: allowed (cross-domain).
    let id = s
        .create_recommendation(
            &rec(Scope::Personal, "habit_nudge"),
            &[obs("habit_day:g-1:2026-11-20"), {
                let mut e = obs("replay:eeg_20261106_073914#t=120..300");
                e.quality = "measured";
                e
            }],
        )
        .unwrap();
    let conn = s.open().unwrap();
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM recommendation_evidence WHERE recommendation_id=?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 2);
    // Business evidence never supports a personal recommendation (and nothing is written).
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM recommendation", [], |r| r.get(0))
        .unwrap();
    let e = s
        .create_recommendation(
            &rec(Scope::Personal, "habit_nudge"),
            &[obs("goals:g-1"), obs("treasury:income:i-1")],
        )
        .unwrap_err();
    assert!(e.contains("can't support"), "{e}");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM recommendation", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
    // Telemetry evidence must name its window.
    let mut no_window = obs("noop:daily:2026-11-20");
    no_window.window_start = None;
    assert!(s
        .create_recommendation(&rec(Scope::Personal, "x"), &[no_window])
        .unwrap_err()
        .contains("window"));
    // Confidence without a basis is refused.
    let mut r = rec(Scope::Personal, "x");
    r.confidence_basis = None;
    assert!(s.create_recommendation(&r, &[obs("goals:g-1")]).is_err());
}

#[test]
fn the_business_file_holds_business_only() {
    let t = tmp("biz");
    seed(&t.0);
    let b = store_for(&t.0, Scope::Business);
    let mut r = rec(Scope::Business, "business_opportunity");
    r.domain = "enterprise";
    r.target_ref = None;
    b.create_recommendation(&r, &[obs("treasury:income:i-1")])
        .unwrap();
    assert!(b
        .create_recommendation(&rec(Scope::Personal, "x"), &[obs("goals:g-1")])
        .is_err());
    assert!(b.create_recommendation(&r, &[obs("goals:g-1")]).is_err());
    assert!(t.0.join("business/amara_business.db").is_file());
}

#[test]
fn outcomes_follow_the_status_machine_and_are_append_only() {
    let t = tmp("outcome");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    let id = s
        .create_recommendation(&rec(Scope::Personal, "habit_nudge"), &[obs("goals:g-1")])
        .unwrap();
    s.add_outcome(&id, "shown", "system", None, None, None, None)
        .unwrap();
    assert!(s
        .add_outcome(&id, "completed", "taisun", None, None, None, None)
        .is_err());
    s.add_outcome(
        &id,
        "modified",
        "taisun",
        Some(r#"{"time":"07:30"}"#),
        None,
        None,
        None,
    )
    .unwrap();
    s.add_outcome(
        &id,
        "completed",
        "taisun",
        None,
        Some("execution:e-1"),
        None,
        None,
    )
    .unwrap();
    assert!(s
        .add_outcome(&id, "evaluated", "taisun", None, None, Some("great"), None)
        .is_err());
    s.add_outcome(
        &id,
        "evaluated",
        "taisun",
        None,
        None,
        Some("helped"),
        Some("12 of 14 mornings"),
    )
    .unwrap();
    let conn = s.open().unwrap();
    let status: String = conn
        .query_row(
            "SELECT status FROM recommendation WHERE recommendation_id=?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "evaluated");
    let outcomes: Vec<String> = conn
        .prepare(
            "SELECT outcome FROM recommendation_outcome WHERE recommendation_id=?1 ORDER BY at",
        )
        .unwrap()
        .query_map([&id], |r| r.get(0))
        .unwrap()
        .map(|x| x.unwrap())
        .collect();
    assert_eq!(outcomes, ["shown", "modified", "completed", "evaluated"]);
    assert!(conn
        .execute("UPDATE recommendation_outcome SET outcome='accepted'", [])
        .is_err());
}

#[test]
fn forgetting_a_record_removes_what_points_at_it_and_expires_unsupported_recommendations() {
    let t = tmp("forget");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    s.record_activity(&habit_done("goals:g-1", "2026-11-20T07:00:00Z"))
        .unwrap();
    let id = s
        .create_recommendation(&rec(Scope::Personal, "habit_nudge"), &[obs("goals:g-1")])
        .unwrap();
    let keep = s
        .create_recommendation(
            &rec(Scope::Personal, "habit_nudge"),
            &[obs("goals:g-1"), obs("checkin:c-1")],
        )
        .unwrap();
    assert_eq!(s.forget("goals:g-1").unwrap(), 3);
    let conn = s.open().unwrap();
    let st = |rid: &str| -> String {
        conn.query_row(
            "SELECT status FROM recommendation WHERE recommendation_id=?1",
            [rid],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(st(&id), "expired");
    assert_eq!(st(&keep), "proposed");
    let note: String = conn
        .query_row(
            "SELECT note FROM recommendation_outcome WHERE recommendation_id=?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(note, "evidence_deleted");
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn record_refs_parse_strictly() {
    let r = RecordRef::parse("replay:eeg_20261106_073914#t=120..300").unwrap();
    assert_eq!(
        (
            r.store.as_str(),
            r.id.as_str(),
            r.window.as_deref(),
            r.scope
        ),
        (
            "replay",
            "eeg_20261106_073914",
            Some("t=120..300"),
            Scope::Neural
        )
    );
    let r = RecordRef::parse("goals:g-1@2026-11-20").unwrap();
    assert_eq!(r.version.as_deref(), Some("2026-11-20"));
    for bad in [
        "goals",
        "goals:",
        "unknown:x",
        "goals:a b",
        "goals:x#",
        "goals:x@",
        "",
    ] {
        assert!(RecordRef::parse(bad).is_err(), "{bad}");
    }
    assert!(evidence_allowed(Scope::Personal, Scope::Neural));
    assert!(!evidence_allowed(Scope::Personal, Scope::Business));
    assert!(!evidence_allowed(Scope::Business, Scope::Personal));
    assert!(!evidence_allowed(Scope::Neural, Scope::Business));
}

#[test]
fn a_newer_schema_is_refused_and_left_untouched() {
    let t = tmp("schema");
    let s = store_for(&t.0, Scope::Personal);
    s.open()
        .unwrap()
        .execute(
            "UPDATE schema_meta SET value='9' WHERE key='schema_version'",
            [],
        )
        .unwrap();
    assert!(s.open().unwrap_err().contains("newer"));
}

// ── Step 4: domain owners record activity after their own successful write ────

fn activity_rows(data: &Path, scope: Scope) -> Vec<(String, String)> {
    let c = store_for(data, scope).open().unwrap();
    let mut st = c
        .prepare("SELECT kind, subject_ref FROM activity ORDER BY recorded_at")
        .unwrap();
    st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|x| x.unwrap())
        .collect()
}

#[test]
fn goal_saves_record_created_progressed_and_completed() {
    let t = tmp("goals");
    let path = t.0.join("goals.json");
    let mut g: crate::commands::goals::Goal = serde_json::from_value(serde_json::json!({
        "id": "g-1", "title": "Run 10 times", "category": "life", "target": 10.0, "current": 0.0,
        "unit": "runs", "deadline": null
    }))
    .unwrap();
    crate::commands::goals::save_goals_at(&path, vec![g.clone()]).unwrap();
    g.current = 4.0;
    crate::commands::goals::save_goals_at(&path, vec![g.clone()]).unwrap();
    g.current = 10.0;
    crate::commands::goals::save_goals_at(&path, vec![g.clone()]).unwrap();
    // No change: no row.
    crate::commands::goals::save_goals_at(&path, vec![g.clone()]).unwrap();
    let kinds: Vec<String> = activity_rows(&t.0, Scope::Personal)
        .into_iter()
        .map(|r| r.0)
        .collect();
    assert_eq!(kinds, ["goal.created", "goal.progressed", "goal.completed"]);
}

#[test]
fn a_check_in_records_activity_without_its_text() {
    let t = tmp("checkin");
    let draft: crate::commands::checkin::CheckInDraft = serde_json::from_value(
        serde_json::json!({"mood": 4, "energy": 3, "text": "private words"}),
    )
    .unwrap();
    let r = crate::commands::checkin::save_in(
        &crate::commands::checkin::dir_in(&t.0),
        &draft,
        crate::commands::shared::time::now_jst(),
    )
    .unwrap();
    assert_eq!(
        activity_rows(&t.0, Scope::Personal),
        [("checkin.logged".to_string(), format!("checkin:{}", r.id))]
    );
    let raw = std::fs::read(t.0.join("amara.db")).unwrap();
    assert!(!String::from_utf8_lossy(&raw).contains("private words"));
}

#[test]
fn a_muse_session_records_neural_activity() {
    let t = tmp("session");
    let s: crate::commands::sessions::RecordedSession = serde_json::from_value(serde_json::json!({
        "id": "abc123", "device_type": "muse", "start": "2026-11-20T07:00:00+09:00",
        "end": "2026-11-20T07:20:00+09:00", "duration_secs": 1200, "data_points": 10, "file_path": "",
        "summary": {"avg_focus": null, "avg_relaxation": null, "avg_hr": null, "max_hr": null, "avg_hrv": null}
    }))
    .unwrap();
    crate::commands::sessions::save_session_in(&t.0.join("sessions"), s, serde_json::json!({}))
        .unwrap();
    let c = store_for(&t.0, Scope::Neural).open().unwrap();
    let (kind, scope): (String, String) = c
        .query_row("SELECT kind, scope FROM activity", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    assert_eq!(
        (kind.as_str(), scope.as_str()),
        ("neuro.session_finished", "neural")
    );
}

#[test]
fn takes_become_recommendations_and_their_events_outcomes() {
    let t = tmp("takes");
    let dir = t.0.join("takes");
    let entry: crate::commands::take_log::TakeLogEntry = serde_json::from_value(serde_json::json!({
        "id": "fitness-1", "page": "fitness", "day": "2026-11-20", "generatedAt": 1, "kind": "daily",
        "text": "An easy day would help recovery.", "tier": "light"
    }))
    .unwrap();
    assert!(crate::commands::take_log::append_in(&dir, &entry).unwrap());
    for (id, kind, data) in [
        (
            "e1",
            "take_shown",
            serde_json::json!({"takeId": "fitness-1"}),
        ),
        (
            "e2",
            "take_rating",
            serde_json::json!({"takeId": "fitness-1", "helpful": true}),
        ),
    ] {
        let e: crate::commands::take_events::TakeEvent = serde_json::from_value(serde_json::json!({
            "id": id, "kind": kind, "at": 1_700_000_000_000i64, "page": "fitness", "day": "2026-11-20", "data": data
        }))
        .unwrap();
        crate::commands::take_events::append_in(&dir, &e, 1_700_000_000_000).unwrap();
    }
    let c = store_for(&t.0, Scope::Personal).open().unwrap();
    let status: String = c
        .query_row(
            "SELECT status FROM recommendation WHERE recommendation_id='take:fitness-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(status, "evaluated");
    let outs: Vec<(String, Option<String>)> = c
        .prepare("SELECT outcome, evaluation FROM recommendation_outcome ORDER BY at")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|x| x.unwrap())
        .collect();
    assert_eq!(
        outs,
        [
            ("shown".into(), None),
            ("evaluated".into(), Some("helped".into()))
        ]
    );
    // The take log itself is unchanged in role: it still holds the take.
    assert_eq!(crate::commands::take_log::list_in(&dir).len(), 1);
}

#[test]
fn a_business_take_goes_to_the_business_file_only() {
    let t = tmp("biztake");
    let entry: crate::commands::take_log::TakeLogEntry = serde_json::from_value(serde_json::json!({
        "id": "business-1", "page": "business", "day": "2026-11-20", "generatedAt": 1, "kind": "daily",
        "text": "Revenue is flat."
    }))
    .unwrap();
    crate::commands::take_log::append_in(&t.0.join("takes"), &entry).unwrap();
    let biz = store_for(&t.0, Scope::Business).open().unwrap();
    let n: i64 = biz
        .query_row("SELECT COUNT(*) FROM recommendation", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    let personal = store_for(&t.0, Scope::Personal).open().unwrap();
    let n: i64 = personal
        .query_row("SELECT COUNT(*) FROM recommendation", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn habit_money_and_date_owners_record_after_their_write() {
    // Source pins: each hook sits after the owner's successful write, with the right kind.
    for (file, write, kind) in [
        (
            include_str!("../habits.rs"),
            "adds::logged_write(\"habit\"",
            "\"habit.completed\"",
        ),
        (
            include_str!("../money_entries.rs"),
            "write_entry(data, &e)?;",
            "\"money.logged\"",
        ),
        (
            include_str!("../life_dates.rs"),
            "write_json_atomic(&file(dir), &store, MAX_BYTES)?;\n    if rec.done",
            "\"date.done\"",
        ),
    ] {
        let w = file.find(write).unwrap_or_else(|| panic!("{write}"));
        let k = file.find(kind).unwrap_or_else(|| panic!("{kind}"));
        assert!(k > w, "{kind} must be recorded after {write}");
    }
}

#[test]
fn a_failing_activity_store_never_fails_the_owner_write() {
    let t = tmp("nostore");
    // A file where amara.db should be a directory's child: the store can't open.
    std::fs::create_dir_all(t.0.join("amara.db")).unwrap();
    let draft: crate::commands::checkin::CheckInDraft =
        serde_json::from_value(serde_json::json!({"mood": 3, "energy": 3})).unwrap();
    let r = crate::commands::checkin::save_in(
        &crate::commands::checkin::dir_in(&t.0),
        &draft,
        crate::commands::shared::time::now_jst(),
    );
    assert!(r.is_ok());
    assert_eq!(
        crate::commands::checkin::list_in(&crate::commands::checkin::dir_in(&t.0), 10)
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn forgetting_a_take_removes_its_recommendation_and_outcomes() {
    let t = tmp("forgettake");
    let dir = t.0.join("takes");
    let entry: crate::commands::take_log::TakeLogEntry = serde_json::from_value(serde_json::json!({
        "id": "life-1", "page": "life", "day": "2026-11-20", "generatedAt": 1, "kind": "daily", "text": "x"
    }))
    .unwrap();
    crate::commands::take_log::append_in(&dir, &entry).unwrap();
    assert!(crate::commands::take_log::forget_in(&dir, "life-1", 5).unwrap());
    let c = store_for(&t.0, Scope::Personal).open().unwrap();
    let n: i64 = c
        .query_row("SELECT COUNT(*) FROM recommendation", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

// ── Foundations phase: linking, migration rollback, isolation, lifecycle ─────

use super::commands::{
    audit_in, create_from_input, outcome_in, respond_in, EvidenceInput, RecommendationInput,
};

fn input(scope: &str, evidence: Vec<EvidenceInput>) -> RecommendationInput {
    RecommendationInput {
        scope: scope.into(),
        domain: "life".into(),
        kind: "habit_nudge".into(),
        title: "Meditate in the morning".into(),
        body: "Mornings work better for you.".into(),
        observation: Some("Done on 9 of 10 mornings, 3 of 10 evenings.".into()),
        rationale: Some("A steadier streak supports the meditation goal.".into()),
        suggested_action: Some("Move the reminder to 07:30.".into()),
        confidence: Some(0.6),
        confidence_basis: Some("n=20 days".into()),
        uncertainty: Some("Two travel weeks are in the window.".into()),
        impact: Some("medium".into()),
        effort: Some("low".into()),
        expires_at: None,
        purpose: "habits.timing".into(),
        model_tier: Some("light".into()),
        target_ref: Some("goals:g-1".into()),
        supersedes_id: None,
        evidence,
    }
}

fn ev(r: &str) -> EvidenceInput {
    EvidenceInput {
        record_ref: r.into(),
        window_start: Some("2026-11-01T00:00:00Z".into()),
        window_end: Some("2026-11-20T00:00:00Z".into()),
        role: "observation".into(),
        quality: "self_report".into(),
        note: None,
    }
}

#[test]
fn a_model_cannot_cite_evidence_that_does_not_exist_or_cannot_be_checked() {
    let t = tmp("invent");
    seed(&t.0);
    for bad in [
        "goals:g-404",
        "checkin:c-made-up",
        "habit_day:g-1:2030-01-01",
        "noop:daily:2026-11-20",
    ] {
        let e = create_from_input(&t.0, &input("personal", vec![ev(bad)])).unwrap_err();
        assert!(
            e.contains("no such record") || e.contains("can't be checked"),
            "{bad}: {e}"
        );
    }
    assert!(store_for(&t.0, Scope::Personal)
        .list_recommendations(Scope::Personal, None, 10)
        .unwrap()
        .is_empty());
    // The caller can't set the snapshot hash: the resolver hashes the record as read.
    let id = create_from_input(&t.0, &input("personal", vec![ev("goals:g-1")])).unwrap();
    let d = store_for(&t.0, Scope::Personal)
        .get_recommendation(&id)
        .unwrap()
        .unwrap();
    assert_eq!(
        d.evidence[0].snapshot_sha256.as_ref().map(|s| s.len()),
        Some(64)
    );
    assert_eq!(d.recommendation.produced_by, "model:habits.timing");
}

#[test]
fn records_link_through_the_audit_trail() {
    let t = tmp("audit");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    s.record_activity(&habit_done("goals:g-1", "2026-11-20T07:00:00Z"))
        .unwrap();
    let id = create_from_input(
        &t.0,
        &input("personal", vec![ev("goals:g-1"), ev("checkin:c-1")]),
    )
    .unwrap();
    respond_in(&t.0, "personal", &id, "accepted", None).unwrap();
    // A ledger execution the acceptance produced.
    let ledger = crate::commands::execution::Ledger::at(t.0.join("execution.db"));
    let exec = ledger
        .insert(&crate::commands::execution::NewExecution {
            workflow_id: "w",
            idempotency_key: "k",
            origin: "user",
            action_id: "x",
            tool_id: "x",
            target_system: "x",
            target_ref: None,
            action_class: "reversible_local",
            risk: "low",
            data_scope: "personal",
            params_redacted: "{}",
            params_fingerprint: "f",
            expected_state: None,
            actor: "taisun",
            purpose: "test",
        })
        .unwrap();
    outcome_in(
        &t.0,
        "personal",
        &id,
        "completed",
        None,
        Some(&format!("execution:{}", exec.execution_id)),
        None,
    )
    .unwrap();
    let a = audit_in(&t.0, "goals:g-1").unwrap();
    assert_eq!(a.activity.len(), 1);
    assert_eq!(a.activity[0].provenance, "manual");
    assert_eq!(a.activity[0].certainty, "confirmed");
    assert_eq!(a.recommendations.len(), 1);
    assert_eq!(a.recommendations[0].evidence.len(), 2);
    assert_eq!(a.executions.len(), 1);
    // The checkin is linked too (as evidence only).
    assert_eq!(
        audit_in(&t.0, "checkin:c-1").unwrap().recommendations.len(),
        1
    );
}

#[test]
fn a_failed_migration_changes_nothing_and_a_backup_can_be_restored() {
    let t = tmp("migrate");
    let db = t.0.join("amara.db");
    // A v1 file: the v2 step is made to fail the first time, so the file stays at v1.
    FAIL_MIGRATION.with(|f| f.set(true));
    assert!(store_for(&t.0, Scope::Personal)
        .open()
        .unwrap_err()
        .contains("injected"));
    let raw = rusqlite::Connection::open(&db).unwrap();
    let version = |c: &rusqlite::Connection| -> String {
        c.query_row(
            "SELECT value FROM schema_meta WHERE key='schema_version'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(version(&raw), "1");
    raw.execute(
        "INSERT INTO activity (activity_id, scope, kind, subject_ref, occurred_at, recorded_at, source, actor, schema_version)
         VALUES ('a1','personal','checkin.logged','checkin:c-1','2026-11-20T00:00:00Z','t','user','taisun',1)",
        [],
    )
    .unwrap();
    // Failing again with data present: the transaction rolls back, v1 and the row are intact.
    assert!(store_for(&t.0, Scope::Personal).open().is_err());
    assert_eq!(version(&raw), "1");
    let cols: Vec<String> = raw
        .prepare("SELECT name FROM pragma_table_info('activity')")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|x| x.unwrap())
        .collect();
    assert!(!cols.contains(&"certainty".to_string()));
    // Now it succeeds: a backup is taken first, the row survives, the file is v2.
    FAIL_MIGRATION.with(|f| f.set(false));
    let rows = store_for(&t.0, Scope::Personal)
        .list_activity(Scope::Personal, None, None, 10)
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].certainty, "confirmed");
    // v1 → v2 → v3 → v4 in one open (0063 added v3, 0066 v4), with the one v1 backup below.
    assert_eq!(version(&raw), "4");
    drop(raw);
    let backup = std::fs::read_dir(&t.0)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.to_string_lossy().contains("amara.db.v1-"))
        .expect("a pre-migration backup");
    // Rollback: the v1 backup goes back in place, the v2 file is kept beside it.
    let kept = restore_backup(&db, &backup).unwrap();
    assert!(kept.exists());
    let back = rusqlite::Connection::open(&db).unwrap();
    assert_eq!(version(&back), "1");
    let n: i64 = back
        .query_row("SELECT COUNT(*) FROM activity", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
}

#[test]
fn business_and_personal_never_cross_through_the_commands() {
    let t = tmp("isolation");
    seed(&t.0);
    std::fs::create_dir_all(t.0.join("business")).unwrap();
    std::fs::write(
        t.0.join("business/ledger.json"),
        r#"{"ventures":[{"id":"v1"}],"funds":[]}"#,
    )
    .unwrap();
    // Personal evidence for a business recommendation, and the reverse: refused.
    let mut biz = input("business", vec![ev("goals:g-1")]);
    biz.domain = "enterprise".into();
    biz.target_ref = None;
    assert!(create_from_input(&t.0, &biz).is_err());
    let mut personal = input("personal", vec![ev("ledger:venture:v1")]);
    personal.target_ref = None;
    assert!(create_from_input(&t.0, &personal).is_err());
    // A proper business one lands in the business file only.
    let mut ok = input("business", vec![ev("ledger:venture:v1")]);
    ok.domain = "enterprise".into();
    ok.target_ref = None;
    let id = create_from_input(&t.0, &ok).unwrap();
    assert!(store_for(&t.0, Scope::Business)
        .get_recommendation(&id)
        .unwrap()
        .is_some());
    assert!(store_for(&t.0, Scope::Personal)
        .get_recommendation(&id)
        .unwrap()
        .is_none());
    assert!(respond_in(&t.0, "personal", &id, "accepted", None).is_err());
    assert!(create_from_input(
        &t.0,
        &RecommendationInput {
            scope: "ops".into(),
            ..input("personal", vec![])
        }
    )
    .is_err());
}

#[test]
fn the_recommendation_lifecycle_keeps_every_field_and_step() {
    let t = tmp("lifecycle");
    seed(&t.0);
    let id = create_from_input(
        &t.0,
        &input(
            "personal",
            vec![ev("habit_day:g-1:2026-11-20"), ev("goals:g-1")],
        ),
    )
    .unwrap();
    respond_in(&t.0, "personal", &id, "shown", None).unwrap();
    assert!(
        respond_in(&t.0, "personal", &id, "modified", None).is_err(),
        "modified needs what changed"
    );
    respond_in(
        &t.0,
        "personal",
        &id,
        "modified",
        Some(r#"{"reminder":"07:45"}"#),
    )
    .unwrap();
    outcome_in(
        &t.0,
        "personal",
        &id,
        "completed",
        None,
        None,
        Some("moved the reminder"),
    )
    .unwrap();
    outcome_in(
        &t.0,
        "personal",
        &id,
        "evaluated",
        Some("helped"),
        None,
        Some("12 of 14 mornings"),
    )
    .unwrap();
    let d = store_for(&t.0, Scope::Personal)
        .get_recommendation(&id)
        .unwrap()
        .unwrap();
    let r = &d.recommendation;
    assert_eq!(r.status, "evaluated");
    assert_eq!(
        r.observation.as_deref(),
        Some("Done on 9 of 10 mornings, 3 of 10 evenings.")
    );
    assert_eq!(
        r.rationale.as_deref(),
        Some("A steadier streak supports the meditation goal.")
    );
    assert_eq!(
        r.suggested_action.as_deref(),
        Some("Move the reminder to 07:30.")
    );
    assert_eq!(
        r.uncertainty.as_deref(),
        Some("Two travel weeks are in the window.")
    );
    assert_eq!(
        (r.impact.as_deref(), r.effort.as_deref()),
        (Some("medium"), Some("low"))
    );
    let steps: Vec<&str> = d.outcomes.iter().map(|o| o.outcome.as_str()).collect();
    assert_eq!(steps, ["shown", "modified", "completed", "evaluated"]);
    // The goal itself is never copied into the recommendation: only a reference and a hash.
    let raw = std::fs::read(t.0.join("amara.db")).unwrap();
    assert!(!String::from_utf8_lossy(&raw).contains("\"current\":3"));
    // Bad values are refused.
    let mut bad = input("personal", vec![ev("goals:g-1")]);
    bad.impact = Some("huge".into());
    assert!(create_from_input(&t.0, &bad).is_err());
}

#[test]
fn concurrent_duplicate_activity_inserts_store_one_row() {
    let t = tmp("dupes");
    let results: Vec<Recorded> = std::thread::scope(|s| {
        let hs: Vec<_> = (0..8)
            .map(|_| {
                let d = &t.0;
                s.spawn(move || {
                    store_for(d, Scope::Personal)
                        .record_activity(&habit_done(
                            "habit_day:g-1:2026-11-20",
                            "2026-11-20T07:00:00+09:00",
                        ))
                        .unwrap()
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    assert_eq!(
        results
            .iter()
            .filter(|r| matches!(r, Recorded::Inserted(_)))
            .count(),
        1
    );
    let rows = store_for(&t.0, Scope::Personal)
        .list_activity(Scope::Personal, None, None, 10)
        .unwrap();
    assert_eq!(rows.len(), 1);
}

#[test]
fn forgetting_also_removes_the_record_from_backups_which_are_private() {
    let t = tmp("forgetbak");
    let db = t.0.join("amara.db");
    FAIL_MIGRATION.with(|f| f.set(true));
    let _ = store_for(&t.0, Scope::Personal).open();
    rusqlite::Connection::open(&db)
        .unwrap()
        .execute(
            "INSERT INTO activity (activity_id, scope, kind, subject_ref, occurred_at, recorded_at, source, actor, schema_version)
             VALUES ('a1','personal','goal.created','goals:g-9','2026-11-20T00:00:00Z','t','user','taisun',1)",
            [],
        )
        .unwrap();
    FAIL_MIGRATION.with(|f| f.set(false));
    let s = store_for(&t.0, Scope::Personal);
    s.open().unwrap();
    let copies = s.backup_copies();
    assert_eq!(copies.len(), 1);
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        std::fs::metadata(&copies[0]).unwrap().permissions().mode() & 0o777,
        0o600
    );
    s.forget("goals:g-9").unwrap();
    let n: i64 = rusqlite::Connection::open(&copies[0])
        .unwrap()
        .query_row("SELECT COUNT(*) FROM activity", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0, "the backup must not keep a forgotten record");
    // Retention: nothing young is pruned.
    assert_eq!(s.prune_backups(30), 0);
    assert_eq!(s.prune_backups(0), 1);
    assert!(s.backup_copies().is_empty());
}

/// 0063: a v2 file with rows moves to v3 with its own backup; business rows carry their business id
/// (derived from the `biz:` subject), every other row has none, and the personal file can never hold one.
#[test]
fn v3_adds_business_ids_from_biz_refs_only_with_a_backup_of_the_v2_file() {
    let t = tmp("v3");
    std::fs::create_dir_all(t.0.join("business")).unwrap();
    let db = t.0.join("business/amara_business.db");
    {
        // Build a v2 file by hand: run v1 → v2 only, then add a row.
        let s = store_for(&t.0, Scope::Business);
        s.open().unwrap();
        let c = rusqlite::Connection::open(&db).unwrap();
        c.execute_batch(
            "DROP INDEX idx_activity_business; DROP INDEX idx_recommendation_business;
             DROP INDEX idx_recommendation_fingerprint;
             ALTER TABLE recommendation DROP COLUMN evaluation_json; ALTER TABLE recommendation DROP COLUMN period_start;
             ALTER TABLE recommendation DROP COLUMN period_end; ALTER TABLE recommendation DROP COLUMN fingerprint;
             ALTER TABLE activity DROP COLUMN business_id; ALTER TABLE recommendation DROP COLUMN business_id;
             UPDATE schema_meta SET value = '2' WHERE key = 'schema_version';
             INSERT INTO activity (activity_id, scope, kind, subject_ref, occurred_at, recorded_at, source, actor, schema_version)
             VALUES ('old','business','business.action_done','ledger:venture:v1','2026-11-20T00:00:00Z','t','user','taisun',2);",
        )
        .unwrap();
    }
    let s = store_for(&t.0, Scope::Business);
    s.record_activity(&NewActivity {
        scope: Scope::Business,
        certainty: "confirmed",
        kind: "business.context_changed",
        subject_ref: "biz:taiyo-skin/context/i1",
        occurred_at: "2026-11-26T00:00:00Z",
        source: "user",
        source_ref: None,
        actor: "taisun",
        summary: None,
        data_json: None,
    })
    .unwrap();
    let mine = s.list_business_activity("taiyo-skin", 10).unwrap();
    assert_eq!(
        mine.len(),
        1,
        "the pre-v3 row has no business and stays out"
    );
    assert!(s.list_business_activity("other", 10).unwrap().is_empty());
    let c = rusqlite::Connection::open(&db).unwrap();
    let v: String = c
        .query_row(
            "SELECT value FROM schema_meta WHERE key='schema_version'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(v, "4", "v2 → v3 → v4 in one open");
    let old: Option<String> = c
        .query_row(
            "SELECT business_id FROM activity WHERE activity_id='old'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(old, None);
    assert!(std::fs::read_dir(t.0.join("business")).unwrap().any(|e| e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .contains("amara_business.db.v2-")));
    // A `biz:` ref without a business is refused.
    assert!(RecordRef::parse("biz:").is_err());
    let r = RecordRef::parse("biz:taiyo-skin/context/i1").unwrap();
    assert_eq!(
        (r.scope, business_of(&r)),
        (Scope::Business, Some("taiyo-skin"))
    );
}

// ───────────────────────────── 0066: schema v4 ─────────────────────────────

fn cross<'a>(fp: &'a str, eval: &'a str) -> NewRecommendation<'a> {
    let mut r = rec(Scope::Personal, "training_volume_rising");
    r.produced_by = "rules:cross_domain";
    r.confidence = Some(0.5);
    r.confidence_basis = Some("3 weeks");
    r.observation = Some("You logged 40 sets.");
    r.rationale = Some("Rising faster than usual.");
    r.uncertainty = Some("Only logged sessions count.");
    r.suggested_action = Some("Keep next week at or below 22 sets.");
    r.evaluation_json = Some(eval);
    r.period_start = Some("2026-11-01T00:00:00+09:00");
    r.period_end = Some("2026-11-26T23:59:59+09:00");
    r.fingerprint = Some(fp);
    r
}

const EVAL: &str = r#"{"metric":"workout.done_sets_7d","params":{},"baseline":40,"target":22,"direction":"at_most","unit":"sets","measure_after":"2026-12-03","window_days":7,"how":"x"}"#;

#[test]
fn v3_files_migrate_to_v4_with_a_backup_and_a_failed_v4_changes_nothing() {
    let t = tmp("v4");
    let db = t.0.join("amara.db");
    {
        let s = store_for(&t.0, Scope::Personal);
        s.open().unwrap();
        let c = rusqlite::Connection::open(&db).unwrap();
        c.execute_batch(
            "DROP INDEX idx_recommendation_fingerprint;
             ALTER TABLE recommendation DROP COLUMN evaluation_json; ALTER TABLE recommendation DROP COLUMN period_start;
             ALTER TABLE recommendation DROP COLUMN period_end; ALTER TABLE recommendation DROP COLUMN fingerprint;
             UPDATE schema_meta SET value = '3' WHERE key = 'schema_version';
             INSERT INTO activity (activity_id, scope, kind, subject_ref, occurred_at, recorded_at, source, actor, schema_version)
             VALUES ('old','personal','habit.completed','goals:g-1','2026-11-20T00:00:00Z','t','user','taisun',3);",
        )
        .unwrap();
    }
    let version = || -> String {
        rusqlite::Connection::open(&db)
            .unwrap()
            .query_row(
                "SELECT value FROM schema_meta WHERE key='schema_version'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    };
    FAIL_MIGRATION.with(|f| f.set(true));
    assert!(store_for(&t.0, Scope::Personal).open().is_err());
    FAIL_MIGRATION.with(|f| f.set(false));
    assert_eq!(version(), "3", "a failed v4 leaves the file at v3");
    store_for(&t.0, Scope::Personal).open().unwrap();
    assert_eq!(version(), "4");
    let backups: Vec<String> = std::fs::read_dir(&t.0)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with("amara.db.v3-"))
        .collect();
    assert!(!backups.is_empty(), "the v3 file was copied first");
    let n: i64 = rusqlite::Connection::open(&db)
        .unwrap()
        .query_row(
            "SELECT COUNT(*) FROM activity WHERE activity_id='old'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1, "existing rows are kept");
}

#[test]
fn a_cross_domain_recommendation_needs_all_six_parts_and_a_valid_evaluation() {
    let t = tmp("six");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    let ev = [obs("goals:g-1")];
    assert!(s.create_recommendation(&cross("fp:a", EVAL), &ev).is_ok());
    for strip in 0..6 {
        let mut r = cross("fp:b", EVAL);
        match strip {
            0 => r.rationale = None,
            1 => r.uncertainty = None,
            2 => r.suggested_action = None,
            3 => r.evaluation_json = None,
            4 => r.period_end = None,
            _ => {
                r.confidence = None;
                r.confidence_basis = None;
            }
        }
        assert!(
            s.create_recommendation(&r, &ev).is_err(),
            "part {strip} missing must be refused"
        );
    }
    for bad in [
        r#"{"metric":"x","unit":"u","direction":"up","target":1,"baseline":null,"measure_after":"2026-12-03"}"#,
        r#"{"metric":"x","unit":"u","direction":"at_least","target":"1","baseline":null,"measure_after":"2026-12-03"}"#,
        r#"{"metric":"x","unit":"u","direction":"at_least","target":1,"measure_after":"2026-12-03"}"#,
        r#"{"metric":"x","unit":"u","direction":"at_least","target":1,"baseline":0,"measure_after":"soon"}"#,
    ] {
        assert!(
            s.create_recommendation(&cross("fp:c", bad), &ev).is_err(),
            "{bad}"
        );
    }
}

#[test]
fn duplicates_are_suppressed_while_open_within_the_cooldown_and_after_a_dismissal() {
    let t = tmp("dup");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    let ev = [obs("goals:g-1")];
    let p = Suppress {
        cooldown_days: 7,
        dismissed_days: 30,
    };
    let Created::New(first) = s
        .create_unless_duplicate(&cross("fp:x", EVAL), &ev, &p)
        .unwrap()
    else {
        panic!("first is created")
    };
    assert_eq!(
        s.create_unless_duplicate(&cross("fp:x", EVAL), &ev, &p)
            .unwrap(),
        Created::Suppressed {
            reason: "open",
            by: first.clone()
        }
    );
    // Dismissed: still suppressed for 30 days.
    s.add_outcome(&first, "dismissed", "taisun", None, None, None, None)
        .unwrap();
    assert!(matches!(
        s.create_unless_duplicate(&cross("fp:x", EVAL), &ev, &p)
            .unwrap(),
        Created::Suppressed {
            reason: "dismissed",
            ..
        }
    ));
    // Another fingerprint is not affected.
    assert!(matches!(
        s.create_unless_duplicate(&cross("fp:y", EVAL), &ev, &p)
            .unwrap(),
        Created::New(_)
    ));
    // Completed (closed) but inside the cooldown.
    let Created::New(z) = s
        .create_unless_duplicate(&cross("fp:z", EVAL), &ev, &p)
        .unwrap()
    else {
        panic!()
    };
    s.add_outcome(&z, "accepted", "taisun", None, None, None, None)
        .unwrap();
    s.add_outcome(&z, "completed", "taisun", None, None, None, None)
        .unwrap();
    assert!(matches!(
        s.create_unless_duplicate(&cross("fp:z", EVAL), &ev, &p)
            .unwrap(),
        Created::Suppressed {
            reason: "cooldown",
            ..
        }
    ));
    let zero = Suppress {
        cooldown_days: 0,
        dismissed_days: 30,
    };
    std::thread::sleep(std::time::Duration::from_millis(5));
    assert!(matches!(
        s.create_unless_duplicate(&cross("fp:z", EVAL), &ev, &zero)
            .unwrap(),
        Created::New(_)
    ));
    // Without a fingerprint there is nothing to compare: refused.
    let mut r = cross("fp:q", EVAL);
    r.fingerprint = None;
    r.produced_by = "rules:other";
    assert!(s.create_unless_duplicate(&r, &ev, &p).is_err());
}

#[test]
fn parallel_producers_create_one_recommendation_per_fingerprint() {
    let t = tmp("dup-par");
    seed(&t.0);
    let d = t.0.clone();
    let handles: Vec<_> = (0..6)
        .map(|_| {
            let d = d.clone();
            std::thread::spawn(move || {
                store_for(&d, Scope::Personal)
                    .create_unless_duplicate(
                        &cross("fp:par", EVAL),
                        &[obs("goals:g-1")],
                        &Suppress {
                            cooldown_days: 7,
                            dismissed_days: 30,
                        },
                    )
                    .unwrap()
            })
        })
        .collect();
    let made = handles
        .into_iter()
        .map(|h| h.join().unwrap())
        .filter(|c| matches!(c, Created::New(_)))
        .count();
    assert_eq!(made, 1);
}

#[test]
fn a_measurement_records_met_or_not_without_moving_the_status() {
    let t = tmp("measured");
    seed(&t.0);
    let s = store_for(&t.0, Scope::Personal);
    let id = s
        .create_recommendation(&cross("fp:m", EVAL), &[obs("goals:g-1")])
        .unwrap();
    s.add_outcome(&id, "accepted", "taisun", None, None, None, None)
        .unwrap();
    assert!(
        s.add_outcome(&id, "measured", "system", None, None, Some("helped"), None)
            .is_err(),
        "measured is met, not_met or unknown"
    );
    s.add_outcome(
        &id,
        "measured",
        "system",
        None,
        None,
        Some("met"),
        Some("12 sets"),
    )
    .unwrap();
    let d = s.get_recommendation(&id).unwrap().unwrap();
    assert_eq!(d.recommendation.status, "accepted");
    assert_eq!(d.recommendation.evaluation_json.as_deref(), Some(EVAL));
    assert_eq!(d.recommendation.fingerprint.as_deref(), Some("fp:m"));
    assert!(d
        .outcomes
        .iter()
        .any(|o| o.outcome == "measured" && o.evaluation.as_deref() == Some("met")));
    // Taisun's own judgement still follows the status machine.
    s.add_outcome(&id, "completed", "taisun", None, None, None, None)
        .unwrap();
    s.add_outcome(&id, "evaluated", "taisun", None, None, Some("helped"), None)
        .unwrap();
}
