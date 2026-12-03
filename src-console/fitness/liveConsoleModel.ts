// Fitness › Body › Live (NOOP's Live Body Console, read-only first): the pure parts, so every state can be
// tested from fixtures. Nothing here starts Bluetooth, takes the strap or writes anything.
import type { RrRecent_Serialize, RrStatus_Serialize } from "../bindings.gen";
import type { HeartTraceView } from "../hooks/useLiveHeartRate";
import { syncLabel, type WhoopSyncStatus } from "./noopMore";
import { tachogram, type Tachogram } from "./rhythmModel";

export type LiveInputs = {
  heart: HeartTraceView | null;
  sync: WhoopSyncStatus | null;
  rrStatus: RrStatus_Serialize | null;
  rrRecent: RrRecent_Serialize | null;
  /** Unix seconds. */
  now: number;
};

export type LiveView = {
  /** True while a live reading is current (the backend drops samples older than 2 minutes, as on Home). */
  live: boolean;
  bpm: number | null;
  /** "Live · 12 s ago" or "No live reading". */
  heartLine: string;
  connection: string;
  battery: string;
  lastSync: string;
  /** The plain sentence while NOOP still owns the strap; null once Amara owns it. */
  owner: string | null;
  beats24h: string;
  newestBeat: string;
  rmssd: string;
  tacho: Tachogram | null;
};

const jstClock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const jstStamp = (ts: number) => new Date(ts * 1000).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST";

/** "12 s ago", "3 min ago", "2 h ago" or a JST time for older. */
export function ago(ts: number, now: number): string {
  const s = Math.max(0, Math.round(now - ts));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return jstStamp(ts);
}

export const OWNER_SENTENCE = "NOOP still owns the strap, so live streaming and session controls stay off here until Amara owns it. What you see is read from the health store.";

export function liveView({ heart, sync, rrStatus, rrRecent, now }: LiveInputs): LiveView {
  const live = heart != null && Number.isFinite(heart.bpm) && heart.bpm > 0;
  const newestRr = rrStatus?.newestRrAt ? Math.floor(Date.parse(rrStatus.newestRrAt) / 1000) : null;
  return {
    live,
    bpm: live ? Math.round(heart.bpm) : null,
    heartLine: live ? `Live · ${ago(heart.at, now)}` : "No live reading",
    connection: sync ? (sync.state === "error" ? "Strap sync hit an error" : syncLabel(sync)) : "Unknown",
    battery: sync?.batteryPct != null && Number.isFinite(sync.batteryPct) ? `${Math.round(sync.batteryPct)}%` : "—",
    lastSync: sync?.lastSyncAt != null ? `${jstClock(sync.lastSyncAt)} · ${ago(sync.lastSyncAt, now)}` : "—",
    owner: sync?.amaraOwns ? null : OWNER_SENTENCE,
    beats24h: rrStatus ? rrStatus.beatsLast24h.toLocaleString("en-US") : "—",
    newestBeat: newestRr != null && Number.isFinite(newestRr) ? ago(newestRr, now) : "—",
    rmssd: rrRecent?.rmssdMs != null ? `${Math.round(rrRecent.rmssdMs)} ms` : "—",
    tacho: rrRecent ? tachogram(rrRecent.beats) : null,
  };
}
