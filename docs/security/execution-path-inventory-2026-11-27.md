# Execution-path inventory (Phase 3 completion, 2026-11-27)

How this was built: every entry in `lib.rs` `generate_handler!` (493 entries), every renderer caller of a state-changing command (`src-console/**`), every Rust timer started in `lib.rs` setup, the inference tool loop, and the inbound Hermes channels. Hermes's own tools run in Hermes (`~/.hermes`, outside this repository). What matters here is every way Hermes's results reach Nexus.

## Legend

- **Initiator:** U = a direct user click. M = a model proposed it, whether Amara in Chat, Hermes or a model job. S = a scheduler or timer applying rules. S+M = a scheduler sending model-written content.
- **Ctrl:** whether it runs through `execution::Controller`.
- **Ledger:** whether it writes an `executions` row plus append-only transitions in `execution.db`.
- **Verify:** VERIFIED means an independent read-back; UNVERIFIED means none is possible; "own" means the owner's own read-back outside the ledger (e.g. `goals.json` read-back, 0053).
- **Retry:** "safe" means idempotent or keyed; "manual" means a user retry only; "no" means not idempotent.
- **Rollback:** History/Undo, a version restore, compensation, or none.

## A. Model-initiated actions

| # | Caller | Action | Permission | Ctrl | Ledger | Verify | Retry | Rollback |
|---|---|---|---|---|---|---|---|---|
| A1 | Chat (Hermes or turn pipeline) `<nexus_action>` → `terrence_actions.rs` → `execute_local_action` | 8 local tools: open link, open app, reveal, volume ×3, Mac workflow, organize folder | Native "Approve Action" dialog, 2-min approval bound to the fingerprint | **yes** | **yes** | volume and mute VERIFIED; other 6 UNVERIFIED | manual (new row) | none |
| A2 | `skillsEvolution.ts` (model job) → `propose_skill_version` | stage a skill version | none (staging) | **yes** | **yes** | SHA read-back | keyed | n/a (inactive) |
| A3 | `activate_skill_version` | make a version live | native dialog with full text, checksum-bound | **yes** | **yes** | `read_skills` precedence read-back | no | activate an older version |
| A4 | Business proposals (`business_proposal_approve`) | apply a model proposal to workspace context | native dialog, fingerprint-bound | **yes** | **yes** | read-back of the item | keyed | context history |
| A5 | **Hermes inbox** (`inbox.rs`, 30 s timer): Hermes's `nexus_inbox` MCP tools drop files that Nexus applies | check-in save, habit mark, money entry add | the file must answer a Nexus ask sent today; **no controller permission** | **no** | **no** | none | rename guard (never twice) | History/Undo for habit and money only |
| A6 | `recommendation_create` (IPC, `model:` producer) | store a recommendation | resolver: cited evidence must exist | no | no (`amara.db` audit) | resolver hash | n/a | forget |
| A7 | `goal_roadmap` nightly planner, `roadmap_request` | draft roadmap steps (suggested, not live) | none (draft) | no | no | own store | n/a | decline |
| A8 | `goal_route` branch drafts | propose a branch | the user accepts or declines | no | no | own | n/a | decline |
| A9 | `treasury_sequence_draft`, `content_draft_propose` | draft text | the user approves | no | no | own | n/a | draft only |
| A10 | `home_hr_take_maybe_refresh`, `amaraTake/live.ts` | write a "take" to `take_log.jsonl` | none (advice text) | no | no | own | n/a | forget |
| A11 | `memory_write.rs` (`memory_edit` / `delete` / `restore_last`) | Letta core memory writes | native dialog, backup, re-read before patch | no | no | re-read | no | restore last |
| A12 | **Inference tool loop** (`inference/tools.rs`) | tool calls | grant list; `allow_state_changing` is off for every caller | n/a | n/a | n/a | n/a | n/a |
| A13 | `openclaw.rs` `save_skill` / `delete_skill` (IPC, no live caller; reachable from the webview) | **write or delete a live skill file directly** | none | **no** | **no** | none | no | none |
| A14 | `telegram.rs` `send_to_terrance` (no caller) | direct Ollama chat | none | no | no | n/a | n/a | n/a |

## B. Scheduler and model jobs in the renderer (`legacy-core/terrance/system/*`; run only while the webview is mounted)

