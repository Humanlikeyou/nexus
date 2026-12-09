// Deep Timeline (NOOP #575, FullDayChartView): the pure parts of the view, so they can be tested without a
// chart. The read layer (Rust `noop_timeline_series`) picks raw seconds or buckets; this file only lays
// out what it returns: the zoom window, the line, the overlays and the words.
import type { TimelinePoint as BoundPoint, TimelineSeries_Serialize } from "../bindings.gen";

/** A point with a real value (f64 crosses the bridge as `number | null`). `lo`/`hi`: a bucket's spread. */
export type TimelinePoint = { ts: number; value: number; lo?: number; hi?: number };
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const realPoints = (pts: readonly BoundPoint[]): TimelinePoint[] => pts.flatMap((p) => {
  if (!fin(p.value)) return [];
  const out: TimelinePoint = { ts: p.ts, value: p.value };
  if (fin(p.lo) && fin(p.hi)) { out.lo = p.lo; out.hi = p.hi; }
  return [out];
});

export type TimelineMetric = "hr" | "hrv" | "spo2" | "skinTemp" | "respiration" | "motion" | "bandSleepState";

/** NOOP's pill labels (Oura Movement is left out: Amara has no ring). */
export const TIMELINE_METRICS: ReadonlyArray<{ value: TimelineMetric; label: string }> = [
  { value: "hr", label: "Heart Rate" },
  { value: "hrv", label: "Windowed rMSSD" },
  { value: "spo2", label: "SpO₂" },
  { value: "skinTemp", label: "Skin Temp" },
  { value: "respiration", label: "Respiration" },
  { value: "motion", label: "Motion" },
  { value: "bandSleepState", label: "Band Sleep State" },
];

export const DAY_SECONDS = 86_400;
/** The narrowest window the view zooms to (a minute of raw seconds). */
export const MIN_SPAN = 60;
/** A pan reaches the shown day and the two before it (NOOP #986). */
export const PAN_DAYS_BACK = 2;

export type Window = { start: number; end: number };

/** Clamp a window into [lo, hi] keeping its width (shrunk only if wider than the bounds). */
export function clampWindow(w: Window, lo: number, hi: number): Window {
  const span = Math.min(Math.max(MIN_SPAN, w.end - w.start), hi - lo);
  let start = w.start;
  if (start < lo) start = lo;
  if (start + span > hi) start = hi - span;
  return { start: Math.round(start), end: Math.round(start + span) };
}

/** Zoom about an anchor (0–1 across the visible width). factor < 1 zooms in. The full day is the widest view. */
export function zoomWindow(w: Window, factor: number, anchor: number, dayStart: number): Window {
  const dayEnd = dayStart + DAY_SECONDS;
  const span = w.end - w.start;
  const next = Math.min(DAY_SECONDS, Math.max(MIN_SPAN, span * factor));
  const at = w.start + span * Math.min(1, Math.max(0, anchor));
  const start = at - (at - w.start) * (next / span);
  return clampWindow({ start, end: start + next }, dayStart - PAN_DAYS_BACK * DAY_SECONDS, dayEnd);
}

/** Pan by a share of the visible width (positive = later), clamped to the pan bounds. */
export function panWindow(w: Window, share: number, dayStart: number): Window {
  const shift = (w.end - w.start) * share;
  return clampWindow({ start: w.start + shift, end: w.end + shift }, dayStart - PAN_DAYS_BACK * DAY_SECONDS, dayStart + DAY_SECONDS);
}

export const isFullDay = (w: Window, dayStart: number) => w.start === dayStart && w.end === dayStart + DAY_SECONDS;

/** NOOP's resolution line: "Raw · per second", "5-minute average" or "30-second average". */
export function resolutionLabel(s: Pick<TimelineSeries_Serialize, "points" | "isRaw" | "bucketSeconds">): string {
  if (s.points.length === 0) return "—";
  if (s.isRaw) return "Raw · per second";
  const m = Math.floor(s.bucketSeconds / 60);
  return m >= 1 ? `${m}-minute average` : `${s.bucketSeconds}-second average`;
}

const BAND_WORD = ["wake", "still", "asleep", "up"];

