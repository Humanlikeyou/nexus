// Taisun 2026-12-09: buzz didn't work, Settings strap buttons did nothing, Breathe didn't buzz with the breath,
// and the wording said "not connected" after Amara took the strap. NOOP parity for the strap's haptics.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { NoopTakeoverGroup, STRAP_REFRESH_MS } from "../settings/NoopTakeoverGroup";
import { StrapControlsGroup, nextAt, wakeWindow } from "../settings/StrapControlsGroup";
import { toWhoop } from "../standalone/liveAdapter";
import { BREATH_LOOPS, buzzTimeNow, CALM, calmStep, hapticClockPulses, rampedDelta, resonanceStages } from "./strapControl";

const status = (over: Partial<WhoopSyncStatus_Serialize> = {}): WhoopSyncStatus_Serialize => ({
  state: "live", reason: null, enabled: true, amaraOwns: true, noopRunning: "no", lastSyncAt: 1_796_787_000, lastChunkRows: 10, chunksThisSession: 2,
  batteryPct: 59, liveBpm: null, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0,
  ...over,
} as WhoopSyncStatus_Serialize);
const actions = () => invoke.mock.calls.filter(([c]) => c === "whoop_strap").map(([, a]) => (a as { action: unknown }).action);

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); });

describe("NOOP engines, ported", () => {
  it("HapticClock: tens long, units short, hour block then minute block, ends on a buzz", () => {
    const p = hapticClockPulses(12, 34);
    expect(p.map((x) => (x.long ? "L" : "s"))).toEqual(["L", "s", "s", "L", "L", "L", "s", "s", "s", "s"]);
    expect(p[0].gapMs).toBe(900); // tens group → units group
    expect(p[2].gapMs).toBe(1500); // hour block → minute block
    expect(p[p.length - 1].gapMs).toBe(0);
    expect(hapticClockPulses(13, 5).filter((x) => !x.long)).toHaveLength(6); // 12-hour: 1 o'clock (1 short) + 5 short
    expect(hapticClockPulses(0, 0, true)).toEqual([]);
  });
  it("buzzes the time with stacked loops for the long pulses", () => {
    vi.useFakeTimers();
    const fired: number[] = [];
    const r = buzzTimeNow(new Date("2026-12-09T03:21:00Z"), false, (l) => fired.push(l)); // 12:21 JST
    vi.runAllTimers();
    expect(r.pulses).toBe(6);
    expect(fired).toEqual([2, 1, 1, 2, 2, 1]);
  });
  it("breath cues: inhale one light loop, exhale two, holds silent (NOOP BreathPacer)", () => {
    expect(BREATH_LOOPS).toEqual({ in: 1, out: 2, hold: 0 });
    expect(resonanceStages(6)).toEqual([{ kind: "in", sec: 5 }, { kind: "out", sec: 5 }]);
  });
  it("Calm me (NOOP HRDownPacer): trails the heart a few bpm below, floors, settles and times out", () => {
    expect(rampedDelta(0)).toBe(3);
    expect(rampedDelta(240)).toBe(8);
    expect(calmStep(80, 0)).toMatchObject({ stop: false, targetBpm: 77, intervalMs: Math.round(60000 / 77) });
    expect(calmStep(80, 120)).toMatchObject({ targetBpm: 72 });
    expect(calmStep(52, 10, { ...CALM, calmTargetBpm: 40 })).toMatchObject({ targetBpm: 50 });
    expect(calmStep(59, 30)).toMatchObject({ stop: true, stopReason: "settled" });
    expect(calmStep(80, 181)).toMatchObject({ stop: true, stopReason: "timeout" });
    expect(calmStep(null, 5)).toMatchObject({ stop: true, stopReason: "invalidHR" });
  });
});

