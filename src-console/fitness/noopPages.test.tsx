import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { BREATH_PATTERNS, breathAt, clockOf, illnessModel, inAppAlerts, intakeToday, intervalAt, labMarkers, monitorRows, sleepExtrasModel, stressBand, stressModel, stressSummary } from "./noopPagesModel";
import { BreathePanel, DataPanel, HealthMonitorPanel, JournalLogCard, LabBookPanel, StressPanel, WorkoutForm } from "./NoopPages";
import { QuickLogCard } from "./HealthRound2";

const STRESS = { ok: true, day: "2026-12-02", personal: false, hours: [{ hour: 9, level: 0.6, meanHr: 70 }, { hour: 14, level: 2.4, meanHr: 95 }, { hour: 15, level: null }], dayMean: 1.5, peak: { hour: 14, level: 2.4 }, sustainedHigh: false, highStressMinutes: 60, activityMaskedHours: 1, hrOnlyFallback: false };
const ILL = { ok: true, day: "2026-12-02", days: 40, level: "mild", message: "mild", score: 1.2, copy: "A few signals are mildly up (RHR +7).", firedSignals: ["rhr", "skinTemp"] };
type Handler = (cmd: string, args?: unknown) => unknown;
const route = (h: Record<string, unknown>): Handler => (cmd) => { if (cmd in h) { const v = h[cmd]; return v instanceof Error ? Promise.reject(v.message) : Promise.resolve(v); } return Promise.reject("unknown"); };
beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("noop page models", () => {
  it("stress bands follow NOOP's 0–3 scale (high from 2.0)", () => {
    expect([stressBand(0.2), stressBand(1), stressBand(2), stressBand(null)]).toEqual(["calm", "some", "high", null]);
    const s = stressModel(STRESS)!;
    expect(s.covered).toBe(2);
    expect(stressSummary(s)).toBe("2 hours read, average 1.5 of 3 (some stress), highest at 14:00, 60 min high.");
    expect(stressModel({ ok: false })).toBeNull();
  });
  it("illness levels map to plain words and tones", () => {
    expect(illnessModel(ILL)).toMatchObject({ levelWord: "A few signals mildly up", tone: "warning", signals: ["rhr", "skinTemp"] });
    expect(illnessModel({ ok: true, level: "learningBaseline", days: 5 })).toMatchObject({ learning: true, days: 5 });
  });
  it("health monitor takes the latest non-null point", () => {
    const rows = monitorRows({ fitnessAge: [{ day: "a", value: 30 }, { day: "b", value: 29.4 }, { day: "c", value: null }], vo2max: [], bodyAge: [], vitality: [], sleepPerformance: [] });
    expect(rows[0]).toMatchObject({ label: "Fitness age", latest: 29.4, day: "b", values: [30, 29.4] });
    expect(rows[1].latest).toBeNull();
  });
  it("sleep extras: clock times and nap days", () => {
    expect(clockOf(23 * 3600 + 30 * 60)).toBe("23:30");
    expect(clockOf(-1800)).toBe("23:30");
    const x = sleepExtrasModel({ ok: true, naps: [{ day: "d1", count: 0, asleepMin: 0 }, { day: "d2", count: 1, asleepMin: 25 }], hoursVsNeeded: [{ day: "d2", sleptMin: 420, napMin: 25, pct: 95 }], bodyClock: { bedtimeSec: 83700, wakeSec: 25200, midsleepSec: 11700, habitualMidsleepSec: null } })!;
    expect(x.naps).toHaveLength(1);
    expect([x.bedtime, x.wake, x.habitualMid]).toEqual(["23:15", "07:00", null]);
  });
  it("intake totals count only today in JST", () => {
    const now = new Date("2026-12-02T03:00:00Z");
    const t = intakeToday([{ ts: Date.parse("2026-12-02T01:00:00Z") / 1000, kind: "water", amount: 250 }, { ts: Date.parse("2026-12-01T15:30:00Z") / 1000, kind: "caffeine", amount: 80 }, { ts: Date.parse("2026-12-01T10:00:00Z") / 1000, kind: "water", amount: 999 }], now);
    expect(t).toEqual({ waterMl: 250, caffeineMg: 80, entries: 2 });
  });
  it("breathe and interval timers step through phases", () => {
    const box = BREATH_PATTERNS[0];
    expect(breathAt(box, 0)).toEqual({ phase: "Breathe in", left: 4, round: 1 });
    expect(breathAt(box, 9)).toEqual({ phase: "Breathe out", left: 3, round: 1 });
    expect(breathAt(box, 16).round).toBe(2);
    const p = { workSec: 40, restSec: 20, rounds: 2 };
    expect(intervalAt(p, 0)).toMatchObject({ phase: "Work", left: 40, round: 1 });
    expect(intervalAt(p, 45)).toMatchObject({ phase: "Rest", left: 15 });
    expect(intervalAt(p, 100)).toMatchObject({ done: true });
  });
  it("lab markers group and sort readings", () => {
    const r = (marker: string, day: string, value: number) => ({ id: day + marker, markerKey: marker, category: "blood", day, value, valueText: null, unit: "ng/mL", source: "manual", note: null });
    const m = labMarkers([r("ferritin", "2026-02-01", 80), r("ferritin", "2026-01-01", 60), r("b12", "2026-01-01", 400)]);
    expect(m.map((x) => x.key)).toEqual(["b12", "ferritin"]);
    expect(m[1]).toMatchObject({ count: 2, values: [60, 80] });
    expect(m[1].latest.day).toBe("2026-02-01");
  });
  it("in-app alerts: illness, sustained stress, water", () => {
    const a = inAppAlerts({ stress: { ...stressModel(STRESS)!, sustained: true }, illness: illnessModel(ILL), hour: 16, waterMl: 0 });
    expect(a.map((x) => x.id)).toEqual(["illness", "stress", "water"]);
    expect(inAppAlerts({ stress: null, illness: illnessModel({ ok: true, level: "quiet" }), hour: 9 })).toEqual([]);
  });
});

