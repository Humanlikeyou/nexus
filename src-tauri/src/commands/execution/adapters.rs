//! Controlled adapters (execution-integrity completion, 2026-11-27).
//!
//! **Hermes.** Hermes runs its own tools in its own process (`~/.hermes`, outside this repository),
//! so Nexus can't police what Hermes does inside Hermes. What it *can* police is every effect
//! Hermes has on Nexus. Hermes reaches Nexus's stores only through the inbox (`inbox.rs`: its
//! `nexus_inbox` MCP tools drop one file per Telegram reply), and every inbox file now becomes one
//! controller request: origin Model, actor `hermes`. The request is authorized only by a standing
//! permission (the matching proactive setting, read here in Rust), verified by reading the owning
//! store back, and keyed by the file's SHA-256, so a reply is never applied twice. Hermes chat
//! actions use the `<nexus_action>` protocol, which already goes through the controller
//! (`terrence_actions`).
//!
//! **Telegram from scheduled and model jobs.** `telegram.send_message` sends a message that a
//! renderer job (daily summary, ritual, custom job, subagent, self-diagnosis alert) composed. It is
//! authorized by a standing permission (Telegram configured, outbound allowed), never retried, and
//! recorded UNVERIFIED: the Bot API offers no independent way to read back a message the bot sent,
//! and its own "ok" is the tool's response, not proof.

use super::{
    ActionClass, DataScope, OpError, Operation, OperationSpec, RetryPolicy, Risk, Standing,
};
use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

pub(crate) const HERMES_CHECKIN: &str = "hermes.inbox.checkin";
pub(crate) const HERMES_HABIT: &str = "hermes.inbox.habit";
pub(crate) const HERMES_MONEY: &str = "hermes.inbox.money";
pub(crate) const TELEGRAM_SEND: &str = "telegram.send_message";

pub(crate) fn action_for(kind: &str) -> Option<&'static str> {
    match kind {
        "checkin" => Some(HERMES_CHECKIN),
        "habit" => Some(HERMES_HABIT),
        "money" => Some(HERMES_MONEY),
        _ => None,
    }
}

// ─── standing permissions ────────────────────────────────────────────────────

fn proactive_on(data: &Path, kind: &str) -> bool {
    let s = crate::commands::proactive::load_settings_in(data);
    match kind {
        "checkin" => s.checkin.enabled,
        "habit" => s.habits.enabled,
        "money" => s.money.enabled,
        _ => false,
    }
}
fn checkin_on(d: &Path) -> bool {
    proactive_on(d, "checkin")
}
fn habits_on(d: &Path) -> bool {
    proactive_on(d, "habit")
}
fn money_on(d: &Path) -> bool {
    proactive_on(d, "money")
}

/// Telegram is configured (token and chat id), which is how Taisun turned these sends on. The
/// session kill switch (`NEXUS_OUTBOUND_DISABLED`, Local only) is enforced by the send itself, so a
/// suppressed send is a recorded FAILED execution (never sent), as before.
fn telegram_allowed(_d: &Path) -> bool {
    let cfg = crate::commands::telegram::load_config();
    cfg.telegram_chat_id
        .as_deref()
        .is_some_and(|c| !c.is_empty())
        && !crate::commands::telegram::telegram_token(&cfg).is_empty()
}

// ─── Hermes inbox ────────────────────────────────────────────────────────────

pub(crate) struct HermesInbox {
    kind: &'static str,
    spec: OperationSpec,
    data: PathBuf,
}

impl HermesInbox {
    pub(crate) fn new(kind: &'static str, data: &Path) -> Self {
        let action_id = action_for(kind).expect("known kind");
        Self {
            kind,
            spec: OperationSpec {
                action_id,
                tool_id: "nexus.inbox",
                target_system: match kind {
                    "checkin" => "checkins",
                    "habit" => "habits",
                    _ => "money_entries",
                },
                class: ActionClass::ReversibleLocal,
                risk: if kind == "money" {
                    Risk::Medium
                } else {
                    Risk::Low
                },
                scope: DataScope::Personal,
                timeout: Duration::from_secs(15),
                retry: RetryPolicy::Never,
                // The reply itself (mood, text, amounts, notes) is personal: never stored in the ledger.
                personal_fields: &["payload"],
            },
            data: data.to_path_buf(),
        }
    }

    fn now(params: &Value) -> Option<DateTime<FixedOffset>> {
        DateTime::parse_from_rfc3339(params["now"].as_str()?).ok()
    }
}

