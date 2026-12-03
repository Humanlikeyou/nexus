// Deep Timeline (NOOP #575, FullDayChartView): the pure parts of the view, so they can be tested without a
// chart. The read layer (Rust `noop_timeline_series`) picks raw seconds or buckets; this file only lays
// out what it returns: the zoom window, the line, the overlays and the words.
import type { TimelinePoint as BoundPoint, TimelineSeries_Serialize } from "../bindings.gen";

/** A point with a real value (f64 crosses the bridge as `number | null`). */
export type TimelinePoint = { ts: number; value: number };
export const realPoints = (pts: readonly BoundPoint[]): TimelinePoint[] => pts.flatMap((p) => (p.value != null && Number.isFinite(p.value) ? [{ ts: p.ts, value: p.value }] : []));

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
  if (s.max <= s.min) return [s.min - 1, s.max + 1];
  const pad = (s.max - s.min) * 0.12;
  return [s.min - pad, s.max + pad];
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
