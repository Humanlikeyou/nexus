import AxeBuilder from "@axe-core/playwright";
import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

// Execution-integrity completion: Settings › Actions & skills in the built app (mocked backend), both themes.
const rec = (over: Record<string, unknown> = {}) => ({
  executionId: "e1", workflowId: "hermes:inbox", idempotencyKey: "k", createdAt: "2026-10-28T01:00:00Z", updatedAt: "2026-10-28T01:00:01Z",
  origin: "model", actionId: "hermes.inbox.habit", toolId: "nexus.inbox", targetSystem: "habits", targetRef: "inbox:abc", actionClass: "reversible_local",
  risk: "low", dataScope: "personal", paramsRedacted: "{}", paramsFingerprint: "abcdef0123456789", status: "VERIFIED", attempts: 1, approvalId: null,
  expectedState: null, response: null, responseRef: null, verificationMethod: "read_back", verificationResult: "match", error: null, recovery: null,
  actor: "hermes", purpose: "telegram reply via Hermes", permission: "standing:proactive.habits.enabled", ...over,
});

function data() {
  return {
    ...responses(),
    list_executions: [rec(), rec({ executionId: "e2", origin: "scheduler", actor: "scheduler", purpose: "daily summary", actionId: "telegram.send_message", status: "UNVERIFIED", verificationMethod: "none", verificationResult: "no_read_back", permission: "standing:telegram.configured" })],
    execution_detail: { record: rec(), stillRunning: false, transitions: [{ seq: 1, executionId: "e1", at: "2026-10-28T01:00:00Z", fromStatus: null, toStatus: "REQUESTED", detail: "{}" }, { seq: 2, executionId: "e1", at: "2026-10-28T01:00:01Z", fromStatus: "EXECUTED", toStatus: "VERIFIED", detail: "{\"verification\":\"read_back\"}" }] },
    execution_reconcile_now: { checked: 1, completed: 0, stillRunning: 0, unknown: 1, skippedRedacted: 0 },
    list_skill_versions: [{ name: "goal-tracking", activeVersion: null, versions: [{ version: 1, sha256: "a", createdAt: "", source: "generated", state: "READ_BACK_VERIFIED", history: [] }] }],
    skill_review: { name: "goal-tracking", version: 1, reviewState: "pending_review", sha256: "a".repeat(64), proposed: "# goal-tracking", currentLevel: null, current: null, currentSha256: null, diff: [{ op: "+", text: "# goal-tracking" }], shadowedByProject: false, history: [] },
  };
}

test("Settings › Actions & skills: history with approval and verification, details, Check again, skill review; axe clean", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, reduceMotion: true, data: data() });
  await navButton(page, "Settings").click();
  const field = activeField(page, "Settings");
  await field.getByRole("radio", { name: "Actions & skills", exact: true }).click();
  await expect(field.getByRole("heading", { name: "Action history" })).toBeVisible();
  await expect(field.getByText("telegram reply via Hermes")).toBeVisible();
  await expect(field.getByText(/No independent check is possible/)).toBeVisible();
  await expect(field.getByRole("button", { name: /delete/i })).toHaveCount(0);
  await field.getByRole("button", { name: "Details" }).first().click();
  await expect(field.getByRole("list", { name: "History" })).toContainText("Verified");
  await field.getByRole("button", { name: "Check again" }).click();
  await expect(field.getByText(/Nothing was run again/)).toBeVisible();
  await field.getByRole("button", { name: "Review" }).click();
  await expect(field.getByText(/No skill named “goal-tracking” loads today/)).toBeVisible();
  await expect(field.getByRole("button", { name: "Approve and activate…" })).toBeVisible();
  await page.waitForTimeout(250);
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