| # | Caller | Action | Permission | Ctrl | Ledger | Verify | Retry | Rollback |
|---|---|---|---|---|---|---|---|---|
| B1 | `continuity.ts` daily summary (S+M) | `send_telegram_message` with model-written text | `telegram_chat_id` set; `NEXUS_OUTBOUND_DISABLED` | **no** | **no** | none | 20 h cooldown | none |
| B2 | `rituals.ts` (S+M) | Telegram send; `save_kv` | as B1 | **no** | **no** | none | per-ritual key | none |
| B3 | `customJobs.ts` (S+M) | LLM run + Telegram send | as B1 | **no** | **no** | none | no | none |
| B4 | `subagents.ts` (S+M) | LLM run + Telegram send, `save_subagents` | as B1 | **no** | **no** | none (save reports failure, 0052) | no | none |
| B5 | `selfDiagnosis.ts` (S, rules) | `restart_docker_service`, Telegram alert, `save_kv` | 1 h cooldown per service | **no** | **no** | next health check only | no | none |
| B6 | `research.ts`, `continuity.ts` consolidation and prune | `store_session_log`, `save_terrance_context`, archive and prune of logs | none (app-owned stores) | no | no | none | idempotent | archive kept |
| B7 | `telegramBridge.ts` (disabled) | `save_goals`, `delete_goal` from Telegram text | — | no | no | — | — | — |

## C. Rust timers (`lib.rs` setup)

| # | Timer | Action | Permission | Ctrl | Ledger | Verify | Retry | Rollback |
|---|---|---|---|---|---|---|---|---|
| C1 | `proactive.rs` | Telegram check-in, habit and money asks (fixed templates) | settings + kill switch | no | no (`proactive_state.json`) | none | once a day, 1 retry | none |
| C2 | `notify_relay.rs` | Telegram relay of chosen kinds | approval pins (0014) | no | no | none | due-based | none |
| C3 | `backup_schedule.rs` | nightly backup tar | settings | no | no | `backup_verify_last` | idempotent | prune plan only |
| C4 | `daily_table.rs`, `briefings.rs` (0066), `treasury_monitor.rs`, `goal_route.rs`, `market_feed.rs` | derived caches, recommendations, flags | none (derived or app-owned) | no | no | n/a (derived) | idempotent | rebuild |
| C5 | `supervisor` | probes only (observe-only) | — | — | — | — | — | — |
| C6 | `voice_heartbeat.rs`, `inbox.rs` (A5), `outbox.rs` | heartbeat file; telemetry delivery | — | no | no | outbox acks | backoff | — |

## D. Direct user actions (IPC from a click). Each keeps its own path, with the trust boundary below.

| # | Commands (module) | Store | Audit today | Verify |
|---|---|---|---|---|
| D1 | `add_save` / `add_undo`, `goals::save_goals` / `delete_goal`, `habits::habit_mark`, `checkin_save`, `life_*`, `life_date_*`, `goal_route` and `roadmap` edits, `goal_venture_set`, `workout_*`, `money_*`, `money_entry_*`, `ledger_*`, `treasury_*`, `decisions_*`, `followups_*`, `take_*`, `hemisync_*`, `content_*`, `neuro_*` settings | domain JSON and SQLite stores | History/Undo (`adds::logged_write`) for most; `amara.db` activity (0053) | own read-back for goals (0053); the rest return what they wrote |
| D2 | `business_*` (0063–0065) | `business/workspaces.db` | append-only workspace history, site-change events | site changes: hash verify against live |
| D3 | `ha_call_service`, `ha_device_set`, `ha_container_*` | Home Assistant (local) | none | HA state on the next read |
| D4 | `arm_*` (strategies, kill switch) | ARM service (local HTTP) | `arm_log_decision` | ARM status |
| D5 | `secret_set`, `keychain_*`, `telegram::save_settings`, `set_allow_claude`, `outbound_set`, `notify_settings_set`, `proactive_settings_set`, `backup_settings_set`, `update_*`, `login_item_*`, `setup_*` | Keychain, settings files | none | none |
| D6 | `pack_it_up`, `unpack_backup`, `restore_backup` (preview only), `service_restart`, `services_start_all`, `restart_services`, `restart_docker_service` | backups, local services | none | service health |
| D7 | `save_kv`, `save_snapshot`, `save_session`, `screen_open_record`, `kv` | app-owned caches | none | none |
| D8 | `muse::*`, `voice_*`, `home_window_*` | devices and windows (no persistent state) | — | — |
| D9 | `send_telegram_message` (the Settings test button) | Telegram | none | none |

## Gaps to close (what the completion prompt asks for)

