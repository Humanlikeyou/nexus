// The deeper Stress page (Taisun 2026-12-10: "the stress page can be a little bit more advanced"). Pure: everything
// here is worked out from NOOP's own stress scores (the 0–3 scale, half-hour steps and hours) for today and the days
// before. Nothing is estimated beyond what those scores say.
import type { StressHour, StressView } from "../noopPagesModel";

/** One stretch of high stress (level 2 or more) and how long it took to come back down to calm (under 1). */
export type StressEpisode = {
  startTs: number; endTs: number; minutes: number;
  peak: number; peakTs: number; meanHr: number | null;
  /** Minutes from the end of the stretch to the first calm reading; null while not back to calm yet. */
  toCalmMin: number | null;
};

const HIGH = 2;
const CALM = 1;

/** The scored points of a day in time order, each with its start (unix s). Prefers the half-hour timeline. */
export function scoredPoints(s: Pick<StressView, "timeline" | "hours">): { pts: StressHour[]; stepS: number } {
  const fine = s.timeline.filter((h) => h.level != null && h.startTs != null).sort((a, b) => a.startTs! - b.startTs!);
  if (fine.length >= 2) {
    const gaps = fine.slice(1).map((h, i) => h.startTs! - fine[i].startTs!).filter((g) => g > 0).sort((a, b) => a - b);
    return { pts: fine, stepS: gaps.length ? gaps[0] : 1800 };
  }
  return { pts: s.hours.filter((h) => h.level != null && h.startTs != null).sort((a, b) => a.startTs! - b.startTs!), stepS: 3600 };
}

/** High-stress stretches: runs of consecutive points at level ≥ 2 (a gap longer than one step ends a run). */
export function stressEpisodes(s: Pick<StressView, "timeline" | "hours">): StressEpisode[] {
  const { pts, stepS } = scoredPoints(s);
  const out: StressEpisode[] = [];
  let i = 0;
  while (i < pts.length) {
    if ((pts[i].level ?? 0) < HIGH) { i++; continue; }
    let j = i;
    while (j + 1 < pts.length && (pts[j + 1].level ?? 0) >= HIGH && pts[j + 1].startTs! - pts[j].startTs! <= stepS * 1.5) j++;
    const run = pts.slice(i, j + 1);
    const peak = run.reduce((m, p) => (p.level! > m.level! ? p : m), run[0]);
    const hrs = run.map((p) => p.meanHr).filter((v): v is number => v != null && Number.isFinite(v));
    const endTs = run[run.length - 1].startTs! + stepS;
    const calm = pts.slice(j + 1).find((p) => (p.level ?? 99) < CALM);
    out.push({
      startTs: run[0].startTs!, endTs, minutes: Math.round((endTs - run[0].startTs!) / 60),
      peak: peak.level!, peakTs: peak.startTs!, meanHr: hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null,
      toCalmMin: calm ? Math.max(0, Math.round((calm.startTs! - endTs) / 60)) : null,
    });
    i = j + 1;
  }
  return out;
}

export type StressDay = { day: string; view: StressView | null };
export type WeekRow = { day: string; mean: number | null; highMin: number; calmShare: number | null; covered: number };
export type WeekView = { rows: WeekRow[]; usual: number | null; todayDelta: number | null; trend: "up" | "down" | "flat" | null };

const median = (v: number[]): number | null => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The week, oldest first (today last). Usual = the median day before today; the trend compares the last three
 *  scored days with the three before them (0.2 of a point either way counts as flat). */
export function stressWeek(days: StressDay[]): WeekView {
  const rows: WeekRow[] = days.map(({ day, view }) => {
    const scored = view ? view.hours.filter((h) => h.level != null) : [];
    const calm = scored.filter((h) => h.level! < CALM).length;
    return { day, mean: view?.dayMean ?? null, highMin: view?.highMin ?? 0, calmShare: scored.length ? calm / scored.length : null, covered: scored.length };
  });
  const before = rows.slice(0, -1).map((r) => r.mean).filter((m): m is number => m != null);
  const usual = median(before);
  const today = rows.length ? rows[rows.length - 1].mean : null;
  const scored = rows.map((r) => r.mean).filter((m): m is number => m != null);
  let trend: WeekView["trend"] = null;
  if (scored.length >= 4) {
    const last = scored.slice(-3), prev = scored.slice(-6, -3);
    const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    if (prev.length) { const d = avg(last) - avg(prev); trend = d > 0.2 ? "up" : d < -0.2 ? "down" : "flat"; }
  }
  return { rows, usual, todayDelta: today != null && usual != null ? today - usual : null, trend };
}

/** Day × hour levels (rows oldest first, 24 columns, null = no score), and the hour that runs highest on average. */
export function stressRhythm(days: StressDay[]): { grid: Array<{ day: string; cells: Array<number | null> }>; peakHour: number | null; calmestHour: number | null } {
  const grid = days.map(({ day, view }) => {
    const cells: Array<number | null> = Array.from({ length: 24 }, () => null);
    for (const h of view?.hours ?? []) if (h.level != null && h.hour >= 0 && h.hour < 24) cells[h.hour] = h.level;
    return { day, cells };
  });
  const avgAt = Array.from({ length: 24 }, (_, hr) => {
    const v = grid.map((g) => g.cells[hr]).filter((x): x is number => x != null);
    return v.length >= 2 ? v.reduce((a, b) => a + b, 0) / v.length : null;
  });
  let peakHour: number | null = null, calmestHour: number | null = null;
  avgAt.forEach((v, hr) => {
    if (v == null) return;
    if (peakHour == null || v > avgAt[peakHour]!) peakHour = hr;
    if (calmestHour == null || v < avgAt[calmestHour]!) calmestHour = hr;
  });
  return { grid, peakHour, calmestHour };
}

/** The days before `today` (YYYY-MM-DD, Tokyo), oldest first. */
export function daysBefore(today: string, n: number): string[] {
  const t = Date.parse(`${today}T12:00:00+09:00`);
  return Array.from({ length: n }, (_, i) => new Date(t - (n - i) * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" }));
}
