import { describe, expect, it } from "vitest";
import { bandHours, breathState, catmull, dialAngle, dialArc, lastDays, outcomeChange, PACES, paceBpm, rangeBar, readOutcome, usualBand } from "./round3Model";

const pace = (id: string) => PACES.find((p) => p.id === id)!;

describe("round 3 breathe", () => {
  it("fills on the inhale, keeps the level on a hold and drains on the exhale", () => {
    const box = pace("box");
    expect(breathState(box, 0).level).toBeCloseTo(0);
    expect(breathState(box, 2).level).toBeCloseTo(0.5);
    expect(breathState(box, 5).kind).toBe("hold");
    expect(breathState(box, 5).level).toBeCloseTo(1);
    expect(breathState(box, 10).level).toBeCloseTo(0.5);
    expect(breathState(box, 14).kind).toBe("hold");
    expect(breathState(box, 14).level).toBeCloseTo(0);
    expect(breathState(box, 17)).toMatchObject({ kind: "in", breaths: 1, round: 2 });
  });
  it("counts the seconds left in a stage and gives each pace its own colour token", () => {
    expect(breathState(pace("478"), 4.2)).toMatchObject({ word: "Hold", left: 7 });
    expect(new Set(PACES.map((p) => p.color)).size).toBe(PACES.length);
    expect(PACES.every((p) => p.color.startsWith("var(--"))).toBe(true);
    expect(paceBpm(pace("coherence"))).toBeCloseTo(5.45, 1);
  });
  it("reads a stored outcome defensively and works out the HRV change", () => {
    expect(readOutcome(null)).toBeNull();
    expect(readOutcome("{bad")).toBeNull();
    const o = readOutcome(JSON.stringify({ at: 1, paceId: "box", seconds: 300, rmssdStart: 40, rmssdEnd: 50 }))!;
    expect(outcomeChange(o)).toBe(25);
    expect(outcomeChange({ ...o, rmssdEnd: null })).toBeNull();
  });
});

describe("round 3 charts", () => {
  it("draws a Catmull-Rom path through every point", () => {
    expect(catmull([])).toBe("");
    const d = catmull([[0, 0], [10, 10], [20, 0]]);
    expect(d.startsWith("M0.0,0.0")).toBe(true);
    expect(d.match(/C/g)).toHaveLength(2);
    expect(d.endsWith("20.0,0.0")).toBe(true);
  });
  it("needs five values for a usual band and places today on a shared scale", () => {
    expect(usualBand([1, 2, 3, 4])).toBeNull();
    expect(usualBand([1, 2, 3, 4, 5, null])).toEqual([2, 4]);
    const r = rangeBar(6, [2, 4], [1, 2, 3, 4, 5]);
    expect(r.above).toBe(true);
    expect(r.x).toBeGreaterThan(r.b);
  });
  it("puts midnight at the top of the body-clock dial and draws a long arc across midnight", () => {
    expect(dialAngle(0)).toBe(0);
    expect(dialAngle(6 * 3600)).toBe(90);
    expect(dialArc(100, 100, 50, dialAngle(23 * 3600), dialAngle(7 * 3600))).toContain(" 0 0 1 ");
    expect(dialArc(100, 100, 50, dialAngle(20 * 3600), dialAngle(10 * 3600))).toContain(" 0 1 1 ");
  });
  it("counts stress hours per band and lists the week ending today", () => {
    expect(bandHours([{ level: 0.5 }, { level: 1.4 }, { level: 2.2 }, { level: null }])).toEqual({ calm: 1, some: 1, high: 1 });
    expect(lastDays("2026-12-02", 3)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });
});