/** One value in the metric's units, as NOOP formats it. */
export function formatValue(metric: TimelineMetric, v: number): string {
  if (!Number.isFinite(v)) return "—";
  switch (metric) {
    case "hr": case "hrv": case "respiration": return String(Math.round(v));
    case "skinTemp": return v.toFixed(1);
    case "spo2": case "motion": return v.toFixed(2);
    case "bandSleepState": return BAND_WORD[Math.round(v)] ?? String(Math.round(v));
  }
}

export function withUnit(metric: TimelineMetric, v: number, unit: string): string {
  const text = formatValue(metric, v);
  return unit && metric !== "bandSleepState" ? `${text} ${unit}` : text;
}

export type Stats = { min: number; avg: number; max: number };
export function stats(points: readonly TimelinePoint[]): Stats | null {
  if (points.length === 0) return null;
  let min = Infinity, max = -Infinity, sum = 0;
  for (const p of points) { min = Math.min(min, p.value); max = Math.max(max, p.value); sum += p.value; }
  return { min, avg: sum / points.length, max };
}

/** NOOP valueRange: the data's range with 12% padding (±1 when flat). */
export function valueRange(points: readonly TimelinePoint[], metric: TimelineMetric): [number, number] {
  const s = stats(points);
  if (!s) return metric === "hr" ? [40, 120] : [0, 1];
  // The spread band must fit too, not only the averages.
  let min = s.min, max = s.max;
  for (const p of points) { if (p.lo != null) min = Math.min(min, p.lo); if (p.hi != null) max = Math.max(max, p.hi); }
  if (max <= min) return [min - 1, max + 1];
  const pad = (max - min) * 0.12;
  return [min - pad, max + pad];
}

/**
 * The SVG path for the line, in a width × height box. A gap longer than `gapSeconds` (an off-wrist or
 * unsynced stretch) breaks the line rather than drawing across it. Band Sleep State is stepped.
 */
export function linePath(points: readonly TimelinePoint[], w: Window, range: [number, number], width: number, height: number, gapSeconds: number, stepped = false): string {
  const span = Math.max(1, w.end - w.start);
  const [lo, hi] = range;
  const x = (ts: number) => ((ts - w.start) / span) * width;
  const y = (v: number) => height - ((v - lo) / Math.max(1e-9, hi - lo)) * height;
  let d = "";
  let prev: TimelinePoint | null = null;
  for (const p of points) {
    if (p.ts < w.start - gapSeconds || p.ts > w.end + gapSeconds) { prev = null; continue; }
    const px = x(p.ts).toFixed(2), py = y(p.value).toFixed(2);
    if (!prev || p.ts - prev.ts > gapSeconds) d += `M${px},${py}`;
    else d += stepped ? `H${px}V${py}` : `L${px},${py}`;
    prev = p;
  }
  return d;
}

/** How far apart two points may be before the line breaks: a few buckets, at least two minutes. */
export const gapFor = (s: Pick<TimelineSeries_Serialize, "bucketSeconds" | "hrvWindowSeconds">) =>
  Math.max(120, (s.bucketSeconds || 1) * 3, s.hrvWindowSeconds ?? 0);

/** A span's left and width as percentages of the visible window, or null when it's outside. */
export function spanPct(span: { start: number; end: number }, w: Window): { left: number; width: number } | null {
  const s = Math.max(span.start, w.start), e = Math.min(span.end, w.end);
  if (e <= s) return null;
  const total = w.end - w.start;
  return { left: ((s - w.start) / total) * 100, width: ((e - s) / total) * 100 };
}

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const clockS = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

/** Five axis labels across the window (seconds shown once zoomed under ten minutes). */
export function axisLabels(w: Window): string[] {
  const fmt = w.end - w.start < 600 ? clockS : clock;
  return [0, 0.25, 0.5, 0.75, 1].map((f) => fmt(w.start + (w.end - w.start) * f));
}

export const windowLabel = (w: Window) => `${clock(w.start)}–${clock(w.end)}`;

/** "Today", "Yesterday" or "Mon, Dec 1" for a YYYY-MM-DD day, against the backend's logical today. */
export function dayWord(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === shiftDay(today, -1)) return "Yesterday";
  const d = new Date(`${day}T12:00:00+09:00`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
}

export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// ── Round 8 (Taisun 2026-12-09: "deep timeline should be more advanced and detailed") ──

