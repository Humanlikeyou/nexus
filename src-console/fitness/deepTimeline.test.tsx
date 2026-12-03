import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { TimelineSeries_Serialize } from "../bindings.gen";
import { DeepTimeline } from "./DeepTimeline";
import { DayTimelineCard } from "./HealthRound2";
import {
  axisLabels, clampWindow, dayWord, formatValue, gapFor, isFullDay, linePath, panWindow, realPoints, resolutionLabel, shiftDay,
  spanPct, stats, TIMELINE_METRICS, valueRange, zoomWindow,
} from "./deepTimelineModel";

const DAY0 = Date.parse("2026-12-01T00:00:00+09:00") / 1000;
const D = 86_400;

const series = (over: Partial<TimelineSeries_Serialize> = {}): TimelineSeries_Serialize => ({
  metric: "hr", day: "2026-12-01", dayStart: DAY0, dayEnd: DAY0 + D, windowStart: DAY0, windowEnd: DAY0 + D,
  points: [{ ts: DAY0 + 3600, value: 58 }, { ts: DAY0 + 3900, value: 62 }, { ts: DAY0 + 4200, value: 60 }],
  isRaw: false, bucketSeconds: 300, hrvWindowSeconds: null, unit: "bpm", emptyReason: null,
  sleep: { start: DAY0 - 7200, end: DAY0 + 6 * 3600, label: "8:00" }, workouts: [{ start: DAY0 + 17 * 3600, end: DAY0 + 18 * 3600, label: "Run" }],
  latestDay: "2026-12-01", today: "2026-12-03", source: "My WHOOP", ...over,
});

beforeEach(() => invoke.mockReset());

describe("Deep Timeline model", () => {
  it("offers NOOP's metric pills, without Oura Movement", () => {
    expect(TIMELINE_METRICS.map((m) => m.label)).toEqual(["Heart Rate", "Windowed rMSSD", "SpO₂", "Skin Temp", "Respiration", "Motion", "Band Sleep State"]);
  });

  it("zooms about the anchor, never past a minute or a day, and pans inside the 3-day bounds", () => {
    const day = { start: DAY0, end: DAY0 + D };
    const half = zoomWindow(day, 0.5, 0.5, DAY0);
    expect(half).toEqual({ start: DAY0 + D / 4, end: DAY0 + (3 * D) / 4 });
    expect(zoomWindow(day, 4, 0.5, DAY0)).toEqual(day);
    expect(isFullDay(zoomWindow(half, 2, 0.5, DAY0), DAY0)).toBe(true);
    const tight = zoomWindow({ start: DAY0, end: DAY0 + 100 }, 0.01, 0, DAY0);
    expect(tight.end - tight.start).toBe(60);
    expect(panWindow(half, 10, DAY0)).toEqual({ start: DAY0 + D / 2, end: DAY0 + D }); // can't pass the day's end
    expect(panWindow(half, -100, DAY0).start).toBe(DAY0 - 2 * D);
    expect(clampWindow({ start: DAY0 - 9 * D, end: DAY0 + 9 * D }, DAY0 - 2 * D, DAY0 + D)).toEqual({ start: DAY0 - 2 * D, end: DAY0 + D });
  });

  it("names the resolution honestly", () => {
    expect(resolutionLabel(series())).toBe("5-minute average");
    expect(resolutionLabel(series({ bucketSeconds: 30 }))).toBe("30-second average");
    expect(resolutionLabel(series({ isRaw: true, bucketSeconds: 1 }))).toBe("Raw · per second");
    expect(resolutionLabel(series({ points: [] }))).toBe("—");
  });

  it("formats values per metric and drops null points", () => {
    expect(formatValue("hr", 61.6)).toBe("62");
    expect(formatValue("skinTemp", 33.04)).toBe("33.0");
    expect(formatValue("spo2", 0.5)).toBe("0.50");
    expect(formatValue("bandSleepState", 2)).toBe("asleep");
    expect(realPoints([{ ts: 1, value: null }, { ts: 2, value: 3 }])).toEqual([{ ts: 2, value: 3 }]);
    expect(stats([{ ts: 1, value: 2 }, { ts: 2, value: 4 }])).toEqual({ min: 2, avg: 3, max: 4 });
    expect(valueRange([], "hr")).toEqual([40, 120]);
    expect(valueRange([{ ts: 1, value: 50 }], "hr")).toEqual([49, 51]);
  });

  it("breaks the line across a gap and steps the band sleep state", () => {
    const w = { start: 0, end: 1000 };
    const pts = [{ ts: 0, value: 0 }, { ts: 100, value: 1 }, { ts: 900, value: 0 }];
    const d = linePath(pts, w, [0, 1], 1000, 100, 120);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(linePath(pts.slice(0, 2), w, [0, 1], 1000, 100, 120, true)).toBe("M0.00,100.00H100.00V0.00");
    expect(gapFor({ bucketSeconds: 300, hrvWindowSeconds: null })).toBe(900);
    expect(gapFor({ bucketSeconds: 1, hrvWindowSeconds: 600 })).toBe(600);
  });

  it("places overlays inside the window and labels days and the axis", () => {
    expect(spanPct({ start: -100, end: 250 }, { start: 0, end: 1000 })).toEqual({ left: 0, width: 25 });
    expect(spanPct({ start: 2000, end: 3000 }, { start: 0, end: 1000 })).toBeNull();
    expect(dayWord("2026-12-03", "2026-12-03")).toBe("Today");
    expect(dayWord("2026-12-02", "2026-12-03")).toBe("Yesterday");
    expect(dayWord("2026-12-01", "2026-12-03")).toBe("Tue, Dec 1");
    expect(shiftDay("2026-12-01", -1)).toBe("2026-11-30");
    expect(axisLabels({ start: DAY0, end: DAY0 + D })).toEqual(["00:00", "06:00", "12:00", "18:00", "00:00"]);
    expect(axisLabels({ start: DAY0, end: DAY0 + 120 })[4]).toBe("00:02:00");
  });
});