describe("Settings › Strap controls", () => {
  it("next alarm time is the coming HH:MM in JST", () => {
    const now = new Date("2026-12-09T03:00:00Z"); // 12:00 JST
    expect(nextAt("13:30", now)).toBe(Date.parse("2026-12-09T13:30:00+09:00") / 1000);
    expect(nextAt("07:00", now)).toBe(Date.parse("2026-12-10T07:00:00+09:00") / 1000);
    expect(nextAt("7:5", now)).toBeNull();
    expect(nextAt("25:00", now)).toBeNull();
  });
  it("Buzz, Sync now, Stop and the alarm send the strap's commands; replies are shown", async () => {
    invoke.mockImplementation(async (cmd: string, a?: { action?: { kind: string } }) => {
      if (cmd === "whoop_strap_alarm") return null;
      if (cmd === "whoop_strap") return { message: { buzz: "Buzzed the strap.", syncNow: "Syncing now.", stopHaptics: "Stopped the buzz.", setAlarm: "Alarm set for 07:00.", disableAlarm: "Alarm off." }[a!.action!.kind] ?? "", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null, checks: [] };
      return null;
    });
    render(<StrapControlsGroup sync={status()} />);
    fireEvent.click(screen.getByRole("button", { name: "Buzz" }));
    expect(await screen.findByText("Buzzed the strap.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(await screen.findByText("Syncing now.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped the buzz.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Set alarm" }));
    expect(await screen.findByText("Alarm set for 07:00.")).toBeInTheDocument();
    expect(screen.getByText(/^Set for /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Alarm off.")).toBeInTheDocument();
    expect(actions().map((x) => (x as { kind: string }).kind)).toEqual(["buzz", "syncNow", "stopHaptics", "setAlarm", "disableAlarm"]);
  });
  it("smart wake: NOOP's switch starts it, the window goes with the alarm (5-60 min)", async () => {
    expect([wakeWindow("30"), wakeWindow("4"), wakeWindow("61"), wakeWindow("x")]).toEqual([30, null, null, null]);
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "noop_settings") return { "behavior.smartAlarmEnabled": true };
      if (cmd === "whoop_strap") return { message: "Smart wake set.", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null, checks: [] };
      return null;
    });
    render(<StrapControlsGroup sync={status()} />);
    const sw = await screen.findByRole("switch", { name: "Smart wake" });
    await vi.waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
    fireEvent.change(screen.getByLabelText("Wake window"), { target: { value: "90" } });
    expect(screen.getByRole("button", { name: "Set alarm" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Wake window"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Set alarm" }));
    expect(await screen.findByText("Smart wake set.")).toBeInTheDocument();
    expect(actions()).toEqual([expect.objectContaining({ kind: "setAlarm", window: 20 })]);
    expect(screen.getByText(/^Smart wake from /)).toBeInTheDocument();
    fireEvent.click(sw);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_settings_set", { key: "behavior.smartAlarmEnabled", value: false }, undefined));
  });
  it("owned but not connected: the controls say why and wait, nothing is sent", () => {
    invoke.mockResolvedValue(null);
    render(<StrapControlsGroup sync={status({ state: "waiting", reason: "The strap wasn't found nearby." })} />);
    expect(screen.getByText(/Amara has the strap but isn't connected right now \(The strap wasn't found nearby.\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buzz" })).toBeDisabled();
  });
  // Taisun 2026-12-10: Sync now said "not connected" while the page still showed the strap connected.
  it("Settings › Health data re-reads the link while open: a drop turns Sync now off within seconds", async () => {
    vi.useFakeTimers();
    let link = status();
    invoke.mockImplementation(async (cmd: string) => (cmd === "whoop_sync_status" ? link : cmd === "noop_settings" ? {} : null));
    render(<NoopTakeoverGroup />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
    link = status({ state: "waiting", reason: "The strap disconnected; reconnecting." });
    await act(async () => { await vi.advanceTimersByTimeAsync(STRAP_REFRESH_MS); });
    expect(screen.getByRole("button", { name: "Sync now" })).toBeDisabled();
    expect(screen.getByText(/isn't connected right now \(The strap disconnected; reconnecting.\)/)).toBeInTheDocument();
  });
  it("a strap action that fails re-reads the link at once, so a stale Connected corrects itself", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_strap") throw "Amara isn't connected to the strap right now.";
      return null;
    });
    const onChanged = vi.fn();
    render(<StrapControlsGroup sync={status()} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
  it("NOOP still owns the strap: no controls", () => {
    invoke.mockResolvedValue(null);
    const { container } = render(<StrapControlsGroup sync={status({ amaraOwns: false, state: "blocked" })} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Settings › WHOOP 4 panel reads Amara's own link once it owns the strap", () => {
  const row = { owner: "amara" as const, storeFound: true, lastSampleAt: 1_796_787_000, gaps14d: 0 };
  const now = 1_796_787_300_000;
  it("connected, battery, last sync and live heart rate come from the strap, not 'Not connected'", () => {
    const w = toWhoop(row, now, status({ liveBpm: 71, liveAt: now / 1000 - 3 }), null);
    expect(w.state).toBe("live");
    const v = (w as { value: { connected: boolean; batteryPct: number | null; lastSync: string; liveHr: string; liveNote: string } }).value;
    expect(v).toMatchObject({ connected: true, batteryPct: 59, lastSync: "Synced 5 min ago", liveHr: "live", liveNote: "71 bpm from the strap" });
  });
  it("owned but reconnecting says so with the reason, and still knows the battery from the store", () => {
    const w = toWhoop(row, now, status({ state: "waiting", reason: "The strap wasn't found nearby.", batteryPct: null }), { soc: 62.6, charging: false, ts: now / 1000 - 600 });
    const v = (w as { value: { connected: boolean; batteryPct: number | null; liveNote: string } }).value;
    expect(v).toMatchObject({ connected: false, batteryPct: 63, liveNote: "The strap wasn't found nearby." });
  });
  it("disconnected, the strap's own battery number is labelled as its last reading", () => {
    const w = toWhoop(row, now, status({ state: "waiting", reason: "The strap disconnected; reconnecting." }), null);
    expect((w as { value: { batteryPct: number | null; batteryNote: string } }).value).toMatchObject({ batteryPct: 59, batteryNote: "last reading from the strap" });
    const live = toWhoop(row, now, status(), null);
    expect((live as { value: { batteryNote: string } }).value.batteryNote).toBe("from the strap");
  });
});

describe("Breathe buzzes the strap with each breath", () => {
  it("Test buzz and the per-phase cues go to the strap when it is connected", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setInterval", "clearInterval", "Date"] });
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "whoop_sync_status") return status();
      if (cmd === "noop_rr_recent") return { beats: [], rmssdMs: null, meanRrMs: null, newestRrAt: null, source: "x" };
      if (cmd === "whoop_strap") return { message: "Buzzed the strap.", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null, checks: [] };
      return null;
    });
    const { BreatheStudio } = await import("./Round3");
    render(<BreatheStudio />);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(screen.getByText("Strap connected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Test buzz" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(actions()).toContainEqual({ kind: "buzz" });
    invoke.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Start Coherence 5.5" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); }); // Coherence 5.5: in at 0, out at 5.5 s
    const kinds = actions();
    expect(kinds[0]).toEqual({ kind: "haptic", loops: 1 });
    expect(kinds).toContainEqual({ kind: "haptic", loops: 2 });
    expect(within(screen.getByRole("group", { name: "Breathing mode" })).getByRole("button", { name: "Calm me" })).toBeDisabled(); // not mid-session
  });
});

describe("Neuro › Biofeedback opens Find my pace here (Neuro redesign N2)", () => {
  it("BreatheStudio can open on Resonance, where Find my pace runs", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "whoop_sync_status" ? status() : null));
    const { BreatheStudio } = await import("./Round3");
    render(<BreatheStudio initialMode="resonance" />);
    expect(within(screen.getByRole("group", { name: "Breathing mode" })).getByRole("button", { name: "Resonance" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Find my pace")).toBeInTheDocument();
  });
});
