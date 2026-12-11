//! Amara's life tools for Hermes (Taisun 2026-12-11: "I want her to be able to orchestrate my life on her own. If I
//! have objections to a change I'll let her know. But she should know about all of it: goals, the takes, habits,
//! todo, weekly plan etc. And if she wants she can proactively plan something for my week").
//!
//! `Amara OS.app/Contents/MacOS/nexus mcp-life` speaks MCP over stdio (newline-delimited JSON-RPC 2.0), so Hermes
//! can register it like `noop-local-access`. It reads and writes Amara OS's own stores through the same functions
//! the app uses (so the app's rules hold: five plan actions, validated life fields, habit days); it never writes health
//! data. `life_today` includes every page's take, health pages too (Taisun asked for all the takes; Hermes already
//! reads his health through its local noop tool, and nothing here leaves the Mac).
//! Every write is journalled to `amara_changes.jsonl` and Activity with what changed, so the app can show it and undo
//! it. To-dos stay with Hermes's own `items` tool (open_items.json, shared with the app's Lists).

use serde_json::{json, Value};
use std::io::{BufRead, Write};

const JOURNAL: &str = "amara_changes.jsonl";

fn tools() -> Value {
    json!([
        { "name": "life_today", "description": "Everything in Amara OS about Taisun's life right now: goals (progress, status, next action, deadline, area, habits with their rhythm), this week's plan, upcoming dates and deadlines, and Amara's latest take on each page. Read this before planning or changing anything.",
          "inputSchema": { "type": "object", "properties": {} } },
        { "name": "week_plan_set", "description": "Write this week's plan in Amara OS (replaces it). Up to 5 actions, each optionally tied to a goal id from life_today. You may do this on your own; tell Taisun what you planned.",
          "inputSchema": { "type": "object", "required": ["actions"], "properties": {
            "priority": { "type": "string", "description": "The one thing that matters most this week" },
            "priority_goal_id": { "type": "string" },
            "actions": { "type": "array", "maxItems": 5, "items": { "type": "object", "required": ["text"], "properties": { "text": { "type": "string" }, "goal_id": { "type": "string" }, "done": { "type": "boolean" } } } },
            "note": { "type": "string" },
            "week_start": { "type": "string", "description": "Monday YYYY-MM-DD; defaults to this week" } } } },
        { "name": "goal_update", "description": "Change a goal's life fields in Amara OS: next_action, status (active|paused|blocked|completed|archived), status_reason, motivation, desired_result. Only the fields you pass change. Tell Taisun what you changed.",
          "inputSchema": { "type": "object", "required": ["goal_id"], "properties": {
            "goal_id": { "type": "string" }, "next_action": { "type": "string" }, "status": { "type": "string" },
            "status_reason": { "type": "string" }, "motivation": { "type": "string" }, "desired_result": { "type": "string" } } } },
        { "name": "habit_mark", "description": "Mark a habit done or not done for a day (YYYY-MM-DD, Tokyo).",
          "inputSchema": { "type": "object", "required": ["habit_id", "day", "done"], "properties": { "habit_id": { "type": "string" }, "day": { "type": "string" }, "done": { "type": "boolean" } } } },
        { "name": "date_add", "description": "Add a date or deadline to Taisun's Life dates (lane: personal, japan-residence, money, health, work).",
          "inputSchema": { "type": "object", "required": ["title", "date"], "properties": { "title": { "type": "string" }, "date": { "type": "string" }, "lane": { "type": "string" }, "note": { "type": "string" } } } }
    ])
}

fn takes() -> Value {
    let dir = crate::app_paths::data_dir().join("kv");
    let mut out = serde_json::Map::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if let Some(page) = name.strip_prefix("amara_take_").and_then(|n| n.strip_suffix(".json")) {
                if let Some(v) = std::fs::read_to_string(e.path()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                    let v = match v { Value::String(s) => serde_json::from_str(&s).unwrap_or(Value::String(s)), o => o };
                    out.insert(page.to_string(), v);
                }
            }
        }
    }
    Value::Object(out)
}

