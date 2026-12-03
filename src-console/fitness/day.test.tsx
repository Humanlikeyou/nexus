import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { SleepWindow } from "../bindings.gen";
import type { NoopDailyMetric } from "../types";
import { DayPage } from "./DayPage";
import { circularMeanSec, clockShiftMin, dayHeadline, dayView, habitualMidSleep, strainWord } from "./dayModel";

const TODAY = "2026-12-03";
const NOW = new Date("2026-12-03T15:00:00+09:00");
const metric = (over: Partial<NoopDailyMetric> = {}): NoopDailyMetric => ({ day: TODAY, source: "my-whoop-noop", totalSleepMin: 432, efficiency: 91, deepMin: 80, remMin: 100, lightMin: 220, restingHr: 52, avgHrv: 64, recovery: 74, strain: 45, spo2Pct: null, skinTempDevC: null, respRateBpm: null, ...over });
const at = (iso: string) => Date.parse(iso) / 1000;
/** `n` nights ending on consecutive days up to `last`, 23:30 → 07:00 JST (mid-sleep 03:15). */
const nights = (n: number, last = TODAY): SleepWindow[] => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.parse(`${last}T07:00:00+09:00`) - (n - 1 - i) * 864e5);
  const end = d.getTime() / 1000;
  return { day: new Date(end * 1000 + 9 * 3600e3).toISOString().slice(0, 10), startTs: end - 7.5 * 3600, endTs: end };
});

beforeEach(() => invoke.mockReset());

describe("Day model", () => {
  it("maps recovery to NOOP's optimal band and places today's strain against it", () => {
    const v = dayView({ today: metric(), todayKey: TODAY, sleepMin: 432, windows: nights(20) });
    expect(v.recovery).toEqual({ value: 74, word: "High" });
    expect(v.band).toEqual([14, 18]);
    expect(v.strain).toEqual({ s21: 9.5, word: "Moderate" });
    expect(v.against).toBe("below");
    expect(v.bandLine).toBe("Today's optimal strain is 14 to 18 of 21. You're at 9.5, below it.");
    expect(dayView({ today: metric({ recovery: 50, strain: 57 }), todayKey: TODAY, sleepMin: null, windows: [] })).toMatchObject({ band: [10, 14], against: "inside" });
    expect(dayView({ today: metric({ recovery: 20, strain: 70 }), todayKey: TODAY, sleepMin: null, windows: [] })).toMatchObject({ band: [4, 10], against: "above" });
  });

  it("says so when recovery or effort is missing, and never invents a band", () => {
    const noRec = dayView({ today: metric({ recovery: null }), todayKey: TODAY, sleepMin: null, windows: [] });
    expect(noRec.band).toBeNull();
    expect(noRec.against).toBeNull();
    expect(noRec.bandLine).toMatch(/No optimal band yet/);
    expect(noRec.recoveryNote).toMatch(/isn't scored yet today/);
    const noEff = dayView({ today: metric({ strain: null }), todayKey: TODAY, sleepMin: null, windows: [] });
    expect(noEff.bandLine).toBe("Today's optimal strain is 14 to 18 of 21. No effort recorded yet today.");
    // A stale snapshot day is not today's recovery.
    expect(dayView({ today: metric({ day: "2026-12-01" }), todayKey: TODAY, sleepMin: null, windows: [] }).recovery).toBeNull();
    expect(dayHeadline(noRec).statement).toBe("Recovery not scored yet");
    expect(dayHeadline(dayView({ today: metric(), todayKey: TODAY, sleepMin: null, windows: [] }))).toEqual({ statement: "74% recovery", detail: "Optimal strain today 14 to 18 of 21" });
  });

  it("strain words follow NOOP's cut points", () => {
    expect([strainWord(5.9), strainWord(6), strainWord(10), strainWord(14)]).toEqual(["Light", "Moderate", "Strenuous", "High"]);
  });

  it("habitual mid-sleep is a circular mean over 14+ nights, across midnight", () => {
    expect(circularMeanSec([23 * 3600, 1 * 3600])).toBe(0);
    expect(circularMeanSec([0, 12 * 3600])).toBeNull();
    expect(habitualMidSleep(nights(13))).toBeNull();
    expect(habitualMidSleep(nights(14))).toBe(3 * 3600 + 15 * 60);
    expect(clockShiftMin(1 * 3600, 23 * 3600)).toBe(120);
    expect(clockShiftMin(23 * 3600, 1 * 3600)).toBe(-120);
  });

  it("last night's span, mid-sleep and shift from the usual", () => {
    const ws = [...nights(20, "2026-12-02"), { day: TODAY, startTs: at("2026-12-03T00:30:00+09:00"), endTs: at("2026-12-03T08:00:00+09:00") }];
    const v = dayView({ today: metric(), todayKey: TODAY, sleepMin: 420, windows: ws });
    expect(v.sleep).toEqual({ span: "00:30 → 08:00", asleep: "7h 0m", mid: "04:15", habitual: "03:17", shift: "57m later than usual" });
    expect(dayView({ today: metric(), todayKey: TODAY, sleepMin: null, windows: nights(3) }).sleepNote).toBe("Your usual mid-sleep appears after 14 nights.");
    expect(dayView({ today: metric(), todayKey: TODAY, sleepMin: null, windows: nights(3, "2026-12-01") }).sleep).toBeNull();
  });
});

describe("Day page (Body › Day)", () => {
  it("renders recovery, strain against the band and last night", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_sleep_windows" ? nights(20) : null));
    render(<DayPage today={metric()} sleepMin={432} now={NOW} />);
    expect(screen.getByRole("heading", { name: "Recovery" })).toBeInTheDocument();
    expect(screen.getByText("74")).toBeInTheDocument();
    expect(screen.getByText("9.5")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Today's optimal strain is 14 to 18 of 21. You're at 9.5, below it." })).toBeInTheDocument();
    expect(await screen.findByText("23:30 → 07:00")).toBeInTheDocument();
    expect(screen.getAllByText("03:15")).toHaveLength(2);
    expect(screen.getByText("Mid-sleep was close to your usual.")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("noop_sleep_windows", { days: 90 }, undefined);
  });

  it("missing recovery and a failed sleep read say so plainly", async () => {
    invoke.mockImplementation((cmd?: string) => (cmd === "noop_sleep_windows" ? Promise.reject(new Error("store busy")) : Promise.resolve(null)));
    render(<DayPage today={metric({ recovery: null, strain: null })} sleepMin={null} now={NOW} />);
    expect(screen.getByText(/Recovery isn't scored yet today/)).toBeInTheDocument();
    expect(screen.getByText(/No optimal band yet/)).toBeInTheDocument();
    expect(await screen.findByText(/Sleep times couldn't be read right now/)).toBeInTheDocument();
  });
});