1. **A5, the Hermes inbox:** model-initiated mutations of Nexus stores with no controller, ledger or verification.
2. **B1–B4:** model-written Telegram messages sent by schedulers outside the controller, unverified and unrecorded.
3. **A13:** `save_skill` and `delete_skill` can overwrite or delete a live skill with no review.
4. **Ledger fields:** no `actor`, `purpose` or permission-decision column. The decision is only in transition detail.
5. **Reconciliation:** `reconcile` has no production caller; still-running operations can't be told apart from unknown ones.
6. **Skill lifecycle:** no explicit Approved, Disabled or Failed-verification states, no diff review, and no UI.
7. **UI:** no execution-history view.

Out of scope for the controller, and documented as user-trusted paths: D1–D9 are direct user clicks. A model can't reach them: the only model action protocol is `<nexus_action>`, which maps to A1's closed registry, and the inference tool loop has state-changing tools off. Their trust boundary is the webview. Any code running in the webview can call them, which is the same boundary as every user button.

---

## After this phase (same day)

| # | Path | Now |
|---|---|---|
| A1 | `<nexus_action>` local tools | **Unchanged path**, now recorded with actor `amara`, purpose `chat action` and its permission decision (`user_approval:<id>`). Volume and mute VERIFIED; the other 6 still UNVERIFIED (no independent read-back exists). |
| A2/A3 | Skills | Review states: proposed, pending review, **approved** (new, bound to the checksum shown), active, rejected, replaced, **disabled** (new: `skill.deactivate`, a controller operation with a native dialog, verified by `read_skills` precedence), **failed verification** (new). Review shows a diff against the skill that loads today and says when a project-level skill shadows it. |
| A5 | **Hermes inbox** | **Controller.** Each file is one request: `hermes.inbox.checkin` / `.habit` / `.money`, origin `model`, actor `hermes`. Standing permission: the matching proactive setting. VERIFIED by reading the owning store back. Idempotency key: the file's SHA-256 (6 concurrent submits → 1 write). The reply text never reaches the ledger (`payload` is a personal field). |
| A13 | `save_skill` / `delete_skill` | **Closed.** `save_skill` stages a version for review; `delete_skill` is refused (switching off goes through `deactivate_skill`). |
| B1–B5 | Scheduled and model-job Telegram sends (daily summary, midday and evening, rituals, custom jobs, subagents, self-diagnosis alerts) | **Controller** via `telegram_send_controlled`: origin `scheduler`, purpose = the job, standing permission `telegram.configured`, never retried, keyed (job + text + minute), recorded **UNVERIFIED** (the Bot API has no read-back of a bot's own messages). The kill switch is still enforced by the send and recorded as FAILED with the same text, so "Suppressed" works as before. |
| Ledger | `execution.db` | **v2:** `actor`, `purpose`, `permission` columns (additive, backup first). An audit-only transition (`note`) records reconciliation checks without changing state. |
| Recovery | `reconcile` | **Production callers:** at startup (after restart recovery), every 15 minutes while the app runs, and "Check again" in the app. Distinguishes completed / still running (thread alive in this process) / unknown / not checkable (redacted parameters). Never re-runs; at most one note per execution per hour. |
| UI | — | **Settings › Actions & skills:** the action history (origin, time, approval, state, verification, result, error, recovery, full transition history; no delete control) and the skill review. |

### Still outside the controller (and why)

1. **Hermes's own tools inside Hermes** (vault read, follow-ups `item_done` / `mute_topic`, Home Assistant through Hermes, its own Telegram replies). They run in Hermes's process and write Hermes-owned state. Nexus can't intercept them without editing `~/.hermes` (hard rule 5). Their effects on Nexus all arrive through the inbox, which is now controlled.
2. **Rust timers sending fixed text:** `proactive.rs` check-in asks and `notify_relay.rs`. No model content; gated by settings, the kill switch and (relay) the 0014 approval pins. Candidates for the same `telegram.send_message` operation next.
3. **`selfDiagnosis.ts` auto-heal `restart_docker_service`.** Rule-based, not model-initiated; 1 h cooldown. Its alert now goes through the controller; the restart itself does not yet.
4. **Model drafts that change nothing live** (A6–A10): roadmaps, branches, sequences, content drafts, takes, recommendations. They're staging by nature; each has its own accept step.
5. **Letta memory writes** (A11): native dialog, backup and re-read already. Not on the ledger.
6. **Direct user actions** (D1–D9): unchanged, with the trust boundary documented above.
7. **Renderer state writes** (B6: session logs, context, kv): app-owned caches, idempotent; not consequential.
