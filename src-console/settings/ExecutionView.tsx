// Execution-integrity completion (2026-11-27): Settings › Actions & skills. The execution history
// (read-only, append-only: there is no delete control) and the skill review. Existing primitives and
// class names only. Nothing here can grant an approval: activation and switch-off open a native
// dialog in Rust.
import { useEffect, useMemo, useState } from "react";
import type {
  ExecutionDetail_Serialize as ExecutionDetail, ExecutionRecord_Serialize as ExecutionRecord, ReconcileReport,
  SkillRecord_Serialize as SkillRecord, SkillReview_Serialize as SkillReview,
} from "../bindings.gen";
import { realInvoke, type Invoke } from "../lib/localStores";
import { Button, Card, Select, StatusText } from "../ui";

export const executionCalls = (call: Invoke = realInvoke) => ({
  list: (limit = 100) => call<ExecutionRecord[]>("list_executions", { limit }),
  detail: (executionId: string) => call<ExecutionDetail | null>("execution_detail", { executionId }),
  reconcile: () => call<ReconcileReport>("execution_reconcile_now"),
  skills: () => call<SkillRecord[]>("list_skill_versions"),
  review: (name: string, version: number) => call<SkillReview>("skill_review", { name, version }),
  activate: (name: string, version: number) => call<unknown>("activate_skill_version", { name, version }),
  reject: (name: string, version: number) => call<unknown>("reject_skill_version", { name, version }),
  deactivate: (name: string) => call<unknown>("deactivate_skill", { name }),
});
export type ExecutionCalls = ReturnType<typeof executionCalls>;

/** Plain words for each ledger state. */
export const EXEC_STATE: Record<string, { text: string; kind: "ok" | "wait" | "fail" | "off" }> = {
  REQUESTED: { text: "Requested", kind: "wait" }, AUTHORIZED: { text: "Authorized", kind: "wait" }, ATTEMPTED: { text: "Running", kind: "wait" },
  EXECUTED: { text: "Done, checking", kind: "wait" }, VERIFIED: { text: "Verified", kind: "ok" }, UNVERIFIED: { text: "Done, not verified", kind: "wait" },
  FAILED: { text: "Failed", kind: "fail" }, PARTIAL: { text: "Partly done", kind: "fail" }, CANCELLED: { text: "Cancelled", kind: "off" },
  NOT_AUTHORIZED: { text: "Not permitted", kind: "off" },
};

export function approvalText(p: string | null | undefined): string {
  if (!p) return "Not recorded (before this was tracked)";
  if (p === "none_required") return "No approval needed";
  if (p.startsWith("user_approval:")) return "You approved it in the dialog";
  if (p.startsWith("standing:")) return `Allowed by your setting (${p.slice(9)})`;
  if (p.startsWith("denied:")) return `Refused (${p.slice(7).replace(/_/g, " ")})`;
  return p;
}

export function verificationText(r: ExecutionRecord): string {
  const v = r.verificationResult ?? "";
  if (r.status === "VERIFIED") return "Checked against the destination: it matches";
  if (v === "no_read_back") return "No independent check is possible for this action";
  if (v === "outcome_unknown") return "Outcome unknown: it was not resubmitted";
  if (v.startsWith("mismatch")) return "The destination doesn't show the change";
  if (v === "read_back_failed") return "The check couldn't read the destination";
  return v ? v.replace(/_/g, " ") : "Not checked";
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-GB", { timeZone: "Asia/Tokyo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
};
const ORIGIN: Record<string, string> = { user: "You", model: "Amara or Hermes", scheduler: "A scheduled job" };

