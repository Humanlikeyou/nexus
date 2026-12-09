import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../bridge", () => ({ invokeBound: async () => ({}) }));
import { TrainingSession } from "./training";
import type { MuseTelemetry } from "./telemetryStore";
import { useTraining } from "./useTraining";

const telemetry = { channels: {}, bands: {}, packetCount: 0, sampleCount: 0, lastPacketAt: null, channelLastPacketAt: {} } as unknown as MuseTelemetry;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Pause (N3 fixes): nothing is scored while paused, and the paused time is counted out", () => {
  it("stops the 500 ms scoring ticks on Pause and starts them again on Resume", async () => {
    const tick = vi.spyOn(TrainingSession.prototype, "tick");
    const { result } = renderHook(() => useTraining(() => telemetry, true));
    await act(async () => { await Promise.resolve(); });
    act(() => { result.current.setProtocolId("calm"); });
    act(() => { result.current.begin(); });
    act(() => { vi.advanceTimersByTime(2_000); });
    const before = tick.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    act(() => { result.current.pause(1_000); });
    expect(result.current.paused).toBe(true);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(tick.mock.calls.length).toBe(before);
    expect(result.current.pausedMs(4_000)).toBe(3_000);
    act(() => { result.current.resume(7_000); });
    expect(result.current.paused).toBe(false);
    expect(result.current.pausedMs(9_000)).toBe(6_000);
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(tick.mock.calls.length).toBeGreaterThan(before);
    // A new session starts with no paused time.
    act(() => { result.current.begin(); });
    expect(result.current.pausedMs(20_000)).toBe(0);
  });
});
