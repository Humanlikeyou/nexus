import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { NoopMetricKey } from "../types";
import type { TrendsData } from "./noopData";
import { tabHeadline } from "./tabHeadline";
import { WeekReview } from "./WeekReview";
import { addDays, BALANCE_SENTENCE, deltaLine, fmt, mondayOf, rangeLabel, weekReview } from "./weekReviewModel";

const TODAY = "2026-12-03"; // a Thursday; the week is Mon Nov 30 – Sun Dec 6
type Pts = Record<string, number | null>;
function data(over: Partial<Record<NoopMetricKey, Pts>>): TrendsData {
  const keys: NoopMetricKey[] = ["recovery", "hrv", "rhr", "resp_rate", "spo2", "strain", "sleep_total_min", "steps", "active_kcal"];
  return Object.fromEntries(keys.map((k) => {
    const p = over[k];
    return [k, p ? { status: "ready", points: Object.entries(p).map(([day, value]) => ({ day, value })) } : { status: "empty" }];
  })) as TrendsData;
}
/** `n` consecutive days ending `last`, all at `v`. */
const run = (last: string, n: number, v: (i: number) => number): Pts => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(last, -(n - 1 - i)), v(i)]));

beforeEach(() => invoke.mockReset());

describe("Week in review model (NOOP WeeklyDigestEngine)", () => {
  it("weeks run Monday to Sunday", () => {
    expect([mondayOf("2026-11-30"), mondayOf("2026-12-03"), mondayOf("2026-12-06"), mondayOf("2026-12-07")]).toEqual(["2026-11-30", "2026-11-30", "2026-11-30", "2026-12-07"]);
    expect(rangeLabel("2026-11-30", "2026-12-06")).toBe("Nov 30–Dec 6");
  });

  it("an empty week says so (the previous week's data doesn't count)", () => {
    const w = weekReview(data({ recovery: run("2026-11-29", 7, () => 60) }), TODAY);
    expect(w.empty).toBe(true);
    expect(w.daysWithData).toBe(0);
    expect(weekReview(null, TODAY).empty).toBe(true);
  });

  it("week means, week over week, baseline and the top mover sentence", () => {
    const rec = { ...run("2026-11-22", 28, () => 50), ...run("2026-11-29", 7, () => 55), ...run(TODAY, 3, () => 70) };
    const w = weekReview(data({ recovery: rec, strain: run(TODAY, 3, () => 60), sleep_total_min: run(TODAY, 3, (i) => 420 + i * 10), hrv: { ...run(TODAY, 3, () => 0), "2026-12-01": 62 } }), TODAY);
    const r = w.metrics.recovery;
    expect(r.thisWeek).toMatchObject({ mean: 70, n: 3 });
    expect(r.lastWeek.mean).toBe(55);
    expect(r.delta).toBe(15);
    expect(r.goodness).toBe(1);
    expect(r.baselineMean).toBe(50);
    expect(r.vsBaseline).toBe(20);
    expect(r.days).toEqual([null, 70, 70, 70, null, null, null]);
    expect(w.metrics.hrv.thisWeek.n).toBe(1); // zeros are gaps, not readings
    expect(w.daysWithData).toBe(3);
    expect(w.focal[0]).toBe("Recovery is up 27% week over week (avg 70% vs 55%), a good sign.");
    expect(w.balance).toBe("balanced");
  });

  it("balance and resting HR direction follow NOOP", () => {
    const over = weekReview(data({ recovery: run(TODAY, 3, () => 40), strain: run(TODAY, 3, () => 70) }), TODAY);
    expect(over.balance).toBe("overreaching");
    expect(over.focal).toContain(BALANCE_SENTENCE.overreaching);
    const rhr = weekReview(data({ rhr: { ...run("2026-11-29", 7, () => 52), ...run(TODAY, 3, () => 56) } }), TODAY);
    expect(rhr.metrics.rhr.goodness).toBe(-1);
    expect(rhr.focal[0]).toMatch(/^Resting HR is up 8% week over week .*worth a look\.$/);
  });

  it("honest focal lines when it's too early or last week was thin", () => {
    expect(weekReview(data({ recovery: run("2026-12-01", 2, () => 60) }), TODAY).focal).toEqual(["Only 2 days into this week so far, too early to call a week-over-week trend yet."]);
    expect(weekReview(data({ recovery: { ...run("2026-11-29", 1, () => 60), ...run(TODAY, 3, () => 61) } }), TODAY).focal).toEqual(["Last week only had 1 day of data, so week-over-week changes are rough, not a trend."]);
    expect(weekReview(data({ recovery: { ...run("2026-11-29", 7, () => 60), ...run(TODAY, 3, () => 61) }, sleep_total_min: { ...run("2026-11-29", 7, () => 420), ...run(TODAY, 3, () => 425) } }), TODAY).focal[0]).toMatch(/^A steady week: sleep held even/);
  });

  it("words and formats", () => {
    expect(fmt("sleep", 435)).toBe("7h 15m");
    expect(fmt("recovery", 64.4)).toBe("64%");
    expect(fmt("hrv", 61.6)).toBe("62 ms");
    const w = weekReview(data({ recovery: { ...run("2026-11-29", 7, () => 60), ...run(TODAY, 2, () => 65) } }), TODAY);
    expect(deltaLine(w.metrics.recovery)).toBe("Up 5 pts on last week (rough: few days)");
    expect(deltaLine(w.metrics.strain)).toBe("No readings this week");
    expect(tabHeadline("insights", "review", { day: TODAY, days: [], today: null, sleepMin: null, hrv: null, rhr: null })).toEqual({ statement: "Week in review", detail: "Your Monday–Sunday, read in one glance." });
  });
});

describe("Week in review page", () => {
  const NOW = new Date("2026-12-03T12:00:00+09:00");
  it("shows the score cards, the week range and what moved", async () => {
    const pts = (n: number, v: number) => Array.from({ length: n }, (_, i) => ({ day: addDays(TODAY, -(n - 1 - i)), value: v }));
    invoke.mockImplementation((cmd?: string, a?: { tool?: string; args?: { key?: string } }) => {
      if (cmd !== "noop_query" || a?.tool !== "metric_series") return Promise.resolve(null);
      const key = a.args?.key;
      return Promise.resolve({ key, points: key === "recovery" ? pts(10, 64) : key === "strain" ? pts(10, 40) : key === "sleep_total_min" ? pts(10, 430) : [] });
    });
    render(<WeekReview now={NOW} />);
    expect(await screen.findByRole("heading", { name: "Recovery" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Effort" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sleep" })).toBeInTheDocument();
    expect(screen.getByText("Nov 30–Dec 6 · 4/7 days")).toBeInTheDocument();
    expect(screen.getByText("64%")).toBeInTheDocument();
    expect(screen.getByText("7h 10m")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "What moved" })).toBeInTheDocument();
  });
});
