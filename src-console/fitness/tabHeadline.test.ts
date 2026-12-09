import { describe, expect, it } from "vitest";
import type { NoopDailyMetric } from "../types";
import { tabHeadline, usualBefore, weekVsUsual } from "./tabHeadline";

const row = (day: string, over: Partial<NoopDailyMetric> = {}): NoopDailyMetric => ({ day, source: "noop", totalSleepMin: 420, efficiency: null, deepMin: null, remMin: null, lightMin: null, restingHr: 52, avgHrv: 60, recovery: 60, strain: 40, spo2Pct: null, skinTempDevC: null, respRateBpm: null, ...over });
const days = Array.from({ length: 21 }, (_, i) => row(`2026-10-${String(8 + i).padStart(2, "0")}`, i >= 14 ? { recovery: 75, totalSleepMin: 480 } : {}));
const base = { day: "2026-10-28", days, today: days[days.length - 1], sleepMin: 452, hrv: 56, rhr: 50 };

describe("Fitness tab headlines (design-1202 round 2)", () => {
  it("Today keeps the existing hero", () => expect(tabHeadline("today", null, base)).toBeNull());
  it("Sleep: last night against the usual", () => {
    expect(tabHeadline("sleep", null, base)).toEqual({ statement: "7h 32m asleep", detail: "Your usual is 7h 18m." });
    expect(tabHeadline("sleep", null, { ...base, sleepMin: null })?.statement).toBe("No sleep record yet");
  });
  it("Insights: this week's recovery against the weeks before", () => {
    expect(weekVsUsual(days, "2026-10-28", (d) => d.recovery)).toEqual({ week: 75, usual: 60, n: 7 });
    expect(tabHeadline("insights", "trends", base)).toEqual({ statement: "Recovery averaging 75% this week", detail: "Usual 60% · sleep 8h 0m a night" });
  });
  it("Body: effort, breathe, stress and health monitor each say their own thing", () => {
    expect(tabHeadline("body", "workouts", base)).toEqual({ statement: "Effort 40 of 100 so far", detail: "Your usual is 40." });
    expect(tabHeadline("body", "breathe", base)).toEqual({ statement: "HRV 56 ms", detail: "Usual 60 ms · resting HR 50 bpm" });
    expect(tabHeadline("body", "stress", { ...base, stress: null })?.statement).toBe("No stress readings yet today");
    const stress = { day: "2026-10-28", hours: [], timeline: [], covered: 9, dayMean: 1.2, peak: { hour: 15, level: 2.1, band: "high" as const, meanHr: 90, startTs: null }, highMin: 20, sustained: false, maskedHours: 0, hrOnly: false, personal: true };
    expect(tabHeadline("body", "stress", { ...base, stress })).toEqual({ statement: "Some stress today", detail: "Highest at 15:00 · 9 hours read" });
    expect(tabHeadline("body", "health", { ...base, illness: null })).toEqual({ statement: "Health monitor", detail: "Resting HR 50 bpm, usual 52" });
  });
  it("the usual needs 7 earlier readings", () => {
    expect(usualBefore(days.slice(-5), "2026-10-28", (d) => d.strain)).toBeNull();
    expect(tabHeadline("body", "workouts", { ...base, days: days.slice(-3) })?.detail).toBe("Your usual appears after 7 days.");
  });
});
