import { Watch } from "lucide-react";
import { Card } from "../ui";
import { DeviceCard, type DeviceTone } from "../settings/DeviceCard";
import { useLoad } from "./noopData";
import { loadStrap, syncLabel, type WhoopSyncStatus } from "./noopMore";
import { PanelState } from "./PanelState";

const when = (ts: number | null | undefined) => (ts == null ? "Not yet" : new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

/** Live link: green. NOOP owns it, or Amara is waiting or paused: amber. Off: grey. */
export function strapTone(s: Pick<WhoopSyncStatus, "state" | "amaraOwns">): DeviceTone {
  if (s.amaraOwns && (s.state === "live" || s.state === "syncing")) return "ok";
  if (s.state === "off" && s.amaraOwns) return "off";
  return "wait";
}

/** The second line under the strap's name: what it is and who has it. */
export function strapKind(s: Pick<WhoopSyncStatus, "firmware" | "amaraOwns">): string {
  return `${s.firmware ? `WHOOP · firmware ${s.firmware}` : "WHOOP strap"} · ${s.amaraOwns ? "Amara owns it" : "NOOP owns it"}`;
}

/**
 * Settings › Health data › Devices › the WHOOP strap (modern pass, decision 0073; was the "Strap" card): who syncs it,
 * battery, last sync, live heart rate and 14 days of battery, as a device card. Owner switching stays in
 * "Your WHOOP data in Amara" below, so it appears once.
 */
export function StrapPanel() {
  const [load, retry] = useLoad(loadStrap, "strap");
  if (load.state !== "live") return <div className="fx" data-tab="strap"><Card title="WHOOP strap"><PanelState load={load} what="strap status" emptyHint="" onRetry={retry} /></Card></div>;
  const { battery, sync } = load.value;
  const last = battery[battery.length - 1];
  const pct = sync.batteryPct ?? last?.soc ?? null;
  const pts = battery.filter((b) => typeof b.soc === "number");
  const t0 = pts[0]?.ts ?? 0;
  const t1 = pts[pts.length - 1]?.ts ?? 1;
  const path = pts.map((b, i) => `${i ? "L" : "M"}${(((b.ts - t0) / Math.max(1, t1 - t0)) * 300).toFixed(1)},${(60 - ((b.soc as number) / 100) * 60).toFixed(1)}`).join(" ");
  return (
    <div className="fx" data-tab="strap">
      <DeviceCard id="device-whoop" icon={Watch} name={sync.strapName ?? "WHOOP strap"} kind={strapKind(sync)} status={syncLabel(sync)} tone={strapTone(sync)}
        figures={[
          { label: "Battery", value: pct == null ? "Unknown" : `${Math.round(pct)}%` },
          { label: "Last sync", value: when(sync.lastSyncAt) },
          { label: "Live heart rate", value: sync.liveBpm != null ? `${sync.liveBpm} bpm` : "—" },
        ]}>
        {sync.reason && <p className="fx-muted">{sync.reason}</p>}
        {pts.length > 1 && (
          <figure className="fx-battery" aria-label={`Battery over the last 14 days, now ${pct == null ? "unknown" : Math.round(pct) + "%"}`}>
            <svg viewBox="0 0 300 60" width="100%" height="80" role="img" aria-hidden="true" preserveAspectRatio="none">
              <path d={path} fill="none" stroke="var(--data-recovery, currentColor)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
            <figcaption className="fx-muted">Battery, last 14 days</figcaption>
          </figure>
        )}
      </DeviceCard>
    </div>
  );
}
