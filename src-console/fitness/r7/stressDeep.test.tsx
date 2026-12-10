// Taisun 2026-12-10: "The stress page can be a little bit more advanced … it just looks too simplistic."
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { StressHour, StressView } from "../noopPagesModel";
import { clearStressPastCache, StressDeep } from "./StressDeep";
import { daysBefore, stressEpisodes, stressRhythm, stressWeek } from "./stressDeepModel";

const T0 = Date.parse("2026-12-10T09:00:00+09:00") / 1000;
const pt = (i: number, level: number | null, hr: number | null = 70): StressHour => ({ hour: 9 + Math.floor(i / 2), level, band: null, meanHr: hr, startTs: T0 + i * 1800 });
const view = (levels: Array<number | null>, day = "2026-12-10"): StressView => {
  const timeline = levels.map((l, i) => pt(i, l));
  const hours = Array.from({ length: Math.ceil(levels.length / 2) }, (_, h) => { const a = levels[h * 2], b = levels[h * 2 + 1]; const v = [a, b].filter((x): x is number => x != null); return { hour: 9 + h, level: v.length ? v.reduce((x, y) => x + y, 0) / v.length : null, band: null, meanHr: 70, startTs: T0 + h * 3600 }; });
  const scored = hours.filter((h) => h.level != null);
  return { day, hours, timeline, covered: scored.length, dayMean: scored.length ? scored.reduce((a, h) => a + h.level!, 0) / scored.length : null, peak: null, highMin: levels.filter((l) => (l ?? 0) >= 2).length * 30, sustained: false, maskedHours: 0, hrOnly: false, personal: true };
};

describe("stress episodes", () => {
  it("finds each high stretch, its peak and heart rate, and how long until calm", () => {
    // 09:00 calm, 09:30–10:30 high (peak 2.8 at 10:00), 11:00 some, 11:30 calm; 13:00–13:30 high and never calm after.
    const s = view([0.5, 2.2, 2.8, 2.1, 1.4, 0.6, 1.2, 1.1, 2.4]);
    const e = stressEpisodes(s);
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ startTs: T0 + 1800, endTs: T0 + 4 * 1800, minutes: 90, peak: 2.8, peakTs: T0 + 2 * 1800, meanHr: 70, toCalmMin: 30 });
    expect(e[1]).toMatchObject({ minutes: 30, toCalmMin: null });
  });
  it("a gap in the readings ends a stretch; no high reading means no stretch", () => {
    const s = view([2.5, 2.5, null, 2.5]);
    expect(stressEpisodes(s)).toHaveLength(2);
    expect(stressEpisodes(view([0.4, 1.2, 1.9]))).toEqual([]);
  });
});

describe("the week and the rhythm", () => {
  it("compares today with the median day before it and calls the trend", () => {
    const days = [1.0, 1.0, 1.2, 1.6, 1.8, 2.0, 2.0].map((m, i) => ({ day: `2026-12-0${i + 4}`, view: { ...view([m, m]), dayMean: m } }));
    const w = stressWeek(days);
    expect(w.usual).toBeCloseTo(1.4);
    expect(w.todayDelta).toBeCloseTo(0.6);
    expect(w.trend).toBe("up");
    expect(w.rows.map((r) => r.mean)).toEqual([1.0, 1.0, 1.2, 1.6, 1.8, 2.0, 2.0]);
  });
  it("a day with no reading stays empty and never counts toward the usual", () => {
    const w = stressWeek([{ day: "2026-12-08", view: null }, { day: "2026-12-09", view: { ...view([1, 1]), dayMean: 1 } }, { day: "2026-12-10", view: { ...view([2, 2]), dayMean: 2 } }]);
    expect(w.rows[0].mean).toBeNull();
    expect(w.usual).toBe(1);
    expect(w.trend).toBeNull();
  });
  it("finds the hour that runs highest across days", () => {
    const r = stressRhythm([{ day: "a", view: view([0.2, 0.2, 2.5, 2.5]) }, { day: "b", view: view([0.4, 0.4, 2.1, 2.1]) }]);
    expect(r.peakHour).toBe(10);
    expect(r.calmestHour).toBe(9);
    expect(r.grid[0].cells[10]).toBe(2.5);
    expect(r.grid[0].cells[3]).toBeNull();
  });
  it("lists the six days before today, oldest first, on Tokyo dates", () => {
    expect(daysBefore("2026-12-01", 3)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
  });
});

describe("StressDeep on the page", () => {
  beforeEach(() => { invoke.mockReset(); clearStressPastCache(); });
  it("shows today's stretches, the balance, and reads the six days before for the week and rhythm", async () => {
    invoke.mockImplementation(async (cmd: string, a: { day?: string }) => {
      if (cmd !== "whoop_stress") throw new Error(cmd);
      return { ok: true, day: a.day, dayMean: 1.1, hours: [{ hour: 14, level: 2.2, meanHr: 88 }, { hour: 9, level: 0.4, meanHr: 60 }], timeline: [], highStressMinutes: 40 };
    });
    render(<StressDeep s={view([0.5, 2.2, 2.8, 2.1, 1.4, 0.6])} />);
    const eps = screen.getByRole("list", { name: "High-stress stretches today" });
    expect(within(eps).getAllByRole("listitem")).toHaveLength(1);
    expect(eps).toHaveTextContent("09:30–11:00");
    expect(eps).toHaveTextContent("Calm again in 30 min");
    expect(screen.getByRole("img", { name: /^Calm \d+%, some stress \d+%, high \d+% of scored hours$/ })).toBeInTheDocument();
    await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === "whoop_stress")).toHaveLength(6));
    expect(invoke.mock.calls.map(([, a]) => (a as { day: string }).day)).toEqual(daysBefore("2026-12-10", 6));
    expect(await screen.findByText(/^Usual 1\.1 of 3/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Stress by hour over the last 7 days\. Highest around 14:00/ })).toBeInTheDocument();
  });
});