fn journal(tool: &str, target: Option<&str>, summary: &str, before: Value, after: Value) {
    let now = chrono::Utc::now();
    let line = json!({ "at": now.to_rfc3339(), "by": "amara", "tool": tool, "target": target, "summary": summary, "before": before, "after": after });
    let path = crate::app_paths::data_dir().join(JOURNAL);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{line}");
    }
    let ms = now.timestamp_millis().max(0) as u64;
    let _ = super::continuity::store_activity_entry(super::continuity::ActivityEntry {
        id: format!("amara-change-{ms}"),
        entry_type: "amara_change".into(),
        name: "Amara changed your plan".into(),
        status: "complete".into(),
        started_at: ms,
        completed_at: ms,
        duration_ms: 0,
        detail: Some(summary.to_string()),
        outcome: Some("success".into()),
    });
}

fn s(a: &Value, k: &str) -> Option<String> {
    a.get(k).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).map(str::to_string)
}

/// One tool call. Ok(text) or Err(message); both go back to Amara as text.
pub(crate) fn call(name: &str, a: &Value) -> Result<String, String> {
    let rt = |f: std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value, String>> + Send>>| tauri::async_runtime::block_on(f);
    match name {
        "life_today" => {
            let goals = super::goals::read_goals()?;
            let plan = rt(Box::pin(async { super::life_plan::life_week_plan_get(None).await.map(|p| json!(p)) })).unwrap_or(Value::Null);
            let dates = rt(Box::pin(async { super::life_dates::life_date_list().await.map(|d| json!(d)) })).unwrap_or(Value::Null);
            let today = chrono::Utc::now().with_timezone(&chrono::FixedOffset::east_opt(9 * 3600).unwrap()).format("%A %Y-%m-%d %H:%M").to_string();
            Ok(json!({ "now_tokyo": today, "goals": goals, "week_plan": plan, "dates": dates, "takes": takes() }).to_string())
        }
        "week_plan_set" => {
            let before = rt(Box::pin(async { super::life_plan::life_week_plan_get(None).await.map(|p| json!(p)) })).unwrap_or(Value::Null);
            let week_start = s(a, "week_start").or_else(|| before.get("weekStart").and_then(Value::as_str).map(str::to_string)).ok_or("No week to plan.")?;
            let actions: Vec<Value> = a.get("actions").and_then(Value::as_array).cloned().unwrap_or_default().into_iter()
                .map(|x| json!({ "text": s(&x, "text").unwrap_or_default(), "goalId": s(&x, "goal_id"), "done": x.get("done").and_then(Value::as_bool).unwrap_or(false) }))
                .collect();
            let plan: super::life_plan::WeekPlan = serde_json::from_value(json!({
                "weekStart": week_start, "priority": s(a, "priority"), "priorityGoalId": s(a, "priority_goal_id"),
                "actions": actions, "note": s(a, "note"), "updatedAt": null }))
                .map_err(|e| format!("That plan doesn't fit: {e}"))?;
            let saved = rt(Box::pin(async move { super::life_plan::life_week_plan_set(plan).await.map(|p| json!(p)) }))?;
            let n = saved.get("actions").and_then(Value::as_array).map_or(0, Vec::len);
            let summary = format!("Planned the week of {week_start}: {}{n} action{}", s(a, "priority").map(|p| format!("\"{p}\", ")).unwrap_or_default(), if n == 1 { "" } else { "s" });
            journal(name, None, &summary, before, saved);
            Ok(summary)
        }
        "goal_update" => {
            let id = s(a, "goal_id").ok_or("goal_id is required.")?;
            let goal = super::goals::read_goals()?.into_iter().find(|g| g.id == id).ok_or("No goal with that id.")?;
            let before = json!(goal.life);
            let mut life = before.clone();
            let mut changed = Vec::new();
            for (k, field) in [("next_action", "nextAction"), ("status", "status"), ("status_reason", "statusReason"), ("motivation", "motivation"), ("desired_result", "desiredResult")] {
                if let Some(v) = s(a, k) {
                    life[field] = json!(v);
                    changed.push(format!("{} → {v}", k.replace('_', " ")));
                }
            }
            if changed.is_empty() {
                return Err("Nothing to change.".into());
            }
            let fields: super::goals::LifeFields = serde_json::from_value(life).map_err(|e| format!("Those fields don't fit: {e}"))?;
            let saved = super::life::life_update(id.clone(), fields)?;
            let summary = format!("Updated \"{}\": {}", saved.title, changed.join("; "));
            journal(name, Some(&id), &summary, before, json!(saved.life));
            Ok(summary)
        }
        "habit_mark" => {
            let (id, day, done) = (s(a, "habit_id").ok_or("habit_id is required.")?, s(a, "day").ok_or("day is required.")?, a.get("done").and_then(Value::as_bool).ok_or("done is required.")?);
            let (id2, day2) = (id.clone(), day.clone());
            rt(Box::pin(async move { super::habits::habit_mark(id2, day2, done, "amara".into()).await.map(|r| json!(r)) }))?;
            let summary = format!("Marked habit {id} {} for {day}", if done { "done" } else { "not done" });
            journal(name, Some(&id), &summary, Value::Null, json!({ "habitId": id, "day": day, "done": done }));
            Ok(summary)
        }
        "date_add" => {
            let draft: super::life_dates::LifeDateDraft = serde_json::from_value(json!({
                "title": s(a, "title").ok_or("title is required.")?, "date": s(a, "date").ok_or("date is required.")?,
                "lane": s(a, "lane").unwrap_or_else(|| "personal".into()), "sub": s(a, "note") }))
                .map_err(|e| format!("That date doesn't fit: {e}"))?;
            let saved = rt(Box::pin(async move { super::life_dates::life_date_upsert(draft).await.map(|r| json!(r)) }))?;
            let summary = format!("Added the date \"{}\" on {}", s(a, "title").unwrap_or_default(), s(a, "date").unwrap_or_default());
            journal(name, saved.get("id").and_then(Value::as_str), &summary, Value::Null, saved.clone());
            Ok(summary)
        }
        _ => Err(format!("Unknown tool {name}.")),
    }
}

