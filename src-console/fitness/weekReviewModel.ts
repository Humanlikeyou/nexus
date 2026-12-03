// Fitness › Insights › Week in review (NOOP WeeklyDigestView + WeeklyDigestEngine): this Monday–Sunday (JST)
// read in one glance, from the daily series Trends already loads. A port of NOOP's engine: per-metric week mean,
// week over week, a 4-week baseline, the Effort-vs-Recovery balance and 1–2 plain focal lines.
// Amara substitution: NOOP's "Rest" (a sleep-performance score Amara doesn't store) is Sleep, time asleep in
// minutes, with a typical spread of 30 minutes. Everything else uses NOOP's numbers.
import type { NoopMetricKey, NoopMetricPoint } from "../types";
import type { TrendsData } from "./noopData";

export type WeekMetric = "recovery" | "strain" | "sleep" | "rhr" | "hrv";

type Def = { key: NoopMetricKey; label: string; unit: string; higherIsBetter: boolean; spread: number; zeroIsMissing: boolean };
/** Score row first (Recovery, Effort, Sleep), then the secondary signals (HRV, Resting HR). */
export const WEEK_METRICS: Record<WeekMetric, Def> = {
  recovery: { key: "recovery", label: "Recovery", unit: "%", higherIsBetter: true, spread: 12, zeroIsMissing: false },
  strain: { key: "strain", label: "Effort", unit: "", higherIsBetter: true, spread: 12, zeroIsMissing: false },
  sleep: { key: "sleep_total_min", label: "Sleep", unit: "min", higherIsBetter: true, spread: 30, zeroIsMissing: true },
  hrv: { key: "hrv", label: "HRV", unit: "ms", higherIsBetter: true, spread: 8, zeroIsMissing: true },
  rhr: { key: "rhr", label: "Resting HR", unit: "bpm", higherIsBetter: false, spread: 4, zeroIsMissing: true },
};
export const SCORE_ORDER: WeekMetric[] = ["recovery", "strain", "sleep"];
export const SIGNAL_ORDER: WeekMetric[] = ["hrv", "rhr"];
const ORDER: WeekMetric[] = ["recovery", "strain", "sleep", "rhr", "hrv"];

export const BASELINE_WEEKS = 4;
export const MIN_DAYS_FOR_FOCUS = 3;
const FOCUS_THRESHOLD = 0.5;
const BALANCE_BAND = 10;
const STEADY_SLEEP_SD_MIN = 30;

// ── Week math on "YYYY-MM-DD" strings (UTC arithmetic, so no time zone can shift a day) ──
export function addDays(day: string, n: number): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(t) ? day : new Date(t + n * 864e5).toISOString().slice(0, 10);
}
/** The Monday of the week holding `day`. */
export function mondayOf(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(t)) return day;
  const since = (new Date(t).getUTCDay() + 6) % 7;
  return addDays(day, -since);
}

export type Stat = { mean: number; n: number; sd: number; min: number; max: number };
export function stat(v: readonly number[]): Stat {
  const n = v.length;
  if (!n) return { mean: 0, n: 0, sd: 0, min: 0, max: 0 };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n >= 2 ? Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, n, sd, min: Math.min(...v), max: Math.max(...v) };
}

export type MetricWeek = {
  metric: WeekMetric;
  label: string;
  unit: string;
  thisWeek: Stat;
  lastWeek: Stat;
  /** Mon..Sun values (null where there's no reading), for the sparkline. */
  days: Array<number | null>;
  delta: number | null;
  pct: number | null;
  /** 1 good, -1 worth a look, 0 flat or not comparable. */
  goodness: -1 | 0 | 1;
  baselineMean: number | null;
  vsBaseline: number | null;
  rough: boolean;
  move: number;
};