describe("Deep Timeline page", () => {
  it("opens on the latest day, shows the resolution, overlays and stats, and re-reads per metric", async () => {
    invoke.mockImplementation((cmd?: string, args?: { metric: string }) => {
      if (cmd !== "noop_timeline_series") return Promise.resolve(null); // other modules' reads are not under test here
      return Promise.resolve(args?.metric === "hr" ? series() : series({ metric: "bandSleepState", points: [], emptyReason: "This strap doesn't report its own sleep state.", unit: "" }));
    });
    render(<DeepTimeline onBack={() => undefined} />);
    expect(await screen.findByText("5-minute average")).toBeInTheDocument();
    expect(invoke.mock.calls[0][1]).toMatchObject({ day: null, metric: "hr", startTs: null, endTs: null, targetPoints: 600 });
    expect(screen.getByText("Tue, Dec 1")).toBeInTheDocument();
    expect(screen.getByText("Source: My WHOOP")).toBeInTheDocument();
    expect(screen.getByText("Sleep 8:00")).toBeInTheDocument();
    expect(screen.getByText("Run")).toBeInTheDocument();
    expect(screen.getByRole("application", { name: /Heart Rate, 00:00–00:00: minimum 58 bpm, average 60 bpm, maximum 62 bpm/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next day" })).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: "Band Sleep State" }));
    expect(await screen.findByText("This strap doesn't report its own sleep state.")).toBeInTheDocument();
    expect(screen.getByText("No band sleep state here")).toBeInTheDocument();
    expect(invoke.mock.calls[invoke.mock.calls.length - 1][1]).toMatchObject({ day: "2026-12-01", metric: "bandSleepState" });
  });

  it("zoom asks for a narrower window; Reset goes back to the whole day; no future days", async () => {
    invoke.mockResolvedValue(series({ day: "2026-12-03", today: "2026-12-03" }));
    render(<DeepTimeline onBack={() => undefined} />);
    await screen.findByText("5-minute average");
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(invoke.mock.calls[invoke.mock.calls.length - 1][1]).toMatchObject({ startTs: DAY0 + D / 4, endTs: DAY0 + (3 * D) / 4 }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(invoke.mock.calls[invoke.mock.calls.length - 1][1]).toMatchObject({ startTs: null, endTs: null }));
  });

  it("a failed read says so in plain words, with Try again", async () => {
    invoke.mockRejectedValueOnce(new Error("Amara's health store isn't set up yet.")).mockResolvedValue(series());
    render(<DeepTimeline onBack={() => undefined} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("5-minute average")).toBeInTheDocument();
  });

  it("Today › Your day so far has one Open Deep Timeline control", async () => {
    invoke.mockResolvedValue([]);
    const open = vi.fn();
    render(<DayTimelineCard onOpenDeep={open} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open Deep Timeline" })[0]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("button", { name: "Open Deep Timeline" })).toHaveLength(1);
  });
});
