// Execution-integrity completion: the history and skill review views against a fake backend, and
// the controlled Telegram helper the scheduled jobs use.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Invoke } from "../lib/localStores";
import { ExecutionHistory, SkillReviewPanel, approvalText, executionCalls } from "./ExecutionView";
import { setField } from "../../test/helpers/select";

const rec = (over: Record<string, unknown> = {}) => ({
  executionId: "e1", workflowId: "hermes:inbox", idempotencyKey: "k", createdAt: "2026-11-27T01:00:00Z", updatedAt: "2026-11-27T01:00:01Z",
  origin: "model", actionId: "hermes.inbox.checkin", toolId: "nexus.inbox", targetSystem: "checkins", targetRef: "inbox:abc", actionClass: "reversible_local",
  risk: "low", dataScope: "personal", paramsRedacted: "{}", paramsFingerprint: "abcdef0123456789", status: "VERIFIED", attempts: 1, approvalId: null,
  expectedState: null, response: null, responseRef: null, verificationMethod: "read_back", verificationResult: "match", error: null, recovery: null,
  actor: "hermes", purpose: "telegram reply via Hermes", permission: "standing:proactive.checkin.enabled", ...over,
});

function fake(table: Record<string, unknown>) {
  const calls: Array<[string, Record<string, unknown> | undefined]> = [];
  const call: Invoke = (cmd, args) => { calls.push([cmd, args]); return cmd in table ? Promise.resolve(table[cmd] as never) : Promise.reject(new Error(cmd)); };
  return { call, calls };
}

describe("execution history", () => {
  it("shows origin, approval, verification and errors, with details and no delete control", async () => {
    const { call } = fake({
      list_executions: [rec(), rec({ executionId: "e2", origin: "scheduler", actor: "scheduler", purpose: "daily summary", actionId: "telegram.send_message", status: "UNVERIFIED", verificationMethod: "none", verificationResult: "no_read_back", permission: "standing:telegram.configured" }),
        rec({ executionId: "e3", status: "NOT_AUTHORIZED", permission: "denied:standing_permission_off", verificationResult: null, error: "standing_permission_off" })],
      execution_detail: { record: rec(), stillRunning: false, transitions: [
        { seq: 1, executionId: "e1", at: "2026-11-27T01:00:00Z", fromStatus: null, toStatus: "REQUESTED", detail: "{}" },
        { seq: 2, executionId: "e1", at: "2026-11-27T01:00:01Z", fromStatus: "UNVERIFIED", toStatus: "UNVERIFIED", detail: "{\"reconciliation\":\"still_unknown\"}" },
      ] },
    });
    render(<ExecutionHistory calls={executionCalls(call)} />);
    expect((await screen.findAllByText("telegram reply via Hermes")).length).toBe(2);
    expect(screen.getAllByText(/Allowed by your setting \(proactive\.checkin\.enabled\)/).length).toBeGreaterThan(0);
    expect(screen.getByText(/No independent check is possible for this action/)).toBeInTheDocument();
    expect(screen.getByText("Not permitted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Details" })[0]);
    expect(await screen.findByText(/checked again/)).toBeInTheDocument();
    expect(screen.getByText(/append-only/)).toBeInTheDocument();
    setField(screen.getByLabelText("Show"), "attention");
    expect(screen.getAllByText("telegram reply via Hermes")).toHaveLength(1);
    expect(screen.getByText("daily summary")).toBeInTheDocument();
  });

  it("Check again reconciles without re-running and reports what it found", async () => {
    const { call, calls } = fake({ list_executions: [], execution_reconcile_now: { checked: 3, completed: 1, stillRunning: 1, unknown: 1, skippedRedacted: 0 } });
    render(<ExecutionHistory calls={executionCalls(call)} />);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText(/Checked 3: 1 now verified, 1 still running, 1 still unknown\. Nothing was run again\./)).toBeInTheDocument();
    expect(calls.filter(([c]) => c === "execution_reconcile_now")).toHaveLength(1);
  });

  it("names every permission decision plainly", () => {
    expect(approvalText("none_required")).toBe("No approval needed");
    expect(approvalText("user_approval:a1")).toBe("You approved it in the dialog");
    expect(approvalText("denied:approval_required")).toBe("Refused (approval required)");
    expect(approvalText(null)).toMatch(/before this was tracked/);
  });
});

