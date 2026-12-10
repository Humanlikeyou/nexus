// Taisun 2026-12-09: journal rows stay put on a Yes / No tap; Stress refreshes every minute on NOOP's half-hour
// steps; skin temperature shows the reading in °C beside the change; Sleep debt follows the night shown.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { SleepDebtReport_Serialize } from "../../bindings.gen";
import type { NoopDailyMetric } from "../../types";
import { debtForNight } from "../noopMore";
import { jstDay } from "../noopPagesModel";
import { HealthR7, STRESS_EVERY_MS, StressR7 } from "./BodyR7";
import { MovesTab } from "./InsightsR7";

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); });

describe("Insights › journal", () => {
  it("answering a question does not move it (or any row) in the list", async () => {
    const today = jstDay(new Date());
    const rows = [
      { day: "2026-12-08", question: "Alcohol", answeredYes: false, notes: null, numericValue: null },
      { day: "2026-12-01", question: "Ate breakfast?", answeredYes: true, notes: null, numericValue: null },
      { day: "2026-11-20", question: "Caffeine", answeredYes: true, notes: null, numericValue: null },
    ];
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "noop_journal") return rows;
      if (cmd === "noop_journal_log") return null;
      throw new Error("not mocked");
    });
    render(<MovesTab />);
    const list = await screen.findByRole("list", { name: "Today's questions" });
    const order = () => within(list).getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(order()).toEqual(["Alcohol today", "Ate breakfast? today", "Caffeine today"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Caffeine today" })).getByRole("button", { name: "Yes" }));
    expect(await screen.findByText(`Saved: Caffeine Yes for today.`)).toBeInTheDocument();
    expect(order()).toEqual(["Alcohol today", "Ate breakfast? today", "Caffeine today"]);
    expect(within(screen.getByRole("group", { name: "Caffeine today" })).getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
    expect(invoke.mock.calls.find(([c]) => c === "noop_journal_log")?.[1]).toMatchObject({ day: today, question: "Caffeine", yes: true });
  });
});

describe("Body › Stress", () => {
  const stress = (lastLevel: number) => ({
    ok: true, day: "2026-12-09", dayMean: 1.2, highStressMinutes: 0, activityMaskedHours: 0, sustainedHigh: false, hrOnlyFallback: false, personal: false,
    hours: [{ hour: 9, level: 1.0, meanHr: 80, startTs: 1796774400 }, { hour: 10, level: lastLevel, meanHr: 90, startTs: 1796778000 }],
    timeline: [
      { hour: 9, level: 1.0, meanHr: 80, startTs: 1796774400 }, { hour: 9, level: 1.4, meanHr: 84, startTs: 1796776200 },
      { hour: 10, level: lastLevel, meanHr: 90, startTs: 1796778000 },
    ],
    peak: { hour: 10, level: lastLevel, meanHr: 90, startTs: 1796778000 },
  });
  it("catches up today's readings and re-scores every minute; the latest half-hour step moves", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    let level = 1.1;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_today_tail") return 12;
      if (cmd === "whoop_stress") return stress(level);
      throw new Error("not mocked");
    });
    render(<StressR7 onBreathe={() => {}} />);
    const latest = () => screen.getByText("Latest · 10:00").closest(".f7-tile")!.textContent;
    expect(await screen.findByText("Latest · 10:00")).toBeInTheDocument();
    expect(latest()).toContain("1.1");
    expect(screen.getByRole("img", { name: /^Stress curve through the day: 09:00 1\.0, 09:30 1\.4, 10:00 1\.1/ })).toBeInTheDocument();
    level = 2.3;
    await act(async () => { await vi.advanceTimersByTimeAsync(STRESS_EVERY_MS); });
    expect(latest()).toContain("2.3");
    expect(invoke.mock.calls.filter(([c]) => c === "whoop_today_tail")).toHaveLength(2);
    // Today's score (day = null) is re-read every minute; the six days before are read once for the week (0088).
    expect(invoke.mock.calls.filter(([c, a]) => c === "whoop_stress" && (a as { day: string | null }).day === null)).toHaveLength(2);
  });
  it("a failed refresh keeps the last reading on screen", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    let fail = false;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_today_tail") return 0;
      if (cmd === "whoop_stress") { if (fail) throw { kind: "x" }; return stress(1.1); }
      throw new Error("not mocked");
    });
    render(<StressR7 onBreathe={() => {}} />);
    expect(await screen.findByText("Latest · 10:00")).toBeInTheDocument();
    fail = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(STRESS_EVERY_MS); });
    expect(screen.getByText("Latest · 10:00")).toBeInTheDocument();
  });
});

describe("Body › Health › skin temperature", () => {
  it("shows the wrist reading in °C, with the change vs baseline underneath", async () => {
    invoke.mockRejectedValue({ kind: "x" });
    const day = (d: string, c: number | null, dev: number): NoopDailyMetric => ({
      day: d, source: "my-whoop-noop", totalSleepMin: null, efficiency: null, deepMin: null, remMin: null, lightMin: null, restingHr: null,
      avgHrv: null, recovery: null, strain: null, spo2Pct: null, skinTempDevC: dev, respRateBpm: null, skinTempC: c,
    });
    render(<HealthR7 days={[day("2026-12-08", 33.3, 1.31), day("2026-12-09", 34.2, 2.23)]} />);
    expect(await screen.findByText("+2.2 °C vs your baseline")).toBeInTheDocument();
    expect(screen.getByText("34.2")).toBeInTheDocument();
  });
});

describe("Sleep › debt by night", () => {
  const report = { ok: true, needMin: 480, debtMin: 29.2, nights: [], consistency: 0.8, debtSeries: [{ day: "2026-11-27", value: 121.2 }, { day: "2026-11-28", value: 0 }] } as unknown as SleepDebtReport_Serialize;
  it("the latest night uses today's ledger; an earlier night uses its own entry; a gap is unknown", () => {
    expect(debtForNight(report, "2026-12-09", true)).toBe(29.2);
    expect(debtForNight(report, "2026-11-27", false)).toBe(121.2);
    expect(debtForNight(report, "2026-11-28", false)).toBe(0);
    expect(debtForNight(report, "2026-11-18", false)).toBeNull();
  });
});
