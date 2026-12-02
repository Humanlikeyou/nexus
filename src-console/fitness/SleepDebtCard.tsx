import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { SleepDebtReport_Serialize } from "../bindings.gen";
import { formatMinutes } from "../lib/format";
import { Card, More, StatTile } from "../ui";
import { debtModel } from "./noopMore";

/** Fitness › Sleep: NOOP's sleep debt ledger and sleep consistency, worked out by NOOP's own code inside Amara. */
export function SleepDebtCard() {
  const [r, setR] = useState<SleepDebtReport_Serialize | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => bound.whoopSleepDebt())
      .then((v) => { if (live && v && v.ok) setR(v); }, () => undefined);
    return () => { live = false; };
  }, []);
  const m = r ? debtModel(r) : null;
  if (!m) return null;
  return (
    <Card title="Sleep debt and consistency">
      <div className="fx-tiles">
        <StatTile label="Sleep debt" value={m.debtLabel} />
        <StatTile label="Your sleep need" value={formatMinutes(m.needMin)} />
        <StatTile label="Consistency" value={m.consistencyPct == null ? null : String(m.consistencyPct)} unit="%" />
      </div>
      <p className="fx-muted">{m.summary}</p>
      <More label="Nights in the debt ledger">
        <ol className="fx-timeline">
          {m.nights.map((n) => <li key={n.day}>{n.day}: slept {formatMinutes(n.sleptMin)}, {n.deltaMin >= 0 ? `${formatMinutes(n.deltaMin)} over` : `${formatMinutes(-n.deltaMin)} under`} need</li>)}
        </ol>
      </More>
    </Card>
  );
}