function Detail({ id, calls }: { id: string; calls: ExecutionCalls }) {
  const [d, setD] = useState<ExecutionDetail | null | "failed" | undefined>(undefined);
  useEffect(() => {
    let live = true;
    calls.detail(id).then((x) => { if (live) setD(x); }, () => { if (live) setD("failed"); });
    return () => { live = false; };
  }, [calls, id]);
  if (d === undefined) return <p className="pk-note">Reading the record…</p>;
  if (d === "failed" || d === null) return <p className="pk-note">This record couldn&apos;t be read.</p>;
  const r = d.record;
  return (
    <div aria-label="Execution details">
      <ul className="pk-list" aria-label="Record">
        <li><b>Action</b> {r.actionId} · tool {r.toolId} · target {r.targetSystem}{r.targetRef ? ` (${r.targetRef})` : ""}</li>
        <li><b>Who and why</b> {r.actor ?? ORIGIN[r.origin] ?? r.origin}{r.purpose ? `: ${r.purpose}` : ""}</li>
        <li><b>Class</b> {r.actionClass.replace(/_/g, " ")} · risk {r.risk} · data {r.dataScope}</li>
        <li><b>Approval</b> {approvalText(r.permission)}</li>
        <li><b>Verification</b> {verificationText(r)}{r.verificationMethod ? ` (${r.verificationMethod.replace(/_/g, " ")})` : ""}</li>
        {r.error && <li><b>Error or limitation</b> {r.error}</li>}
        {r.recovery && <li><b>Recovery</b> {r.recovery}</li>}
        <li><b>Attempts</b> {r.attempts} · parameters fingerprint {r.paramsFingerprint.slice(0, 12)}</li>
        {d.stillRunning && <li><b>Still running</b> in this session</li>}
      </ul>
      <ul className="pk-list" aria-label="History">
        {d.transitions.map((t) => (
          <li key={t.seq}>{when(t.at)} · {t.fromStatus && t.fromStatus === t.toStatus ? `checked again (${EXEC_STATE[t.toStatus]?.text ?? t.toStatus})` : `${t.fromStatus ? `${EXEC_STATE[t.fromStatus]?.text ?? t.fromStatus} → ` : ""}${EXEC_STATE[t.toStatus]?.text ?? t.toStatus}`}<small>{t.detail}</small></li>
        ))}
      </ul>
      <p className="pk-note">This history is append-only. Records can&apos;t be edited or deleted.</p>
    </div>
  );
}

