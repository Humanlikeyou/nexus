import { describe, expect, it } from "vitest";
import { dayLanes, storageGroups, takeoverSteps } from "./HealthRound2";

// design-1202 round 2: the pure helpers behind Today's timeline and Settings › Health data.
const START = 1_793_113_200; // 2026-10-28 00:00 JST
describe("dayLanes", () => {
  it("clips sleep to today, places workouts and hourly stress, and scales heart rate", () => {
    const hypno = { segments: [{ start: START - 3600, end: START + 3600, stage: "deep" }, { start: START + 3600, end: START + 7200, stage: "rem" }] } as never;
    const workouts = [{ sport: "Running", startedAt: "2026-10-28T07:00:00+09:00", endedAt: "2026-10-28T08:00:00+09:00" }] as never;
    const stress = { hours: [{ hour: 9, band: "high" }, { hour: 10, band: null }] } as never;
    const hr = [{ ts: START + 100, bpm: 50 }, { ts: START + 200, bpm: null }, { ts: START + 300, bpm: 150 }, { ts: START - 10, bpm: 200 }];
    const l = dayLanes(START, START + 12 * 3600, hypno, workouts, stress, hr as never);
    expect(l.sleep).toHaveLength(2);
    expect(l.sleep[0]!.l).toBe(0);
    expect(l.sleep[0]!.w).toBeCloseTo(100 / 24);
    expect(l.activity).toEqual([{ l: 7 * 100 / 24, w: expect.closeTo(100 / 24, 6), label: "Running" }]);
    expect(l.stress).toEqual([{ l: 9 * 100 / 24, w: 100 / 24, band: "high" }]);
    expect(l.hrRange).toEqual([50, 150]);
    expect(l.hr).toHaveLength(2);
    expect(l.now).toBeCloseTo(50);
  });
  it("is empty without data", () => {
    const l = dayLanes(START, START, null, [], null, []);
    expect([l.sleep, l.activity, l.stress, l.hr]).toEqual([[], [], [], []]);
    expect(l.hrRange).toBeNull();
  });
});

describe("storageGroups", () => {
  it("groups the store's tables into heart rate, RR, daily scores and everything else", () => {
    const g = storageGroups({ owner: "amara", bytes: 1, tables: [{ name: "hrSample", rows: 7 }, { name: "rrInterval", rows: 5 }, { name: "dailyMetric", rows: 3 }, { name: "sleep", rows: 2 }, { name: "workout", rows: 1 }, { name: "empty", rows: 0 }] } as never);
    expect(g.map((x) => [x.label, x.rows])).toEqual([["Heart rate", 7], ["Beat-to-beat (RR)", 5], ["Daily scores", 3], ["Everything else", 3]]);
  });
});

describe("takeoverSteps", () => {
  it("marks import done from the store and strap steps only when Amara owns the strap", () => {
    expect(takeoverSteps(false, null).map((s) => s.done)).toEqual([false, false, false, false]);
    expect(takeoverSteps(true, { amaraOwns: false } as never).map((s) => s.done)).toEqual([true, false, false, false]);
    expect(takeoverSteps(true, { amaraOwns: true } as never).map((s) => s.done)).toEqual([true, true, true, false]);
  });
});