// ── In the app: what Amara changed, and Undo (Taisun 2026-12-11) ──

fn journal_lines() -> Vec<Value> {
    std::fs::read_to_string(crate::app_paths::data_dir().join(JOURNAL))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

/// Pure: Amara's changes newest first, each with `undone` when an undo line names it.
pub(crate) fn changes_from(lines: &[Value], limit: usize) -> Vec<Value> {
    let undone: std::collections::HashSet<&str> = lines.iter().filter(|l| l["tool"] == "undo").filter_map(|l| l["undoes"].as_str()).collect();
    lines.iter().rev().filter(|l| l["tool"] != "undo").take(limit)
        .map(|l| { let mut x = l.clone(); x["undone"] = json!(undone.contains(l["at"].as_str().unwrap_or(""))); x["canUndo"] = json!(matches!(l["tool"].as_str(), Some("week_plan_set" | "goal_update" | "habit_mark" | "date_add"))); x })
        .collect()
}

/// Amara's latest changes, newest first (Life › Overview).
#[tauri::command]
#[specta::specta]
pub async fn amara_changes(limit: Option<u32>) -> Vec<Value> {
    changes_from(&journal_lines(), limit.unwrap_or(10).min(50) as usize)
}

/// Put one of Amara's changes back the way it was.
#[tauri::command]
#[specta::specta]
pub async fn amara_change_undo(at: String) -> Result<String, String> {
    let lines = journal_lines();
    let c = lines.iter().find(|l| l["at"] == json!(at) && l["tool"] != "undo").cloned().ok_or("That change isn't in Amara's log.")?;
    if changes_from(&lines, usize::MAX).iter().any(|x| x["at"] == json!(at) && x["undone"] == json!(true)) {
        return Err("Already undone.".into());
    }
    let target = c["target"].as_str().map(str::to_string);
    match c["tool"].as_str() {
        Some("week_plan_set") => {
            let plan: super::life_plan::WeekPlan = serde_json::from_value(c["before"].clone()).map_err(|_| "The plan before this change wasn't saved.".to_string())?;
            super::life_plan::life_week_plan_set(plan).await?;
        }
        Some("goal_update") => {
            let fields: super::goals::LifeFields = serde_json::from_value(c["before"].clone()).map_err(|_| "The goal before this change wasn't saved.".to_string())?;
            super::life::life_update(target.ok_or("No goal on this change.")?, fields)?;
        }
        Some("habit_mark") => {
            let a = &c["after"];
            super::habits::habit_mark(target.ok_or("No habit on this change.")?, a["day"].as_str().unwrap_or("").into(), !a["done"].as_bool().unwrap_or(false), "manual".into()).await?;
        }
        Some("date_add") => {
            super::life_dates::life_date_delete(target.ok_or("No date on this change.")?).await?;
        }
        _ => return Err("This change can't be undone here.".into()),
    }
    let line = json!({ "at": chrono::Utc::now().to_rfc3339(), "by": "taisun", "tool": "undo", "undoes": at, "summary": format!("Undid: {}", c["summary"].as_str().unwrap_or("")) });
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::app_paths::data_dir().join(JOURNAL)) {
        let _ = writeln!(f, "{line}");
    }
    Ok(format!("Undid: {}", c["summary"].as_str().unwrap_or("")))
}