export type Balance = "overreaching" | "balanced" | "underloaded" | "insufficient";
export const BALANCE_SENTENCE: Record<Balance, string> = {
  overreaching: "Your Effort outpaced your Recovery this week: you leaned into the red. Watch for a recovery dip.",
  balanced: "Effort and Recovery tracked together this week: a sustainable load.",
  underloaded: "You carried more Recovery than you spent this week: there's room to push if you want it.",
  insufficient: "Not enough Effort and Recovery days this week to read your balance.",
};

export type WeekReview = {
  weekStart: string;
  weekEnd: string;
  daysWithData: number;
  metrics: Record<WeekMetric, MetricWeek>;
  balance: Balance;
  focal: string[];
  empty: boolean;
};

function series(data: TrendsData | null, def: Def): Map<string, number> {
  const r = data?.[def.key];
  const out = new Map<string, number>();
  if (!r || r.status !== "ready") return out;
  for (const p of r.points as NoopMetricPoint[]) {
    if (p.value == null || !Number.isFinite(p.value) || (def.zeroIsMissing && p.value === 0)) continue;
    out.set(p.day, p.value);
  }
  return out;
}
const inRange = (s: Map<string, number>, a: string, b: string) => [...s.entries()].filter(([d]) => d >= a && d <= b).sort(([x], [y]) => x.localeCompare(y));

const r0 = (x: number) => Math.round(x);
const r1 = (x: number) => Math.round(x * 10) / 10;
/** Sleep shows as hours and minutes; the others as numbers with their unit. */
export function fmt(metric: WeekMetric, v: number): string {
  if (metric === "sleep") { const m = Math.max(0, Math.round(v)); return `${Math.floor(m / 60)}h ${m % 60}m`; }
  const u = WEEK_METRICS[metric].unit;
  return `${r0(v)}${u === "%" ? "%" : u ? ` ${u}` : ""}`;
}

function moverSentence(m: MetricWeek): string {
  const d = m.delta ?? 0;
  const dir = d > 0 ? "up" : d < 0 ? "down" : "flat";
  const mag = m.pct != null && Math.abs(m.pct) >= 1 ? `${r0(Math.abs(m.pct))}%` : m.metric === "sleep" ? fmt("sleep", Math.abs(d)) : `${r1(Math.abs(d))}${m.unit && m.unit !== "%" ? ` ${m.unit}` : " pts"}`;
  const frame = m.goodness === 1 ? ", a good sign" : m.goodness === -1 ? ", worth a look" : "";
  return `${m.label} is ${dir} ${mag} week over week (avg ${fmt(m.metric, m.thisWeek.mean)} vs ${fmt(m.metric, m.lastWeek.mean)})${frame}.`;
}