describe("skill review", () => {
  it("shows the diff against the current skill and asks Rust for the approval", async () => {
    const { call, calls } = fake({
      list_skill_versions: [{ name: "goal-tracking", activeVersion: 1, versions: [
        { version: 1, sha256: "a", createdAt: "", source: "user", state: "ACTIVE", history: [] },
        { version: 2, sha256: "b", createdAt: "", source: "generated", state: "READ_BACK_VERIFIED", history: [] },
      ] }],
      skill_review: { name: "goal-tracking", version: 2, reviewState: "pending_review", sha256: "b".repeat(64), proposed: "new", currentLevel: "learned", current: "old", currentSha256: "a",
        diff: [{ op: "-", text: "old line" }, { op: "+", text: "new line" }], shadowedByProject: false, history: [] },
      activate_skill_version: { name: "goal-tracking", version: 2, state: "ACTIVE", executionId: "x", note: null },
    });
    render(<SkillReviewPanel calls={executionCalls(call)} />);
    expect(await screen.findByText(/v1 active/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for your review/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Review" })[0]);
    expect(await screen.findByText(/\+ new line/)).toBeInTheDocument();
    expect(screen.getByText(/− old line/)).toBeInTheDocument();
    expect(screen.getByText(/Today Amara loads the learned-level/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve and activate…" }));
    await waitFor(() => expect(calls.some(([c, a]) => c === "activate_skill_version" && a?.version === 2)).toBe(true));
  });

  it("a version a project skill shadows can't be approved from here", async () => {
    const { call } = fake({
      list_skill_versions: [{ name: "x", activeVersion: null, versions: [{ version: 1, sha256: "a", createdAt: "", source: "generated", state: "READ_BACK_VERIFIED", history: [] }] }],
      skill_review: { name: "x", version: 1, reviewState: "pending_review", sha256: "a".repeat(64), proposed: "p", currentLevel: "project", current: "c", currentSha256: "c", diff: [], shadowedByProject: true, history: [] },
    });
    render(<SkillReviewPanel calls={executionCalls(call)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByText(/takes precedence/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and activate…" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });
});

const sent = vi.hoisted(() => ({ next: undefined as unknown, args: [] as Array<Record<string, unknown>> }));
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof import("../bridge")>()),
  invokeBound: vi.fn(async (_cmd: string, args: Record<string, unknown>) => { sent.args.push(args); return sent.next; }),
}));

const last = () => sent.args[sent.args.length - 1];

describe("controlled Telegram send (scheduled jobs)", () => {
  it("throws when nothing was sent, keeps the kill-switch text, and passes a key", async () => {
    const { sendTelegramControlled } = await import("../legacy-core/lib/api");
    sent.next = { executionId: "e", status: "UNVERIFIED", error: null, permission: "standing:telegram.configured" };
    await expect(sendTelegramControlled("daily summary", "hi")).resolves.toBeUndefined();
    expect(last()).toMatchObject({ purpose: "daily summary", text: "hi" });
    expect(String(last()?.idempotencyKey)).toMatch(/^daily summary:/);
    sent.next = { executionId: "e", status: "FAILED", error: "Outbound sends are disabled for this session (NEXUS_OUTBOUND_DISABLED).", permission: "standing:telegram.configured" };
    await expect(sendTelegramControlled("ritual r1", "x")).rejects.toThrow("NEXUS_OUTBOUND_DISABLED");
    sent.next = { executionId: "e", status: "NOT_AUTHORIZED", error: "standing_permission_off", permission: "denied:standing_permission_off" };
    await expect(sendTelegramControlled("ritual r1", "x", "fixed")).rejects.toThrow("Telegram not configured");
    expect(last()?.idempotencyKey).toBe("fixed");
  });
});
