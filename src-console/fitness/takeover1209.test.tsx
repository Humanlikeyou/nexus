// Taisun 2026-12-09: ready for Amara to own the strap (overview reads, driver series), a NOOP-style sync
// indicator, and a more detailed Deep Timeline (spread band, crosshair, stage strip, quick zoom, all lanes, live).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { TimelineSeries_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { DeepTimeline, LANES, LIVE_EVERY_MS } from "./DeepTimeline";
import { bandPath, coverage, extremes, pointAt, presetWindow, realPoints, selectionWindow, stageAt, valueRange } from "./deepTimelineModel";
import { dailyRows, mergeDays } from "./noopData";
import { CATCH_UP_EVERY_MS, StrapSyncIndicator } from "./StrapSyncIndicator";
import { syncView } from "./strapSyncModel";

const DAY0 = Date.parse("2026-12-01T00:00:00+09:00") / 1000;
const D = 86_400;
const series = (over: Partial<TimelineSeries_Serialize> = {}): TimelineSeries_Serialize => ({
  metric: "hr", day: "2026-12-01", dayStart: DAY0, dayEnd: DAY0 + D, windowStart: DAY0, windowEnd: DAY0 + D,
  points: [{ ts: DAY0 + 3600, value: 58, lo: 52, hi: 66 }, { ts: DAY0 + 3900, value: 62, lo: 55, hi: 71 }, { ts: DAY0 + 4200, value: 60, lo: 57, hi: 64 }],
  isRaw: false, bucketSeconds: 300, hrvWindowSeconds: null, unit: "bpm", emptyReason: null,
  sleep: { start: DAY0 - 7200, end: DAY0 + 6 * 3600, label: "8:00" }, workouts: [],
  latestDay: "2026-12-01", today: "2026-12-03", source: "My WHOOP", ...over,
});
const status = (over: Partial<WhoopSyncStatus_Serialize> = {}): WhoopSyncStatus_Serialize => ({
  state: "live", reason: null, enabled: true, amaraOwns: true, noopRunning: "no", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0,
  batteryPct: 63, liveBpm: 72, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0,
  ...over,
} as WhoopSyncStatus_Serialize);

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); });

describe("Mind–Body overview after the takeover: driver series include NOOP's / Amara's own days", () => {
  it("dailyRows reads the dailyMetric column; mergeDays lets the newer source win per day", async () => {
    invoke.mockResolvedValue([{ day: "2026-12-08", value: 51 }, { day: "2026-12-09", value: null }]);
    expect(await dailyRows("recovery", 365)).toEqual([{ day: "2026-12-08", value: 51 }]);
    expect(invoke.mock.calls[0][1]).toMatchObject({ key: "recovery", source: "daily", days: 365 });
    expect(mergeDays([{ day: "2026-05-26", value: 40 }, { day: "2026-12-08", value: 1 }], [{ day: "2026-12-08", value: 51 }])).toEqual([{ day: "2026-05-26", value: 40 }, { day: "2026-12-08", value: 51 }]);
    invoke.mockRejectedValue(new Error("no store"));
    expect(await dailyRows("hrv", 30)).toEqual([]);
  });
});

