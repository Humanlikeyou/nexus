// Finding your resonance pace automatically (Taisun 2026-12-09, pt438u): NOOP's breathing-pace test.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { usePaceTest } from "./PaceTest";
import { PACE_TEST, paceTestMinutes, paceTestStep, paceWindows, sweepLine } from "./strapControl";

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.useRealTimers());

describe("pace test plan", () => {
  it("NOOP's sweeps, two minutes a pace", () => {
    expect(PACE_TEST.quick).toEqual([4.5, 5.5, 6.5]);
    expect(PACE_TEST.full).toEqual([4.5, 5, 5.5, 6, 6.5, 7]);
    expect([paceTestMinutes("quick"), paceTestMinutes("full")]).toEqual([6, 12]);
    expect(paceTestStep(0, 3)).toEqual({ index: 0, left: 120, done: false });
    expect(paceTestStep(121, 3)).toEqual({ index: 1, left: 119, done: false });
    expect(paceTestStep(360, 3).done).toBe(true);
    expect(paceWindows(1000, [4.5, 5.5])).toEqual([{ bpm: 4.5, startTs: 1000, endTs: 1120 }, { bpm: 5.5, startTs: 1120, endTs: 1240 }]);
  });
  it("says what it found, or why it fell back", () => {
    expect(sweepLine({ didLock: true, lockedBpm: 5.5, scores: [{ bpm: 4.5, rsaAmplitude: 6 }, { bpm: 5.5, rsaAmplitude: 11.24 }, { bpm: 6.5, rsaAmplitude: 8 }] }))
      .toBe("Your resonance pace is 5.5 breaths a minute: your heart rate swung most with each breath there (11.2 bpm).");
    expect(sweepLine({ didLock: false, lockedBpm: 5.5, scores: [{ bpm: 4.5, rsaAmplitude: 6 }, { bpm: 5.5, rsaAmplitude: null }, { bpm: 6.5, rsaAmplitude: null }] }))
      .toMatch(/^Not enough clean beats to tell \(1 of 3 paces scored\)/);
  });
});

describe("usePaceTest", () => {
  it("paces each candidate, keeps live beats on, then scores the windows and adopts the winner", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T05:00:00Z"));
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "noop_settings") return { "biofeedback.resonanceBpm": 6, "biofeedback.resonanceLockedAt": 1_796_000_000 };
      if (cmd === "whoop_resonance_sweep") return { didLock: true, lockedBpm: 5.5, scores: [{ bpm: 4.5, rsaAmplitude: 6, rmssd: 30, cleanBeats: 80, scoredCycles: 6 }, { bpm: 5.5, rsaAmplitude: 9, rmssd: 35, cleanBeats: 80, scoredCycles: 7 }, { bpm: 6.5, rsaAmplitude: 7, rmssd: 32, cleanBeats: 80, scoredCycles: 9 }] };
      return { message: "", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null, checks: [] };
    });
    const paces: number[] = [];
    const onEnd = vi.fn();
    const { result } = renderHook(() => usePaceTest({ onPace: (b) => paces.push(b), onEnd }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current.locked).toEqual({ bpm: 6, at: 1_796_000_000 });
    act(() => result.current.start("quick"));
    expect(result.current.running).toBe(true);
    await act(async () => { vi.advanceTimersByTime(121_000); });
    expect(result.current.index).toBe(1);
    await act(async () => { vi.advanceTimersByTime(240_000); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(paces).toEqual([6, 4.5, 5.5, 6.5, 5.5]);
    const start = Date.parse("2026-12-09T05:00:00Z") / 1000;
    expect(invoke).toHaveBeenCalledWith("whoop_resonance_sweep", { windows: paceWindows(start, PACE_TEST.quick) }, undefined);
    const leases = invoke.mock.calls.filter(([c, a]) => c === "whoop_strap" && (a as { action: { kind: string } }).action.kind === "liveStream");
    expect(leases.length).toBeGreaterThanOrEqual(12);
    expect(result.current.running).toBe(false);
    expect(result.current.line).toMatch(/^Your resonance pace is 5.5/);
    expect(result.current.locked?.bpm).toBe(5.5);
  });
  it("stopping early saves nothing", async () => {
    invoke.mockResolvedValue(null);
    const { result } = renderHook(() => usePaceTest({ onPace: () => undefined, onEnd: () => undefined }));
    act(() => result.current.start("full"));
    act(() => result.current.cancel());
    expect(result.current.running).toBe(false);
    expect(result.current.line).toBe("Pace test stopped. Nothing was saved.");
    expect(invoke).not.toHaveBeenCalledWith("whoop_resonance_sweep", expect.anything(), undefined);
  });
});