export function ExecutionHistory({ calls }: { calls: ExecutionCalls }) {
  const [rows, setRows] = useState<ExecutionRecord[] | null | "failed">(null);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [msg, setMsg] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    calls.list(200).then((r) => { if (live) setRows(r); }, () => { if (live) setRows("failed"); });
    return () => { live = false; };
  }, [calls, round]);
  const shown = useMemo(() => (Array.isArray(rows) ? rows.filter((r) => filter === "all" || (filter === "attention" ? ["UNVERIFIED", "FAILED", "PARTIAL", "NOT_AUTHORIZED"].includes(r.status) : r.origin === filter)) : []), [rows, filter]);
  const check = () => {
    setMsg("Checking…");
    calls.reconcile().then(
      (r) => { setMsg(`Checked ${r.checked}: ${r.completed} now verified, ${r.stillRunning} still running, ${r.unknown} still unknown${r.skippedRedacted ? `, ${r.skippedRedacted} can't be checked (private details aren't stored)` : ""}. Nothing was run again.`); setRound((n) => n + 1); },
      () => setMsg("The check couldn't run just now."),
    );
  };
  return (
    <Card title="Action history" headingLevel={2} accessory={<Button size="small" variant="secondary" onClick={check}>Check again</Button>}>
      <p className="pk-note">Every action Amara, Hermes or a scheduled job carried out through the controller, newest first. &ldquo;Check again&rdquo; reads each unsettled action&apos;s destination; it never runs anything again.</p>
      {msg && <p className="pk-note" role="status">{msg}</p>}
      <Select label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} options={[
        { value: "all", label: "Everything" }, { value: "attention", label: "Needs attention" }, { value: "model", label: "From Amara or Hermes" },
        { value: "scheduler", label: "From scheduled jobs" }, { value: "user", label: "From you" },
      ]} />
      {rows === null ? <p className="pk-note">Reading the history…</p> : rows === "failed" ? <p className="pk-note">The history couldn&apos;t be read.</p> : shown.length === 0 ? <p className="pk-note">Nothing here yet.</p> : (
        <ul className="pk-list" aria-label="Actions">
          {shown.map((r) => {
            const st = EXEC_STATE[r.status] ?? { text: r.status, kind: "wait" as const };
            return (
              <li key={r.executionId}>
                <b>{r.purpose ?? r.actionId}</b> <StatusText kind={st.kind}>{st.text}</StatusText>
                <br /><span className="pk-note">{when(r.createdAt)} · {ORIGIN[r.origin] ?? r.origin} · {approvalText(r.permission)} · {verificationText(r)}</span>
                {r.error && <><br /><span className="pk-note">{r.error}</span></>}
                <br /><Button size="small" variant="plain" aria-expanded={open === r.executionId} onClick={() => setOpen(open === r.executionId ? null : r.executionId)}>{open === r.executionId ? "Hide details" : "Details"}</Button>
                {open === r.executionId && <Detail id={r.executionId} calls={calls} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const REVIEW_STATE: Record<string, string> = {
  proposed: "Proposed", pending_review: "Waiting for your review", approved: "Approved", active: "Active", rejected: "Rejected",
  replaced: "Replaced by a newer version", disabled: "Switched off", failed_verification: "Failed verification",
};
const SKILL_STATE_TO_REVIEW: Record<string, string> = {
  PROPOSED: "proposed", VALIDATED: "proposed", STORED: "proposed", READ_BACK_VERIFIED: "pending_review", APPROVED: "approved", ACTIVE: "active",
  REJECTED: "rejected", RETIRED: "replaced", DISABLED: "disabled", FAILED_VERIFICATION: "failed_verification",
};

function Review({ name, version, calls, onDone }: { name: string; version: number; calls: ExecutionCalls; onDone: () => void }) {
  const [rv, setRv] = useState<SkillReview | null | "failed">(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    calls.review(name, version).then((x) => { if (live) setRv(x); }, () => { if (live) setRv("failed"); });
    return () => { live = false; };
  }, [calls, name, version]);
  if (rv === null) return <p className="pk-note">Reading the skill…</p>;
  if (rv === "failed") return <p className="pk-note">This version couldn&apos;t be read.</p>;
  const act = (fn: () => Promise<unknown>, ok: string) => fn().then(() => { setMsg(ok); onDone(); }, (e: unknown) => setMsg(typeof e === "string" ? e : "Nothing changed."));
  const reviewable = ["pending_review", "approved", "replaced", "disabled", "failed_verification"].includes(rv.reviewState);
  return (
    <div aria-label={`Review of ${name} v${version}`}>
      <p className="pk-note">{REVIEW_STATE[rv.reviewState] ?? rv.reviewState} · checksum {rv.sha256.slice(0, 16)}</p>
      <p className="pk-note">{rv.currentLevel ? `Today Amara loads the ${rv.currentLevel}-level “${rv.name}”.` : `No skill named “${rv.name}” loads today.`}{rv.shadowedByProject ? " A project-level skill with this name takes precedence, so this version can't take effect." : ""}</p>
      <ul className="pk-list" aria-label="Changes against the current skill">
        {rv.diff.map((l, i) => <li key={i}><code>{l.op === "+" ? "+ " : l.op === "-" ? "− " : "  "}{l.text}</code></li>)}
      </ul>
      {msg && <p className="pk-note" role="status">{msg}</p>}
      <div className="pk-actions" role="group" aria-label={`Decide on ${name} v${version}`}>
        {reviewable && !rv.shadowedByProject && <Button size="small" variant="primary" onClick={() => { void act(() => calls.activate(name, version), "Approved and activated. The read-back confirmed it."); }}>Approve and activate…</Button>}
        {rv.reviewState === "pending_review" && <Button size="small" variant="plain" onClick={() => { void act(() => calls.reject(name, version), "Rejected. It stays stored and inactive."); }}>Reject</Button>}
      </div>
      <p className="pk-note">Approving opens a system dialog with the full text. Only that exact text (by checksum) can go live.</p>
    </div>
  );
}

export function SkillReviewPanel({ calls }: { calls: ExecutionCalls }) {
  const [skills, setSkills] = useState<SkillRecord[] | null | "failed">(null);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    calls.skills().then((s) => { if (live) setSkills(s); }, () => { if (live) setSkills("failed"); });
    return () => { live = false; };
  }, [calls, round]);
  return (
    <Card title="Skills" headingLevel={2}>
      <p className="pk-note">Skills Amara writes are stored for your review and never go live on their own.</p>
      {msg && <p className="pk-note" role="status">{msg}</p>}
      {skills === null ? <p className="pk-note">Reading skills…</p> : skills === "failed" ? <p className="pk-note">Skills couldn&apos;t be read.</p> : skills.length === 0 ? <p className="pk-note">No stored skill versions yet.</p> : (
        <ul className="pk-list" aria-label="Skill versions">
          {skills.map((s) => (
            <li key={s.name}>
              <b>{s.name}</b> · {s.activeVersion ? `v${s.activeVersion} active` : "not active"}
              {s.activeVersion !== null && <> <Button size="small" variant="plain" onClick={() => { calls.deactivate(s.name).then(() => { setMsg(`${s.name} switched off. The version stays stored.`); setRound((n) => n + 1); }, (e: unknown) => setMsg(typeof e === "string" ? e : "Nothing changed.")); }}>Switch off…</Button></>}
              <ul className="pk-list" aria-label={`${s.name} versions`}>
                {[...s.versions].reverse().map((v) => {
                  const key = `${s.name}@${v.version}`;
                  return (
                    <li key={key}>
                      v{v.version} · {REVIEW_STATE[SKILL_STATE_TO_REVIEW[v.state] ?? ""] ?? v.state} · {v.source}
                      {" "}<Button size="small" variant="plain" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>{open === key ? "Close" : "Review"}</Button>
                      {open === key && <Review name={s.name} version={v.version} calls={calls} onDone={() => setRound((n) => n + 1)} />}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ActionsAndSkills({ call = realInvoke }: { call?: Invoke }) {
  const calls = useMemo(() => executionCalls(call), [call]);
  return (
    <>
      <ExecutionHistory calls={calls} />
      <SkillReviewPanel calls={calls} />
    </>
  );
}