describe("noop pages", () => {
  it("Stress shows hours, peak and the plain summary", async () => {
    invoke.mockImplementation(route({ whoop_stress: STRESS }));
    render(<StressPanel />);
    expect(await screen.findByRole("list", { name: "Stress by hour" })).toBeInTheDocument();
    expect(screen.getByText(/highest at 14:00/)).toBeInTheDocument();
    expect(screen.getByText("High stress · 2.4 · 95 bpm")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_stress", { day: null }, undefined);
  });
  it("Stress before the import says Needs wiring", async () => {
    invoke.mockRejectedValue("NOOP has not created its local health store yet.");
    render(<StressPanel />);
    expect(await screen.findByText("Needs wiring")).toBeInTheDocument();
  });
  it("Health shows the illness watch and monitor rows", async () => {
    invoke.mockImplementation(route({ whoop_illness: ILL, whoop_health_monitor: { fitnessAge: [{ day: "2026-12-01", value: 31.2 }], vo2max: [{ day: "2026-12-01", value: 44 }], bodyAge: [{ day: "2026-12-01", value: 33.4 }], vitality: [], sleepPerformance: [] } }));
    render(<HealthMonitorPanel />);
    expect(await screen.findByText("A few signals mildly up")).toBeInTheDocument();
    const tiles = await screen.findByLabelText("Health monitor");
    await waitFor(() => expect(tiles.textContent).toContain("33.4yrs"));
    expect(tiles.textContent).toContain("2026-12-01");
    // Round 4: fitness age and VO2max lead the Health monitor scene, so the Long-term card doesn't repeat them.
    expect(tiles.textContent).not.toContain("31.2yrs");
    expect(tiles.textContent).not.toContain("44.0ml/kg/min");
  });
  it("Log saves water, a workout in JST and a journal answer", async () => {
    invoke.mockImplementation(route({ noop_intake_log: [], noop_intake_add: [{ ts: Math.floor(Date.now() / 1000), kind: "water", amount: 250 }], noop_workout_add: null, noop_journal_log: null }));
    render(<><QuickLogCard /><WorkoutForm /><JournalLogCard /></>);
    fireEvent.click(screen.getByRole("button", { name: /Water/ }));
    await waitFor(() => expect(screen.getByRole("meter", { name: "Water today" })).toHaveAttribute("aria-valuenow", "250"));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workout" }));
    const start = Date.parse("2026-12-02T07:00:00+09:00") / 1000;
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_workout_add", { startTs: start, endTs: start + 1800, sport: "running", kcal: null, avgHr: null, notes: null }, undefined));
    expect(await screen.findByText(/Workout saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log answer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Alcohol" } });
    fireEvent.click(screen.getByRole("button", { name: "Log answer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_journal_log", expect.objectContaining({ question: "Alcohol", yes: true }), undefined));
  });
  it("Breathe counts down when started", () => {
    vi.useFakeTimers();
    try {
      render(<BreathePanel />);
      expect(screen.getByText(/Ready when you are/)).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole("button", { name: "Start" })[0]);
      act(() => { vi.advanceTimersByTime(5000); });
      expect(screen.getByText(/Hold · 3/)).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
  it("Lab Book lists markers only (lifting sessions moved to Training › Sessions)", async () => {
    invoke.mockImplementation(route({ noop_lab_book: [{ id: "1", markerKey: "ferritin", category: "blood", day: "2026-11-01", value: 80, valueText: null, unit: "ng/mL", source: "manual", note: null }], noop_lift_log: [{ startTs: Date.parse("2026-11-20T00:00:00Z") / 1000, endTs: 0, sport: "strength", source: "hevy", notes: null, sets: 12, volumeKg: 5400 }] }));
    render(<LabBookPanel />);
    expect(await screen.findByText("Ferritin")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Lab markers" })).toHaveTextContent("80 ng/mL");
    expect(screen.queryByText(/strength, 12 sets/)).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("noop_lift_log", undefined, undefined);
  });
  it("Data & app keeps strap alarms off and imports on this Mac", async () => {
    invoke.mockImplementation(route({ whoop_stress: STRESS, whoop_illness: ILL, whoop_sync_status: { state: "off", enabled: false }, whoop_score_status: { available: true, running: false, last: null }, noop_import_file: { ok: true, message: "Imported 2 readings (1 markers)" } }));
    render(<DataPanel />);
    expect(await screen.findByText("Illness watch: A few signals mildly up")).toBeInTheDocument();
    expect(screen.getByLabelText("Wake alarm (JST)")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Lab results CSV" }));
    expect(await screen.findByText("Imported 2 readings (1 markers)")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("noop_import_file", { kind: "labs" }, undefined);
  });
});