/** The shaded min–max band behind the line, one closed shape per unbroken run of bucketed points. */
export function bandPath(points: readonly TimelinePoint[], w: Window, range: [number, number], width: number, height: number, gapSeconds: number): string {
  const span = Math.max(1, w.end - w.start);
  const [lo, hi] = range;
  const x = (ts: number) => (((ts - w.start) / span) * width).toFixed(2);
  const y = (v: number) => (height - ((v - lo) / Math.max(1e-9, hi - lo)) * height).toFixed(2);
  const runs: TimelinePoint[][] = [];
  let run: TimelinePoint[] = [];
  let prev: TimelinePoint | null = null;
  for (const p of points) {
    const inView = p.ts >= w.start - gapSeconds && p.ts <= w.end + gapSeconds;
    const banded = p.lo != null && p.hi != null;
    if (!inView || !banded || (prev && p.ts - prev.ts > gapSeconds)) { if (run.length > 1) runs.push(run); run = []; }
    if (inView && banded) run.push(p);
    prev = inView ? p : null;
  }
  if (run.length > 1) runs.push(run);
  return runs.map((r) => `M${r.map((p) => `${x(p.ts)},${y(p.hi!)}`).join("L")}L${[...r].reverse().map((p) => `${x(p.ts)},${y(p.lo!)}`).join("L")}Z`).join("");
}

/** The point nearest `ts`, if one is within `maxGap` seconds (else the pointer is over a gap). */
export function pointAt(points: readonly TimelinePoint[], ts: number, maxGap: number): TimelinePoint | null {
  if (points.length === 0) return null;
  let a = 0, b = points.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (points[m].ts <= ts) a = m; else b = m; }
  const best = Math.abs(points[a].ts - ts) <= Math.abs(points[b].ts - ts) ? points[a] : points[b];
  return Math.abs(best.ts - ts) <= maxGap ? best : null;
}

/** Lowest and highest averaged point, with when. */
export function extremes(points: readonly TimelinePoint[]): { min: TimelinePoint; max: TimelinePoint } | null {
  if (points.length === 0) return null;
  let min = points[0], max = points[0];
  for (const p of points) { if (p.value < min.value) min = p; if (p.value > max.value) max = p; }
  return { min, max };
}

/** Share of the window (0–1) that has a reading: each point covers one bucket (one second when raw). */
export function coverage(points: readonly TimelinePoint[], w: Window, bucketSeconds: number): number {
  const span = Math.max(1, w.end - w.start);
  const each = Math.max(1, bucketSeconds);
  const n = points.filter((p) => p.ts >= w.start - each && p.ts <= w.end).length;
  return Math.min(1, (n * each) / span);
}

/** Quick zooms, as NOOP's chart offers: the whole day down to a minute. */
export const ZOOM_PRESETS: ReadonlyArray<{ label: string; span: number }> = [
  { label: "Day", span: DAY_SECONDS }, { label: "6 h", span: 6 * 3600 }, { label: "1 h", span: 3600 }, { label: "10 min", span: 600 }, { label: "1 min", span: 60 },
];

/** A window of `span` seconds centred on `center`, kept inside the pan bounds. */
export function presetWindow(span: number, center: number, dayStart: number): Window {
  return clampWindow({ start: center - span / 2, end: center + span / 2 }, dayStart - PAN_DAYS_BACK * DAY_SECONDS, dayStart + DAY_SECONDS);
}

/** The window between two pointer shares (0–1) of the current one, for a Shift-drag selection. */
export function selectionWindow(w: Window, a: number, b: number, dayStart: number): Window {
  const lo = Math.max(0, Math.min(a, b)), hi = Math.min(1, Math.max(a, b));
  const span = w.end - w.start;
  return clampWindow({ start: w.start + span * lo, end: w.start + span * hi }, dayStart - PAN_DAYS_BACK * DAY_SECONDS, dayStart + DAY_SECONDS);
}

export type Stage = "awake" | "light" | "deep" | "rem";
export type StageSpan = { start: number; end: number; stage: Stage | string };
export const STAGE_WORD: Record<string, string> = { awake: "Awake", light: "Light", deep: "Deep", rem: "REM" };

/** The sleep stage at `ts`, if any. */
export const stageAt = (segments: readonly StageSpan[], ts: number): string | null => segments.find((s) => ts >= s.start && ts < s.end)?.stage ?? null;

/** Clock with seconds once zoomed under ten minutes. */
export const clockAt = (ts: number, w: Window) => (w.end - w.start < 600 ? clockS(ts) : clock(ts));