/** NOOP WeeklyDigestEngine.build over Amara's daily series, anchored on `today` (a JST day). */
export function weekReview(data: TrendsData | null, today: string): WeekReview {
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const lastMon = addDays(monday, -7), lastSun = addDays(monday, -1);
  const baseEnd = addDays(lastMon, -1), baseStart = addDays(lastMon, -7 * BASELINE_WEEKS);
  const seen = new Set<string>();
  const metrics = {} as Record<WeekMetric, MetricWeek>;
  for (const k of ORDER) {
    const def = WEEK_METRICS[k];
    const s = series(data, def);
    const thisE = inRange(s, monday, sunday);
    thisE.forEach(([d]) => seen.add(d));
    const cur = stat(thisE.map(([, v]) => v));
    const prev = stat(inRange(s, lastMon, lastSun).map(([, v]) => v));
    const base = inRange(s, baseStart, baseEnd).map(([, v]) => v);
    const comparable = cur.n > 0 && prev.n > 0;
    const delta = comparable ? cur.mean - prev.mean : null;
    const pct = comparable && prev.mean !== 0 ? ((cur.mean - prev.mean) / Math.abs(prev.mean)) * 100 : null;
    const dir = delta == null || delta === 0 ? 0 : delta > 0 ? 1 : -1;
    const baselineMean = base.length ? base.reduce((a, b) => a + b, 0) / base.length : null;
    const byDay = new Map(thisE);
    metrics[k] = {
      metric: k, label: def.label, unit: def.unit, thisWeek: cur, lastWeek: prev,
      days: Array.from({ length: 7 }, (_, i) => byDay.get(addDays(monday, i)) ?? null),
      delta, pct, goodness: dir === 0 ? 0 : (dir > 0) === def.higherIsBetter ? 1 : -1,
      baselineMean, vsBaseline: baselineMean != null && cur.n > 0 ? cur.mean - baselineMean : null,
      rough: comparable && (cur.n < MIN_DAYS_FOR_FOCUS || prev.n < MIN_DAYS_FOR_FOCUS),
      move: comparable ? (delta ?? 0) / def.spread : 0,
    };
  }
  const e = metrics.strain.thisWeek, c = metrics.recovery.thisWeek;
  const balance: Balance = e.n < MIN_DAYS_FOR_FOCUS || c.n < MIN_DAYS_FOR_FOCUS ? "insufficient" : e.mean - c.mean > BALANCE_BAND ? "overreaching" : e.mean - c.mean < -BALANCE_BAND ? "underloaded" : "balanced";

  const movers = ORDER.map((k) => metrics[k])
    .filter((m) => m.thisWeek.n >= MIN_DAYS_FOR_FOCUS && m.lastWeek.n >= MIN_DAYS_FOR_FOCUS && Math.abs(m.move) >= FOCUS_THRESHOLD)
    .sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
  const focal: string[] = [];
  if (movers[0]) focal.push(moverSentence(movers[0]));
  if (balance === "overreaching" || balance === "underloaded") focal.push(BALANCE_SENTENCE[balance]);
  else if (movers[1]) focal.push(moverSentence(movers[1]));
  if (!focal.length) {
    const cur = Math.max(...ORDER.map((k) => metrics[k].thisWeek.n));
    const prev = Math.max(...ORDER.map((k) => metrics[k].lastWeek.n));
    const sleepSd = metrics.sleep.thisWeek.n >= 2 ? metrics.sleep.thisWeek.sd : null;
    if (cur >= 1 && cur < MIN_DAYS_FOR_FOCUS) focal.push(`Only ${cur} ${cur === 1 ? "day" : "days"} into this week so far, too early to call a week-over-week trend yet.`);
    else if (cur >= MIN_DAYS_FOR_FOCUS && prev >= 1 && prev < MIN_DAYS_FOR_FOCUS) focal.push(`Last week only had ${prev} ${prev === 1 ? "day" : "days"} of data, so week-over-week changes are rough, not a trend.`);
    else if (sleepSd != null && sleepSd <= STEADY_SLEEP_SD_MIN) focal.push(`A steady week: sleep held even (±${r0(sleepSd)} min) and nothing moved much.`);
    else if (cur > 0) focal.push("A steady week: no metric moved meaningfully from last week.");
  }
  return { weekStart: monday, weekEnd: sunday, daysWithData: seen.size, metrics, balance, focal: focal.slice(0, 2), empty: seen.size === 0 };
}

/** "Dec 1–Dec 7" (NOOP weeklyDigestRangeLabel). */
export function rangeLabel(a: string, b: string): string {
  const f = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${f(a)}–${f(b)}`;
}

/** The week-over-week chip, in plain words. */
export function deltaLine(m: MetricWeek): string {
  if (m.thisWeek.n === 0) return "No readings this week";
  if (m.delta == null) return "No readings last week to compare";
  const same = m.metric === "sleep" ? Math.abs(m.delta) < 1 : Math.abs(m.delta) < 0.5;
  if (same) return "Same as last week";
  const mag = m.metric === "sleep" ? fmt("sleep", Math.abs(m.delta)) : `${r1(Math.abs(m.delta))}${m.unit === "%" ? " pts" : m.unit ? ` ${m.unit}` : ""}`;
  return `${m.delta > 0 ? "Up" : "Down"} ${mag} on last week${m.rough ? " (rough: few days)" : ""}`;
}
