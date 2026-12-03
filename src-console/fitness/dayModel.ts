// Fitness › Body › Day (NOOP CoupledView "Day"): one glance at today's recovery, today's effort against the
// optimal strain band for that recovery, and last night's bed → wake with the habitual mid-sleep.
// Pure: every number comes from the health snapshot or `noop_sleep_windows`; nothing is invented.
import type { SleepWindow } from "../bindings.gen";
import type { NoopDailyMetric } from "../types";
import { effortToStrain21, optimalStrainBand } from "./noopPagesModel";

const DAY_S = 86_400;
/** NOOP SleepStageTotals.habitualMinDays: fewer nights than this and there is no habitual mid-sleep. */
export const HABITUAL_MIN_NIGHTS = 14;

const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** NOOP CoupledView.strainBandWord on the 0–21 axis. */
export function strainWord(s21: number): "Light" | "Moderate" | "Strenuous" | "High" {
  return s21 < 6 ? "Light" : s21 < 10 ? "Moderate" : s21 < 14 ? "Strenuous" : "High";
}

/** Recovery band word, the same cut points as the Recovery card (67 / 34). */
export const recoveryWord = (r: number) => (r >= 67 ? "High" : r >= 34 ? "Medium" : "Low");

/** Seconds of a JST day (0..86399) for an instant. */
export const jstSecOfDay = (ts: number) => (((ts + 9 * 3600) % DAY_S) + DAY_S) % DAY_S;

/** NOOP circularMeanSec: the mean clock time of a set of times of day, or null when they cancel out. */
export function circularMeanSec(secs: readonly number[]): number | null {
  if (!secs.length) return null;
  const k = (2 * Math.PI) / DAY_S;
  let s = 0, c = 0;
  for (const v of secs) { s += Math.sin(v * k); c += Math.cos(v * k); }
  if (Math.hypot(s, c) / secs.length < 1e-9) return null;
  let a = Math.atan2(s, c);
  if (a < 0) a += 2 * Math.PI;
  return ((Math.round(a / k) % DAY_S) + DAY_S) % DAY_S;
}

/** NOOP habitualMidsleepSec over main sleeps (one per wake day): the circular mean mid-sleep, from 14 nights on. */
export function habitualMidSleep(windows: readonly SleepWindow[]): number | null {
  const byDay = new Map<string, SleepWindow>();
  for (const w of windows) {
    const cur = byDay.get(w.day);
    if (w.endTs > w.startTs && (!cur || w.endTs - w.startTs > cur.endTs - cur.startTs)) byDay.set(w.day, w);
  }
  if (byDay.size < HABITUAL_MIN_NIGHTS) return null;
  return circularMeanSec([...byDay.values()].map((w) => jstSecOfDay(w.startTs + Math.floor((w.endTs - w.startTs) / 2))));
}

const hhmm = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;
export const clockOf = (ts: number) => hhmm(jstSecOfDay(ts));
export const hm = (min: number) => `${Math.floor(Math.max(0, Math.round(min)) / 60)}h ${Math.max(0, Math.round(min)) % 60}m`;

export type DayView = {
  recovery: { value: number; word: string } | null;
  recoveryNote: string;
  strain: { s21: number; word: string } | null;
  band: [number, number] | null;
  bandLine: string;
  /** Where today's strain sits against the band: below, inside or above; null when either is missing. */
  against: "below" | "inside" | "above" | null;
  sleep: { span: string; asleep: string | null; mid: string; habitual: string | null; shift: string | null } | null;
  sleepNote: string;
};

/** Signed minutes between two times of day, wrapped to ±12 h. */
export function clockShiftMin(a: number, b: number): number {
  let d = a - b;
  if (d > DAY_S / 2) d -= DAY_S;
  if (d < -DAY_S / 2) d += DAY_S;
  return Math.round(d / 60);
}

export function dayView(x: { today: NoopDailyMetric | null; todayKey: string; sleepMin: number | null; windows: readonly SleepWindow[] | null }): DayView {
  const r = x.today?.day === x.todayKey && ok(x.today?.recovery) ? x.today.recovery : null;
  const e = x.today?.day === x.todayKey && ok(x.today?.strain) ? x.today.strain : null;
  const band = r != null ? optimalStrainBand(r) : null;
  const s21 = e != null ? Math.round(effortToStrain21(Math.min(100, Math.max(0, e))) * 10) / 10 : null;
  const against = band && s21 != null ? (s21 < band[0] ? "below" : s21 > band[1] ? "above" : "inside") : null;
  const bandLine = !band
    ? "No optimal band yet: it comes from today's recovery, which isn't scored."
    : s21 == null
      ? `Today's optimal strain is ${band[0]} to ${band[1]} of 21. No effort recorded yet today.`
      : `Today's optimal strain is ${band[0]} to ${band[1]} of 21. You're at ${s21.toFixed(1)}, ${against === "inside" ? "inside it" : against === "below" ? "below it" : "above it"}.`;

  const ws = x.windows ?? [];
  const last = ws.filter((w) => w.day === x.todayKey).sort((a, b) => (b.endTs - b.startTs) - (a.endTs - a.startTs))[0] ?? null;
  const habitual = habitualMidSleep(ws);
  let sleep: DayView["sleep"] = null;
  if (last) {
    const mid = jstSecOfDay(last.startTs + Math.floor((last.endTs - last.startTs) / 2));
    const shift = habitual != null ? clockShiftMin(mid, habitual) : null;
    sleep = {
      span: `${clockOf(last.startTs)} → ${clockOf(last.endTs)}`,
      asleep: ok(x.sleepMin) && x.sleepMin > 0 ? hm(x.sleepMin) : null,
      mid: hhmm(mid),
      habitual: habitual != null ? hhmm(habitual) : null,
      shift: shift == null ? null : Math.abs(shift) < 15 ? "close to your usual" : `${hm(Math.abs(shift)).replace(/^0h /, "")} ${shift > 0 ? "later" : "earlier"} than usual`,
    };
  }
  return {
    recovery: r != null ? { value: Math.round(r), word: recoveryWord(r) } : null,
    recoveryNote: r != null ? "From last night's sleep and heart rate." : "Recovery isn't scored yet today. It arrives after the night's sleep record closes.",
    strain: s21 != null ? { s21, word: strainWord(s21) } : null,
    band,
    bandLine,
    against,
    sleep,
    sleepNote: !last ? "No main sleep (3 hours or more) ending today yet." : habitual == null ? `Your usual mid-sleep appears after ${HABITUAL_MIN_NIGHTS} nights.` : "",
  };
}

/** The Day section's 40px headline. */
export function dayHeadline(v: DayView): { statement: string; detail: string } {
  if (!v.recovery) return { statement: "Recovery not scored yet", detail: v.strain ? `Effort ${v.strain.s21.toFixed(1)} of 21 so far` : "No effort recorded yet today" };
  return { statement: `${v.recovery.value}% recovery`, detail: `Optimal strain today ${v.band![0]} to ${v.band![1]} of 21` };
}