describe("Strap sync indicator (NOOP's ChargeSyncIndicator)", () => {
  const now = 1_796_780_000;
  it("syncing: a spinner with the chunk count and a Syncing label", () => {
    const v = syncView(status({ state: "syncing", chunksThisSession: 7 }), null, now);
    expect(v).toMatchObject({ kind: "syncing", center: "7", label: "Syncing" });
  });
  it("at rest: the ring is the battery, % inside, a bolt while charging, red when low", () => {
    expect(syncView(status(), null, now)).toMatchObject({ kind: "battery", center: "63", label: null, tone: "accent" });
    expect(syncView(status({ batteryPct: null }), { soc: 40, charging: true, ts: now - 60 }, now)).toMatchObject({ center: "40", charging: true });
    expect(syncView(status({ batteryPct: 9 }), null, now).tone).toBe("danger");
    expect(syncView(status({ batteryPct: null }), { soc: 40, charging: false, ts: now - 7 * 3600 }, now).kind).toBe("offline");
  });
  it("connecting, out of range, NOOP still open, and NOOP owning the strap say so", () => {
    expect(syncView(status({ state: "scanning" }), null, now)).toMatchObject({ kind: "pending", label: "Looking for strap" });
    expect(syncView(status({ state: "waiting" }), null, now)).toMatchObject({ kind: "battery", label: "Not in range", tone: "copper" });
    expect(syncView(status({ state: "blocked", noopRunning: "yes", reason: "NOOP is open." }), null, now)).toMatchObject({ label: "Quit NOOP", tone: "copper" });
    const noop = syncView(status({ amaraOwns: false, state: "blocked", batteryPct: null }), { soc: 62.6, charging: false, ts: now - 300 }, now);
    expect(noop).toMatchObject({ kind: "battery", center: "63", label: "NOOP" });
    expect(noop.title).toMatch(/NOOP syncs the strap/);
    expect(syncView(status({ amaraOwns: false }), null, now, true).kind).toBe("syncing");
  });
  it("while NOOP owns the strap it catches Amara up every minute and spins when rows arrive", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    let added = 0;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_sync_status") return status({ amaraOwns: false, state: "blocked", batteryPct: null });
      if (cmd === "noop_battery_history") return [{ ts: Math.floor(Date.now() / 1000) - 60, soc: 62.6, charging: false }];
      if (cmd === "whoop_today_tail") return added;
      throw new Error(cmd);
    });
    const open = vi.fn();
    render(<StrapSyncIndicator onOpen={open} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
    const btn = screen.getByRole("button", { name: /^Strap sync: NOOP syncs the strap/ });
    expect(btn).toHaveAttribute("data-kind", "battery");
    expect(btn).toHaveTextContent("63");
    added = 120;
    await act(async () => { await vi.advanceTimersByTimeAsync(CATCH_UP_EVERY_MS); });
    expect(screen.getByRole("button", { name: /^Strap sync: Bringing NOOP's newest readings/ })).toHaveAttribute("data-kind", "syncing");
    expect(screen.getByText("Syncing")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(screen.getByRole("button", { name: /Amara last brought NOOP's data over/ })).toHaveAttribute("data-kind", "battery");
    fireEvent.click(screen.getByRole("button", { name: /^Strap sync/ }));
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("once Amara owns the strap it never runs the NOOP catch-up, and shows the strap's own sync", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_sync_status") return status({ state: "syncing", chunksThisSession: 3 });
      if (cmd === "noop_battery_history") return [];
      return 0;
    });
    render(<StrapSyncIndicator />);
    await act(async () => { await vi.advanceTimersByTimeAsync(CATCH_UP_EVERY_MS + 1_100); });
    expect(screen.getByLabelText(/^Strap sync: Syncing the strap's history: 3 chunks so far/)).toHaveTextContent("3Syncing");
    expect(invoke.mock.calls.some(([c]) => c === "whoop_today_tail")).toBe(false);
  });
});

describe("Deep Timeline model, Round 8", () => {
  const pts = realPoints(series().points);
  const w = { start: DAY0, end: DAY0 + D };
  it("keeps each bucket's spread, fits it in the range and draws it as a band", () => {
    expect(pts[1]).toEqual({ ts: DAY0 + 3900, value: 62, lo: 55, hi: 71 });
    const [lo, hi] = valueRange(pts, "hr");
    expect(lo).toBeLessThan(52);
    expect(hi).toBeGreaterThan(71);
    expect(bandPath(pts, w, [50, 75], 1000, 100, 900)).toMatch(/^M.*Z$/);
    expect(bandPath(realPoints([{ ts: 1, value: 3 }, { ts: 2, value: 4 }]), { start: 0, end: 10 }, [0, 5], 100, 10, 120)).toBe("");
  });
  it("reads the point under the pointer (none over a gap), the low and the high, and coverage", () => {
    expect(pointAt(pts, DAY0 + 3950, 900)?.value).toBe(62);
    expect(pointAt(pts, DAY0 + 20_000, 900)).toBeNull();
    expect(extremes(pts)).toMatchObject({ min: { value: 58 }, max: { value: 62 } });
    expect(coverage(pts, { start: DAY0 + 3600, end: DAY0 + 4500 }, 300)).toBe(1);
    expect(coverage(pts, w, 300)).toBeCloseTo(900 / D);
  });
  it("quick zoom centres a span; Shift-drag maps a selection; stages are found by time", () => {
    expect(presetWindow(3600, DAY0 + 12 * 3600, DAY0)).toEqual({ start: DAY0 + 11.5 * 3600, end: DAY0 + 12.5 * 3600 });
    expect(selectionWindow(w, 0.75, 0.5, DAY0)).toEqual({ start: DAY0 + D / 2, end: DAY0 + (3 * D) / 4 });
    expect(stageAt([{ start: 10, end: 20, stage: "deep" }], 15)).toBe("deep");
    expect(stageAt([{ start: 10, end: 20, stage: "deep" }], 20)).toBeNull();
  });
});

describe("Deep Timeline page, Round 8", () => {
  const route = (over: Partial<TimelineSeries_Serialize> = {}) => (cmd: string, a?: { metric?: string; day?: string | null }) => {
    if (cmd === "noop_timeline_series") return Promise.resolve(series({ metric: a?.metric ?? "hr", ...over }));
    if (cmd === "noop_hypnogram") return Promise.resolve(a?.day === "2026-12-01" ? { day: "2026-12-01", startedAt: "", endedAt: "", segments: [{ start: DAY0 + 3000, end: DAY0 + 4000, stage: "deep" }, { start: DAY0 + 4000, end: DAY0 + 5000, stage: "rem" }] } : null);
    if (cmd === "whoop_today_tail") return Promise.resolve(10);
    return Promise.resolve(null);
  };
  const plot = () => screen.getByRole("application");
  const lastRead = () => { const r = invoke.mock.calls.filter(([c]) => c === "noop_timeline_series"); return r[r.length - 1]?.[1]; };
  const hoverAt = (ts: number) => {
    const el = plot();
    el.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 220, right: 1000, bottom: 220, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerMove(el, { clientX: ((ts - DAY0) / D) * 1000 });
  };

  it("the crosshair reads time, value, the bucket's range and the sleep stage; low and high are marked", async () => {
    invoke.mockImplementation(route());
    render(<DeepTimeline onBack={() => undefined} />);
    await screen.findByText("5-minute average");
    expect(await screen.findByRole("img", { name: "Sleep stages in this window: Deep, REM" })).toBeInTheDocument();
    hoverAt(DAY0 + 3900);
    expect(screen.getByText("01:05: 62 bpm, range 55 to 71, Deep sleep")).toBeInTheDocument();
    expect(screen.getByText("High 62 · 01:05")).toBeInTheDocument();
    expect(screen.getByText("Low 58 · 01:00")).toBeInTheDocument();
    expect(screen.getByText(/Shaded: low to high inside each average/)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "On the chart" })).getByText("Coverage")).toBeInTheDocument();
  });

  it("quick zoom asks for an hour around the pointer; Shift-drag zooms to the stretch", async () => {
    invoke.mockImplementation(route());
    render(<DeepTimeline onBack={() => undefined} />);
    await screen.findByText("5-minute average");
    hoverAt(DAY0 + 12 * 3600);
    fireEvent.click(screen.getByRole("button", { name: "1 h" }));
    await waitFor(() => expect(lastRead()).toMatchObject({ startTs: DAY0 + 11.5 * 3600, endTs: DAY0 + 12.5 * 3600 }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await screen.findByRole("button", { name: "Day" });
    const el = plot();
    el.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 220, right: 1000, bottom: 220, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(el, { clientX: 250, shiftKey: true, pointerId: 1 });
    fireEvent.pointerMove(el, { clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 500, pointerId: 1 });
    await waitFor(() => expect(lastRead()).toMatchObject({ startTs: DAY0 + D / 4, endTs: DAY0 + D / 2 }));
  });

  it("All metrics stacks one lane per signal on the same window", async () => {
    invoke.mockImplementation(route());
    render(<DeepTimeline onBack={() => undefined} />);
    await screen.findByText("5-minute average");
    fireEvent.click(screen.getByRole("radio", { name: "All metrics" }));
    await waitFor(() => {
      const asked = new Set(invoke.mock.calls.filter(([c, a]) => c === "noop_timeline_series" && a.targetPoints === 400).map(([, a]) => a.metric));
      expect([...asked].sort()).toEqual([...LANES].sort());
    });
    expect(screen.getByRole("application", { name: /^Every metric, 00:00–00:00/ })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Timeline metric" })).toBeNull();
  });

  it("today stays live: every minute it catches up and re-reads", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    invoke.mockImplementation(route({ day: "2026-12-03", today: "2026-12-03" }));
    render(<DeepTimeline onBack={() => undefined} />);
    expect(await screen.findByText("Live")).toBeInTheDocument();
    const reads = () => invoke.mock.calls.filter(([c]) => c === "noop_timeline_series").length;
    const before = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_EVERY_MS); });
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(invoke.mock.calls.some(([c]) => c === "whoop_today_tail")).toBe(true);
    expect(screen.getByText(/^Live · updated/)).toBeInTheDocument();
  });
});
