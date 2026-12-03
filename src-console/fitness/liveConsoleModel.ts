// Fitness › Body › Live (NOOP's Live Body Console): the pure parts, so every state can be tested from fixtures.
// The interactive half (decision 0070: connect, live stream, signal trust) is driven from LiveConsole.tsx.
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

/** Where the heart-rate trace comes from: NOOP's store until Amara owns the strap. */
export const heartSource = (sync: WhoopSyncStatus | null) => (sync?.amaraOwns ? "The last 89 seconds, from your strap." : "The last 89 seconds, from the strap through NOOP.");

// ── Signal trust while streaming (decision 0070) ──

export type Trust = { level: "good" | "fair" | "poor" | "none"; label: string; detail: string };
type TrustInputs = Pick<WhoopSyncStatus, "liveUntil" | "liveAt" | "liveBpm" | "liveRrMs" | "liveRrAt">;

const HR_FRESH_S = 5;
const RR_FRESH_S = 10;

/**
 * How far to trust the live signal right now, in plain words: is heart rate arriving, are beat-to-beat intervals
 * arriving, do the two agree (60 000 / mean R-R against the strap's bpm), and how many successive intervals jump
 * more than 20% (the Malik rule the HRV scores use). Never a diagnosis; it only says whether to keep still.
 */
export function signalTrust(s: TrustInputs | null, now: number): Trust {
  if (!s || s.liveUntil == null) return { level: "none", label: "Not streaming", detail: "Start the live stream to check the signal." };
  if (s.liveAt == null || now - s.liveAt > HR_FRESH_S || s.liveBpm == null) {
    return { level: "poor", label: "No signal", detail: "No heart rate from the strap in the last few seconds. Check it's snug on your wrist and nearby." };
  }
  const rr = s.liveRrMs ?? [];
  if (s.liveRrAt == null || now - s.liveRrAt > RR_FRESH_S || rr.length < 3) {
    return { level: "fair", label: "Heart rate only", detail: "Heart rate is arriving but no beat-to-beat intervals, so HRV can't be read right now." };
  }
  const plausible = rr.every((v) => v >= 300 && v <= 2000);
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const diff = Math.abs(60_000 / mean - s.liveBpm) / s.liveBpm;
  let jumps = 0;
  for (let i = 1; i < rr.length; i++) if (Math.abs(rr[i] - rr[i - 1]) > 0.2 * rr[i - 1]) jumps++;
  const jumpShare = jumps / (rr.length - 1);
  if (plausible && diff <= 0.15 && jumpShare <= 0.2) return { level: "good", label: "Steady", detail: "Heart rate and beat timing agree. Good for a seated HRV reading." };
  if (plausible && diff <= 0.25 && jumpShare <= 0.35) return { level: "fair", label: "Some noise", detail: "Usable, with some noise. Keep still for HRV." };
  return { level: "poor", label: "Noisy", detail: "Heart rate and beat timing disagree, usually movement or a loose strap. Keep still and snug the strap." };
}

/** The live stream lease (seconds) the console asks for, and how often it renews it while open. */
export const LIVE_LEASE_S = 120;
export const LIVE_RENEW_MS = 60_000;
