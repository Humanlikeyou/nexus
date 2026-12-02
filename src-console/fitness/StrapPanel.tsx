import { Card, Figure, Figures } from "../ui";
import { useLoad } from "./noopData";
import { loadStrap, syncLabel } from "./noopMore";
import { PanelState } from "./PanelState";

const when = (ts: number | null | undefined) => (ts == null ? "Not yet" : new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

/** Fitness › Strap (NOOP Live / battery / sync): connection state, live heart rate and 14 days of battery. */
export function StrapPanel() {
  const [load, retry] = useLoad(loadStrap, "strap");
  if (load.state !== "live") return <div className="fx" data-tab="strap"><Card title="Strap"><PanelState load={load} what="strap status" emptyHint="" onRetry={retry} /></Card></div>;
  const { battery, sync } = load.value;
  const last = battery[battery.length - 1];
  const pct = sync.batteryPct ?? last?.soc ?? null;
  const pts = battery.filter((b) => typeof b.soc === "number");
  const t0 = pts[0]?.ts ?? 0;
  const t1 = pts[pts.length - 1]?.ts ?? 1;
  const path = pts.map((b, i) => `${i ? "L" : "M"}${(((b.ts - t0) / Math.max(1, t1 - t0)) * 300).toFixed(1)},${(60 - ((b.soc as number) / 100) * 60).toFixed(1)}`).join(" ");
  return (
    <div className="fx" data-tab="strap">
      <Card title="Strap">
        <Figures className="fx-figures">
          <Figure label="Connection" value={syncLabel(sync)} />
          <Figure label="Battery" value={pct == null ? "Unknown" : `${Math.round(pct)}%`} />
          <Figure label="Last sync" value={when(sync.lastSyncAt)} />
          {sync.liveBpm != null && <Figure label="Live heart rate" value={`${sync.liveBpm} bpm`} />}
        </Figures>
        {sync.reason && <p className="fx-muted">{sync.reason}</p>}
        {pts.length > 1 && (
          <figure className="fx-battery" aria-label={`Battery over the last 14 days, now ${pct == null ? "unknown" : Math.round(pct) + "%"}`}>
            <svg viewBox="0 0 300 60" width="100%" height="80" role="img" aria-hidden="true" preserveAspectRatio="none">
              <path d={path} fill="none" stroke="var(--data-recovery, currentColor)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
            <figcaption className="fx-muted">Battery, last 14 days</figcaption>
          </figure>
        )}
      </Card>
    </div>
  );
}