impl Operation for HermesInbox {
    fn spec(&self) -> &OperationSpec {
        &self.spec
    }
    fn validate(&self, params: &Value) -> Result<(), String> {
        if params["kind"].as_str() != Some(self.kind) {
            return Err("kind does not match the operation".into());
        }
        if Self::now(params).is_none() || !params["payload"].is_object() {
            return Err("needs a payload and the time it is applied".into());
        }
        Ok(())
    }
    fn target_ref(&self, params: &Value) -> Option<String> {
        params["file_sha256"]
            .as_str()
            .map(|s| format!("inbox:{}", &s[..s.len().min(16)]))
    }
    fn expected_state(&self, params: &Value) -> Option<Value> {
        crate::commands::inbox::expected_of(
            &self.data,
            self.kind,
            &params["payload"],
            Self::now(params)?,
        )
    }
    fn execute(&self, params: &Value) -> Result<Value, OpError> {
        let now = Self::now(params).ok_or(OpError::Failed {
            message: "no time".into(),
            submitted: false,
        })?;
        match crate::commands::inbox::apply_kind(
            &self.data,
            self.kind,
            params["payload"].clone(),
            now,
        ) {
            Ok(a) => Ok(json!({"kind": a.kind, "note": a.note})),
            // The appliers validate before writing: a refusal never touched the store.
            Err(why) => Err(OpError::Failed {
                message: why,
                submitted: false,
            }),
        }
    }
    fn read_back(&self, params: &Value) -> Option<Result<Value, String>> {
        let now = Self::now(params)?;
        Some(crate::commands::inbox::read_back_of(
            &self.data,
            self.kind,
            &params["payload"],
            now,
        ))
    }
    fn standing(&self) -> Option<Standing> {
        Some(match self.kind {
            "checkin" => Standing {
                setting: "proactive.checkin.enabled",
                check: checkin_on,
            },
            "habit" => Standing {
                setting: "proactive.habits.enabled",
                check: habits_on,
            },
            _ => Standing {
                setting: "proactive.money.enabled",
                check: money_on,
            },
        })
    }
}

// ─── Telegram ────────────────────────────────────────────────────────────────

pub(crate) struct TelegramSend {
    spec: OperationSpec,
}

impl TelegramSend {
    pub(crate) fn new() -> Self {
        Self {
            spec: OperationSpec {
                action_id: TELEGRAM_SEND,
                tool_id: "telegram.bot_api",
                target_system: "telegram",
                class: ActionClass::ConsequentialExternal,
                risk: Risk::Medium,
                scope: DataScope::Personal,
                timeout: Duration::from_secs(30),
                retry: RetryPolicy::Never,
                personal_fields: &["text"],
            },
        }
    }
}

impl Operation for TelegramSend {
    fn spec(&self) -> &OperationSpec {
        &self.spec
    }
    fn validate(&self, params: &Value) -> Result<(), String> {
        let t = params["text"].as_str().unwrap_or("");
        if t.trim().is_empty() || t.chars().count() > 4096 {
            return Err("text must be 1 to 4096 characters".into());
        }
        Ok(())
    }
    fn target_ref(&self, _params: &Value) -> Option<String> {
        Some("telegram:configured_chat".into())
    }
    fn execute(&self, params: &Value) -> Result<Value, OpError> {
        let text = params["text"].as_str().unwrap_or("").to_string();
        // The controller runs this on its own thread, so blocking on the async send is safe here.
        let r =
            tauri::async_runtime::block_on(crate::commands::telegram::send_for_controller(text));
        match r {
            Ok(message_id) => Ok(json!({"delivered_by_api": true, "message_id": message_id})),
            Err((message, submitted)) => Err(OpError::Failed { message, submitted }),
        }
    }
    // No read_back: the Bot API can't show a bot its own sent messages. Recorded UNVERIFIED.
    fn standing(&self) -> Option<Standing> {
        Some(Standing {
            setting: "telegram.configured",
            check: telegram_allowed,
        })
    }
}

/// Every adapter operation, bound to the app data folder.
pub(crate) fn operations(data: &Path) -> Vec<Arc<dyn Operation>> {
    vec![
        Arc::new(HermesInbox::new("checkin", data)),
        Arc::new(HermesInbox::new("habit", data)),
        Arc::new(HermesInbox::new("money", data)),
        Arc::new(TelegramSend::new()),
    ]
}

// ─── the scheduler's send command ────────────────────────────────────────────

/// Renderer jobs call this instead of `send_telegram_message`. `purpose` names the job (fixed text
/// from the job, never model output); `idempotency_key` makes a repeated submit a no-op.
#[tauri::command]
#[specta::specta]
pub async fn telegram_send_controlled(
    purpose: String,
    text: String,
    idempotency_key: String,
    workflow_id: Option<String>,
) -> Result<super::ExecutionRecord, String> {
    let purpose: String = purpose
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
        .take(60)
        .collect();
    if purpose.trim().is_empty() || idempotency_key.trim().is_empty() || idempotency_key.len() > 200
    {
        return Err("purpose and idempotency key are required".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let c = super::live_controller();
        c.submit(&super::ExecRequest {
            action_id: TELEGRAM_SEND.into(),
            workflow_id: workflow_id.unwrap_or_else(|| format!("job:{purpose}")),
            idempotency_key: format!("tg:{idempotency_key}"),
            origin: super::Origin::Scheduler,
            actor: "scheduler".into(),
            purpose,
            params: json!({"text": text}),
            approval_id: None,
        })
        .map(|s| s.record().clone())
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
