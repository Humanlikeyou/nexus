import { describe, expect, it } from "vitest";
import { AXIS_MIN, consistencyModel, hrOverlay } from "./sleepRound2";
import { effortToStrain21, inAppAlerts, optimalStrainBand, windDownMinute } from "./noopPagesModel";

const night = (day: string, bed: string, wake: string, bedDay?: string) => ({
  day,
  startTs: Date.parse(`${bedDay ?? day}T${bed}:00+09:00`) / 1000,
  endTs: Date.parse(`${day}T${wake}:00+09:00`) / 1000,
});

describe("sleep round 2 models", () => {
  it("heart-rate overlay needs two readings inside the night and spans the box", () => {
    expect(hrOverlay([{ ts: 10, bpm: 50 }], 0, 100, 55)).toBeNull();
    expect(hrOverlay([{ ts: 10, bpm: 50 }, { ts: 200, bpm: 60 }], 0, 100, 55)).toBeNull();
    const o = hrOverlay([{ ts: 0, bpm: 60 }, { ts: 50, bpm: null }, { ts: 100, bpm: 50 }], 0, 100, 55)!;
    expect(o).toMatchObject({ lo: 50, hi: 60, avg: 55, n: 2 });
    expect(o.points).toBe("0.00,4.0 100.00,51.0");
  });
  it("consistency bars sit on an 18:00 axis, with usual times from three nights up", () => {
    const two = consistencyModel([night("2026-11-29", "23:00", "07:00", "2026-11-28"), night("2026-11-30", "00:30", "07:30")]);
    expect(two.bars).toHaveLength(2);
    expect(two.usualBed).toBeNull();
    expect(two.bars[0]).toMatchObject({ bedMin: 300, wakeMin: 780, bed: "23:00", wake: "07:00" });
    expect(two.bars[1]).toMatchObject({ bed: "00:30", wake: "07:30" });
    const m = consistencyModel([
      night("2026-11-29", "23:00", "07:00", "2026-11-28"),
      night("2026-11-30", "00:30", "07:30"),
      night("2026-12-01", "23:30", "06:30", "2026-11-30"),
    ]);
    expect(m).toMatchObject({ usualBed: "23:30", usualWake: "07:00", bedSpreadMin: 30, wakeSpreadMin: 30 });
    expect(m.bars.every((b) => b.bedMin >= 0 && b.wakeMin <= AXIS_MIN)).toBe(true);
  });
  it("drops windows that are inverted or longer than a day", () => {
    expect(consistencyModel([{ day: "2026-11-30", startTs: 10, endTs: 5 }]).bars).toEqual([]);
    expect(consistencyModel([night("2026-11-30", "07:00", "07:30", "2026-11-28")]).bars).toEqual([]);
  });
});

describe("NOOP notices ported in round 2", () => {
  it("optimal strain band follows recovery, on the 0–21 axis", () => {
    expect([optimalStrainBand(80), optimalStrainBand(67), optimalStrainBand(50), optimalStrainBand(33), optimalStrainBand(null)]).toEqual([[14, 18], [14, 18], [10, 14], [4, 10], null]);
    expect(effortToStrain21(100)).toBe(21);
    expect(effortToStrain21(50)).toBe(10.5);
  });
  it("wind-down is wake minus need minus a 30-minute lead, wrapped into the day", () => {
    expect(windDownMinute(7 * 60, 8 * 60)).toBe(22 * 60 + 30);
    expect(windDownMinute(9 * 60, 8 * 60)).toBe(30);
  });
  const base = { stress: null, illness: null };
  it("charged, wind-down and strain-target notices", () => {
    expect(inAppAlerts({ ...base, batteryPct: 100 }).map((a) => a.id)).toEqual(["batteryFull"]);
    expect(inAppAlerts({ ...base, batteryPct: 99 })).toEqual([]);
    const wd = inAppAlerts({ ...base, nowMin: 22 * 60 + 45, wakeMin: 7 * 60, needMin: 8 * 60 });
    expect(wd.map((a) => a.id)).toEqual(["windDown"]);
    expect(wd[0].body).toMatch(/8 h before your usual 07:00 wake, start winding down from 22:30/);
    expect(inAppAlerts({ ...base, nowMin: 22 * 60, wakeMin: 7 * 60, needMin: 8 * 60 })).toEqual([]);
    expect(inAppAlerts({ ...base, nowMin: 0, wakeMin: 7 * 60, needMin: 8 * 60 })).toEqual([]);
    expect(inAppAlerts({ ...base, recovery: 70, effort: 60 })).toEqual([]);
    const st = inAppAlerts({ ...base, recovery: 70, effort: 70 });
    expect(st.map((a) => [a.id, a.tone])).toEqual([["strainTarget", "success"]]);
    expect(st[0].body).toMatch(/in your optimal band.*14 to 18 of 21/);
    expect(inAppAlerts({ ...base, recovery: 20, effort: 60 })[0].body).toMatch(/past the top.*4 to 10/);
  });
});
