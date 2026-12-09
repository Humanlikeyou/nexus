// Strap sync indicator (Taisun 2026-12-09: "a syncing indicator similar to NOOP"). Modelled on NOOP's
// ChargeSyncIndicator: at rest a small ring whose arc is the strap's battery with the % inside (a bolt while
// charging); while history comes in the ring turns into a spinner with the chunk count inside and a
// "Syncing" label beside it. Pure: the view only draws this.
import type { WhoopSyncStatus_Serialize } from "../bindings.gen";

export type StoreBattery = { soc: number | null; charging: boolean | null; ts: number } | null;

export type SyncView = {
  /** syncing: spinner · battery: arc = charge · pending: dim ring with an ellipsis · offline: dim ring. */
  kind: "syncing" | "battery" | "pending" | "offline";
  /** Arc length, 0–1 (battery share; the spinner draws its own). */
  arc: number;
  /** Text inside the ring: battery %, chunk count, "…" or "". */
  center: string;
  charging: boolean;
  /** The label beside the ring, when there is something to say. */
  label: string | null;
  tone: "accent" | "copper" | "danger" | "off";
  /** Full sentence for the tooltip and screen readers. */
  title: string;
};

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const ago = (ts: number, now: number) => {
  const m = Math.max(0, Math.round((now - ts) / 60));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `at ${clock(ts)}`;
};
/** A battery reading this old is not shown as current. */
export const BATTERY_STALE_S = 6 * 3600;

function batteryOf(s: WhoopSyncStatus_Serialize | null, store: StoreBattery, now: number): { pct: number; charging: boolean; at: number | null } | null {
  if (s?.batteryPct != null && Number.isFinite(s.batteryPct)) return { pct: s.batteryPct, charging: store?.charging === true && now - store.ts < 900, at: null };
  if (store?.soc != null && Number.isFinite(store.soc) && now - store.ts < BATTERY_STALE_S) return { pct: store.soc, charging: store.charging === true, at: store.ts };
  return null;
}

/**
 * `s`: Amara's strap status. `store`: the newest battery row in Amara's store. `catchingUp`: Amara is bringing
 * NOOP's newest rows over right now (NOOP owns the strap); `caughtUpAt`: when that last added rows.
 */
export function syncView(s: WhoopSyncStatus_Serialize | null, store: StoreBattery, now: number, catchingUp = false, caughtUpAt: number | null = null): SyncView {
  const b = batteryOf(s, store, now);
  const battery = (label: string | null, title: string, tone: SyncView["tone"] = "accent"): SyncView =>
    b ? { kind: "battery", arc: Math.max(0.02, Math.min(1, b.pct / 100)), center: String(Math.round(b.pct)), charging: b.charging, label, tone: b.pct <= 15 && !b.charging ? "danger" : tone, title: `${title} Battery ${Math.round(b.pct)}%${b.charging ? ", charging" : ""}${b.at ? ` (${ago(b.at, now)})` : ""}.` }
      : { kind: "offline", arc: 0, center: "…", charging: false, label, tone: "off", title: `${title} Battery not known yet.` };
  if (!s) return { kind: "offline", arc: 0, center: "…", charging: false, label: null, tone: "off", title: "Strap status is loading." };

  if (!s.amaraOwns) {
    if (catchingUp) return { kind: "syncing", arc: 0.3, center: "", charging: false, label: "Syncing", tone: "accent", title: "Bringing NOOP's newest readings into Amara." };
    const last = caughtUpAt ? ` Amara last brought NOOP's data over ${ago(caughtUpAt, now)}.` : "";
    return battery("NOOP", `NOOP syncs the strap; Amara reads NOOP's data.${last}`, "off");
  }
  const lastSync = s.lastSyncAt ? ` Last sync ${ago(s.lastSyncAt, now)}.` : "";
  switch (s.state) {
    case "syncing":
      return { kind: "syncing", arc: 0.3, center: s.chunksThisSession > 0 ? String(s.chunksThisSession) : "", charging: false, label: "Syncing", tone: "accent", title: `Syncing the strap's history${s.chunksThisSession > 0 ? `: ${s.chunksThisSession} ${s.chunksThisSession === 1 ? "chunk" : "chunks"} so far` : ""}.` };
    case "connecting":
      return { kind: "pending", arc: 0, center: "…", charging: false, label: "Connecting", tone: "off", title: `Connecting to the strap.${lastSync}` };
    case "scanning":
      return { kind: "pending", arc: 0, center: "…", charging: false, label: "Looking for strap", tone: "off", title: `Looking for the strap over Bluetooth.${lastSync}` };
    case "live":
      return battery(null, `Connected${s.liveBpm != null ? ` · ${s.liveBpm} bpm` : ""}.${lastSync}`);
    case "waiting":
      return battery("Not in range", `The strap isn't in range; Amara keeps trying.${lastSync}`, "copper");
    case "error":
      return { ...battery("Sync error", `${s.reason ?? "The strap sync stopped."}${lastSync}`, "danger"), tone: "danger" };
    default: // blocked | off
      return { ...battery(s.noopRunning !== "no" ? "Quit NOOP" : "Sync off", `${s.reason ?? "Amara's strap sync is off."}${lastSync}`, "copper"), tone: "copper" };
  }
}

/** How often to ask for the strap status: fast while something is moving, slow at rest. */
export const pollMs = (v: SyncView) => (v.kind === "syncing" || v.kind === "pending" ? 2_000 : 10_000);