/// The JSON-RPC answer to one request line; None for notifications.
pub(crate) fn handle(msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let result = match method {
        "initialize" => json!({ "protocolVersion": msg.pointer("/params/protocolVersion").cloned().unwrap_or(json!("2024-11-05")),
            "capabilities": { "tools": {} }, "serverInfo": { "name": "amara-life", "version": env!("CARGO_PKG_VERSION") } }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = msg.pointer("/params/name").and_then(Value::as_str).unwrap_or("");
            let args = msg.pointer("/params/arguments").cloned().unwrap_or(json!({}));
            match call(name, &args) {
                Ok(t) => json!({ "content": [{ "type": "text", "text": t }], "isError": false }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            }
        }
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// `nexus mcp-life`: serve MCP over stdin/stdout until stdin closes.
pub fn run_stdio() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else { continue };
        if let Some(reply) = handle(&msg) {
            let _ = writeln!(out, "{reply}");
            let _ = out.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speaks_mcp_initialize_list_and_unknowns() {
        let init = handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26" } })).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["serverInfo"]["name"], "amara-life");
        assert!(handle(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
        let list = handle(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).unwrap();
        let names: Vec<&str> = list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["life_today", "week_plan_set", "goal_update", "habit_mark", "date_add"]);
        let bad = handle(&json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "nope", "arguments": {} } })).unwrap();
        assert_eq!(bad["result"]["isError"], true);
        assert_eq!(handle(&json!({ "jsonrpc": "2.0", "id": 4, "method": "x" })).unwrap()["error"]["code"], -32601);
    }

    #[test]
    fn changes_list_newest_first_and_marks_undone() {
        let lines = vec![
            json!({ "at": "t1", "tool": "week_plan_set", "summary": "a" }),
            json!({ "at": "t2", "tool": "goal_update", "target": "g", "summary": "b" }),
            json!({ "at": "t3", "tool": "undo", "undoes": "t1" }),
        ];
        let c = changes_from(&lines, 10);
        assert_eq!(c.iter().map(|x| x["at"].as_str().unwrap()).collect::<Vec<_>>(), ["t2", "t1"]);
        assert_eq!(c[1]["undone"], true);
        assert_eq!(c[0]["undone"], false);
        assert_eq!(c[0]["canUndo"], true);
    }
}
