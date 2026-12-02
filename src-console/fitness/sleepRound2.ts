import type { HrPoint, SleepWindow } from "../bindings.gen";

/**
 * design-1202 round 2: the sleep-stage chart's heart-rate overlay and the bedtime-to-wake consistency bars.
 * Pure models; the data is the health store's own (noop_workout_hr over the night, noop_sleep_windows).
 */
export type HrOverlay = { points: string; lo: number; hi: number; avg: number; n: number };

/** Heart rate across the night as an SVG polyline in the hypnogram's 0–100 × 0–height box. Null under 2 readings. */
export function hrOverlay(hr: readonly HrPoint[], startSec: number, endSec: number, height: number): HrOverlay | null {
  const span = endSec - startSec;
  const pts = hr.filter((p): p is { ts: number; bpm: number } => p.bpm != null && Number.isFinite(p.bpm) && p.ts >= startSec && p.ts <= endSec);
  if (span <= 0 || pts.length < 2) return null;
  const bpms = pts.map((p) => p.bpm);
  const lo = Math.min(...bpms); const hi = Math.max(...bpms);
  const pad = 4; const range = Math.max(1, hi - lo);
  const points = pts.map((p) => `${(((p.ts - startSec) / span) * 100).toFixed(2)},${(pad + (1 - (p.bpm - lo) / range) * (height - 2 * pad)).toFixed(1)}`).join(" ");
  return { points, lo: Math.round(lo), hi: Math.round(hi), avg: Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length), n: pts.length };
}

const DAY = 86_400;
/** Minutes after 18:00 JST on the evening before the wake day: 0 = 18:00, 360 = midnight, 720 = 06:00. */
export const AXIS_MIN = 24 * 60;
const evening = (day: string) => Date.parse(`${day}T00:00:00+09:00`) / 1000 - 6 * 3600;
const clockAt = (min: number) => { const m = ((Math.round(min) + 18 * 60) % (24 * 60) + 24 * 60) % (24 * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export type ConsistencyBar = { day: string; label: string; bedMin: number; wakeMin: number; bed: string; wake: string };
export type ConsistencyModel = { bars: ConsistencyBar[]; usualBed: string | null; usualWake: string | null; usualBedMin: number | null; usualWakeMin: number | null; bedSpreadMin: number | null; wakeSpreadMin: number | null };

/** One bar per night from the main sleep's start to its end, on an 18:00 → 18:00 axis. The usual bed and wake
 *  are medians and the spread is the median distance from them, both only from 3 nights up. */
export function consistencyModel(windows: readonly SleepWindow[], nights = 14): ConsistencyModel {
  const bars = windows.slice(-nights).flatMap((w) => {
    const ref = evening(w.day);
    if (!Number.isFinite(ref) || w.endTs <= w.startTs || w.endTs - w.startTs > DAY) return [];
    const bedMin = Math.max(0, (w.startTs - ref) / 60); const wakeMin = Math.min(AXIS_MIN, (w.endTs - ref) / 60);
    if (wakeMin <= bedMin) return [];
    const label = new Date((Date.parse(`${w.day}T00:00:00Z`))).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    return [{ day: w.day, label, bedMin, wakeMin, bed: clockAt(bedMin), wake: clockAt(wakeMin) }];
  });
  if (bars.length < 3) return { bars, usualBed: null, usualWake: null, usualBedMin: null, usualWakeMin: null, bedSpreadMin: null, wakeSpreadMin: null };
  const ub = median(bars.map((b) => b.bedMin)); const uw = median(bars.map((b) => b.wakeMin));
  return {
    bars, usualBedMin: ub, usualWakeMin: uw, usualBed: clockAt(ub), usualWake: clockAt(uw),
    bedSpreadMin: Math.round(median(bars.map((b) => Math.abs(b.bedMin - ub)))), wakeSpreadMin: Math.round(median(bars.map((b) => Math.abs(b.wakeMin - uw)))),
  };
}
