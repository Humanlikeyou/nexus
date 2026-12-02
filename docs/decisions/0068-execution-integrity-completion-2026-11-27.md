# 0068: Execution integrity completion (Taisun's prompt, 2026-11-27; not committed per the prompt)

Inventory, before and after: `docs/security/execution-path-inventory-2026-11-27.md`. Builds on 0052 (same controller, same ledger; no second ledger; `events.db` untouched).

## Changes
- **Ledger v2:** `actor`, `purpose`, `permission` (additive, `execution.db.v1-*.bak` first), plus `note()` audit rows.
- **Controller:**
  - `ExecRequest.actor` / `purpose`;
  - the permission decision is recorded on every execution (`none_required`, `user_approval:<id>`, `standing:<setting>`, `denied:<reason>`);
  - **standing permissions**: a user setting read in Rust at execution time, never for high-risk operations or the user's own origin;
  - still-running tracking;
  - `reconcile_pending` with production callers (startup, a 15-minute timer, `execution_reconcile_now`);
  - `execution_detail`.
- **Hermes adapter** (`execution/adapters.rs` + `inbox.rs`): every inbox file goes through the controller, keyed by SHA-256, verified by store read-back.
- **Controlled Telegram for jobs:** `telegram.send_message` operation + `telegram_send_controlled`. The renderer jobs use `sendTelegramControlled`.
- **Skills:** APPROVED / DISABLED / FAILED_VERIFICATION states, `skill.deactivate` operation + `deactivate_skill` (native dialog), `skill_review` (diff, precedence). `save_skill` stages instead of writing; `delete_skill` refuses.
- **UI:** Settings › **Actions & skills** (a new Settings tab, at Taisun's explicit request for these interfaces; existing primitives and classes only).

## Tests
- **Rust:** denial (standing off, high risk), fingerprint mismatch, concurrent duplicates (controller and Hermes inbox), Hermes enforcement (setting off, closed registry, text not stored), timeout plus still-running plus later completion, redacted parameters not reconciled, crash during execution / before attempt, audit immutability including notes, v1→v2 migration, skill review and approval order, shadowing, deactivation (verified, reversible, refused for a model, refused for a file changed outside), failed verification, the save/delete source pin.
- **vitest:** history, details, Check again, permission wording, skill review, the shadowed version, the controlled send helper.
- **e2e:** `actions.spec.ts` (both themes, axe).
- **Pins updated:** the Settings tab lists in `standalone.test.tsx`, `CommandPalette.test.tsx` and `standalone-settings.spec.ts`; the command name in four job tests and `test/repro/rituals.backoff.test.ts`; the inbox cap test now drops distinct replies (identical bytes are one reply by design).

## Gates
`gates.sh`: tsc, lint, vitest 3034 passed / 9 skipped, neuro 21, check:secrets, src-tauri fmt, clippy and 2125 passed / 12 ignored, amara-router 133.

Full e2e: 842 passed, 2 failed (the Settings tab-bar pin), 12 skipped. After the pin fix, that spec and `actions.spec.ts` passed 32/32. The full suite was not re-run after that fix.

## Not run
- A build or install.
- A live Telegram send through the controller (`NEXUS_OUTBOUND_DISABLED=1` for QA).
- A real Hermes inbox file on this Mac.
- An independent security review.
