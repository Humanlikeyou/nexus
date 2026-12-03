import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { formatMinutes } from "../lib/format";
import type { NoopDailyMetric } from "../types";
import { BAND_WORD, hourLabel, illnessModel, jstDay, stressBand, stressModel, type IllnessView, type StressView } from "./noopPagesModel";
import { dayHeadline, dayView } from "./dayModel";

/**
 * design-1202 round 2 (Taisun, Dec 2): each Fitness tab gets a short headline of its own, from real data only.
 * Today keeps the existing hero (returns null). A reading that isn't there says so plainly; nothing is guessed.
 */
export type TabHeadline = { statement: string; detail?: string };
export type HeadlineTab = "today" | "sleep" | "training" | "body" | "insights";
export type HeadlineSection = "workouts" | "sessions" | "plans" | "library" | "stress" | "health" | "breathe" | "live" | "day" | "trends" | "moves" | "lab" | "review" | null;
export type HeadlineInput = {
  day: string; days: readonly NoopDailyMetric[]; today: NoopDailyMetric | null;
  sleepMin: number | null; hrv: number | null; rhr: number | null;
  stress?: StressView | null; illness?: IllnessView | null;
};

const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
/** The usual: mean of up to 28 earlier days, only with 7 or more readings (the app's baseline rule). */
export function usualBefore(days: readonly NoopDailyMetric[], day: string, pick: (d: NoopDailyMetric) => number | null, n = 28): number | null {
  const xs = days.filter((d) => d.day < day).map(pick).filter(ok).slice(-n);
  return xs.length >= 7 ? mean(xs) : null;
}
/** This week's average (the 7 days ending `day`) and the usual from the up-to-28 days before that week. */
export function weekVsUsual(days: readonly NoopDailyMetric[], day: string, pick: (d: NoopDailyMetric) => number | null): { week: number | null; usual: number | null; n: number } {
  const start = new Date(Date.parse(`${day}T00:00:00Z`) - 6 * 864e5).toISOString().slice(0, 10);
  const week = days.filter((d) => d.day >= start && d.day <= day).map(pick).filter(ok);
  return { week: week.length >= 3 ? mean(week) : null, usual: usualBefore(days, start, pick), n: week.length };
}
const r0 = (x: number) => String(Math.round(x));

export function tabHeadline(tab: HeadlineTab, section: HeadlineSection, x: HeadlineInput): TabHeadline | null {
  const { day, days, today } = x;
  if (section === "review") return { statement: "Week in review", detail: "Your Monday–Sunday, read in one glance." };
  if (tab === "today") return null;
  if (tab === "sleep") {
    if (!ok(x.sleepMin)) return { statement: "No sleep record yet", detail: "Last night shows here once it syncs." };
    const usual = usualBefore(days, day, (d) => d.totalSleepMin);
    return { statement: `${formatMinutes(x.sleepMin)} asleep`, detail: usual == null ? "Your usual appears after 7 nights." : `Your usual is ${formatMinutes(usual)}.` };
  }
  if (tab === "insights") {
    const rec = weekVsUsual(days, day, (d) => d.recovery);
    if (rec.week == null) return { statement: "Not enough days for a weekly view", detail: "Insights fill in after 3 days this week." };
    const sleep = weekVsUsual(days, day, (d) => d.totalSleepMin);
    const detail = [rec.usual != null ? `Usual ${r0(rec.usual)}%` : "Usual appears after 7 more days", sleep.week != null ? `sleep ${formatMinutes(sleep.week)} a night` : null].filter(Boolean).join(" · ");
    return { statement: `Recovery averaging ${r0(rec.week)}% this week`, detail };
  }
  // Body and its sections (Training shares the effort headline below)
  if (section === "stress") {
    const s = x.stress;
    const band = s ? stressBand(s.dayMean) : null;
    if (!s || !band) return { statement: "No stress readings yet today", detail: "Stress fills in hour by hour from heart rate." };
    return { statement: `${BAND_WORD[band]} today`, detail: [s.peak?.level != null ? `Highest at ${hourLabel(s.peak.hour)}` : null, `${s.covered} ${s.covered === 1 ? "hour" : "hours"} read`].filter(Boolean).join(" · ") };
  }
  if (section === "health") {
    const i = x.illness;
    const rhrUsual = usualBefore(days, day, (d) => d.restingHr);
    const detail = ok(x.rhr) ? `Resting HR ${r0(x.rhr)} bpm${rhrUsual != null ? `, usual ${r0(rhrUsual)}` : ""}` : undefined;
    if (!i) return { statement: "Health monitor", detail: detail ?? "Readings appear once they sync." };
    return { statement: i.learning ? "Illness watch is still learning" : `Illness watch: ${i.levelWord.toLowerCase()}`, detail };
  }
  if (section === "breathe") {
    if (!ok(x.hrv)) return { statement: "No HRV reading yet", detail: "A slow-breathing session works any time." };
    const usual = usualBefore(days, day, (d) => d.avgHrv);
    return { statement: `HRV ${r0(x.hrv)} ms`, detail: [usual != null ? `Usual ${r0(usual)} ms` : null, ok(x.rhr) ? `resting HR ${r0(x.rhr)} bpm` : null].filter(Boolean).join(" · ") || undefined };
  }
  if (section === "day") return dayHeadline(dayView({ today, todayKey: jstDay(new Date()), sleepMin: null, windows: null }));
  if (section === "live") return { statement: "Live Body Console", detail: "Heart rate, beat to beat and the strap, read-only." };
  // Training (design-1202 round 4: workouts moved from Body into their own tab)
  const effort = today?.strain;
  if (!ok(effort)) return { statement: "No effort recorded yet today", detail: "Effort builds as the strap records activity." };
  const usual = usualBefore(days, day, (d) => d.strain);
  const clamp = (v: number) => r0(Math.min(100, Math.max(0, v)));
  return { statement: `Effort ${clamp(effort)} of 100 so far`, detail: usual == null ? "Your usual appears after 7 days." : `Your usual is ${clamp(usual)}.` };
}

/** Stress and illness for the Body headlines, read only while that section is open. A failed read is null. */
export function useBodyHeadlineData(section: HeadlineSection | null): { stress: StressView | null; illness: IllnessView | null } {
  const [stress, setStress] = useState<StressView | null>(null);
  const [illness, setIllness] = useState<IllnessView | null>(null);
  useEffect(() => {
    let live = true;
    if (section === "stress") void Promise.resolve().then(() => bound.whoopStress(null)).then((v) => { if (live) setStress(stressModel(v)); }, () => undefined);
    if (section === "health") void Promise.resolve().then(() => bound.whoopIllness()).then((v) => { if (live) setIllness(illnessModel(v)); }, () => undefined);
    return () => { live = false; };
  }, [section]);
  return { stress, illness };
}
