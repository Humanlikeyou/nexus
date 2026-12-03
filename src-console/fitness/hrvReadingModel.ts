// Fitness › Body › Health monitor › HRV reading: NOOP's "Take an HRV reading", from stored beats only. Pure parts:
// the window over the newest stored beats, the figures, and the countdown. Nothing here opens Bluetooth or streams.
import type { RrRecent_Serialize, SessionHrv_Serialize } from "../bindings.gen";

export const READING_SECONDS = 60;

/** The newest stored stretch (`noop_rr_recent`) as an RFC 3339 window for `noop_session_hrv`, or null under two beats. */
export function newestWindow(r: RrRecent_Serialize | null): { start: string; end: string; endTs: number } | null {
  const b = r?.beats ?? [];
  if (b.length < 2) return null;
  const s = b[0].ts, e = b[b.length - 1].ts;
  return e > s ? { start: new Date(s * 1000).toISOString(), end: new Date(e * 1000).toISOString(), endTs: e } : null;
}

export type Figure = { label: string; value: string };

/** RMSSD, mean RR with its heart rate, clean beats and coverage; dashes for anything the score didn't give. */
export function readingFigures(h: SessionHrv_Serialize): Figure[] {
  const mean = h.meanRrMs != null && h.meanRrMs > 0 ? h.meanRrMs : null;
  return [
    { label: "RMSSD", value: h.rmssdMs != null ? `${Math.round(h.rmssdMs)} ms` : "—" },
    { label: "Mean RR", value: mean != null ? `${Math.round(mean)} ms · ${Math.round(60_000 / mean)} bpm` : "—" },
    { label: "Clean beats", value: h.beats.toLocaleString("en-US") },
    { label: "Coverage", value: h.coveragePct != null ? `${Math.round(h.coveragePct)}%` : "—" },
  ];
}

export const isReading = (h: SessionHrv_Serialize | null) => h?.state === "available" && h.rmssdMs != null;

/** "45 s left" while the minute runs. */
export function countdown(startMs: number, nowMs: number, total = READING_SECONDS): { left: number; done: boolean; fraction: number } {
  const elapsed = Math.max(0, (nowMs - startMs) / 1000);
  const left = Math.max(0, Math.ceil(total - elapsed));
  return { left, done: elapsed >= total, fraction: Math.min(1, elapsed / total) };
}

export const jstClock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

/** NOOP's spot-reading caveat, for Amara (stored beats; the live stream waits for the takeover). */
export const READING_NOTE = "A seated reading over one still minute, not your overnight HRV. Sit still at a consistent time of day for numbers you can compare; only a reading with at least 20 clean beats is shown. While NOOP owns the strap, beats reach Amara only when NOOP syncs, so a minute that hasn't synced yet can't be scored.";

/** Live mode (decision 0070): the strap's beat stream is held on a little longer than the minute, then stopped. */
export const LIVE_LEASE_SECONDS = READING_SECONDS + 15;
export const LIVE_READING_NOTE = "A seated reading over one still minute, not your overnight HRV, taken live from your strap's beat-to-beat stream and scored with the same rules as stored beats. Sit still at a consistent time of day for numbers you can compare; only a reading with at least 20 clean beats is shown.";
/** The strap streamed heart rate but no R-R during the minute: say so rather than score nothing. */
export const NO_LIVE_RR = "Your strap sent heart rate but no beat-to-beat intervals during that minute, so no HRV reading was taken. Check the strap is snug on your wrist and try again.";

/** Beats that arrived live during the reading, from the sync status counter before and after. */
export function liveBeatsDuring(before: number | null | undefined, after: number | null | undefined): number {
  const a = typeof before === "number" ? before : 0, b = typeof after === "number" ? after : 0;
  return b >= a ? b - a : b; // the counter restarts on a reconnect
}
