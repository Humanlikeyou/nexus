// Settings › Health data › Checks › Test Centre › Strap tests (NOOP #58). Read-only checks that talk to the strap:
// its name, firmware and clock, battery and history sync from the session, and about 10 seconds of live heart
// rate. They run only when Amara owns the strap and is connected (decision 0070), and only when you press the
// button. Nothing on the strap is changed; no buzz, no rename, no writes.
import { FlaskConical } from "lucide-react";
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { CheckResult, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button } from "../ui";
import { strapConnected } from "./strapDevice";

export type StrapTestState = "notOwned" | "notConnected" | "ready";

export function strapTestState(s: Pick<WhoopSyncStatus_Serialize, "enabled" | "amaraOwns" | "state"> | null | undefined): StrapTestState {
  if (!s || !s.enabled || !s.amaraOwns) return "notOwned";
  return strapConnected(s) ? "ready" : "notConnected";
}

export const STRAP_TESTS_WAIT = "Strap tests wait until Amara owns the strap.";
export const STRAP_TESTS_CONNECT = "Strap tests need Amara connected to the strap. Use Connect now on Fitness › Body › Live, then come back.";
export const STRAP_TESTS_ABOUT = "Asks the strap for its name, firmware and clock, checks battery and history sync, and turns on live heart rate for about 10 seconds. Read-only: nothing on the strap is changed.";

export function StrapTests() {
  const [sync, setSync] = useState<WhoopSyncStatus_Serialize | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [rows, setRows] = useState<CheckResult[]>([]);
  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => bound.whoopSyncStatus()).then((s) => { if (on) setSync(s); }, () => undefined);
    return () => { on = false; };
  }, []);
  const state = strapTestState(sync);

  const run = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await bound.whoopStrap({ kind: "selfTest" });
      setRows(r.checks); setMsg(r.message);
    } catch (e) {
      setRows([]);
      setMsg(friendlyError(e, "The strap tests couldn't run. Check the strap is on your wrist and nearby, then try again.", "strap tests"));
    } finally { setBusy(false); }
  };

  return (
    <section aria-label="Strap tests">
      <div className="fx-item__head">
        <h3 className="fx-item__title">Strap tests</h3>
        <Button variant="secondary" size="small" disabled={state !== "ready"} loading={busy} onClick={() => { void run(); }}>Run strap tests</Button>
      </div>
      <p className="fx-muted">{state === "notOwned" ? STRAP_TESTS_WAIT : state === "notConnected" ? STRAP_TESTS_CONNECT : STRAP_TESTS_ABOUT}</p>
      {msg && <p role="status" className="fx-muted">{msg}</p>}
      {rows.length > 0 && <ul className="fx-list" aria-label="Strap test results">{rows.map((r) => <li key={r.name} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title"><FlaskConical aria-hidden="true" size={14} /> {r.name}</h3><span className="fx-item__when">{r.ok ? "OK" : "Check"} · {r.detail}</span></div></li>)}</ul>}
    </section>
  );
}
