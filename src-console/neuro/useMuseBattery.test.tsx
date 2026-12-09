import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, cb: (e: { payload: unknown }) => void) => { handlers.set(name, cb); return () => handlers.delete(name); },
}));
import { useAuxFallback, useMuseBattery } from "./useMuseBattery";

const flush = () => act(async () => { await Promise.resolve(); });

describe("N3 headset events", () => {
  it("battery: null until the first muse-battery event, then the clamped percent", async () => {
    const { result } = renderHook(() => useMuseBattery());
    expect(result.current).toBeNull();
    await flush();
    act(() => handlers.get("muse-battery")?.({ payload: { battery_pct: 81.4 } }));
    expect(result.current).toBe(81.4);
    act(() => handlers.get("muse-battery")?.({ payload: { battery_pct: 140 } }));
    expect(result.current).toBe(100);
    act(() => handlers.get("muse-battery")?.({ payload: { battery_pct: "x" } }));
    expect(result.current).toBe(100);
  });

  it("AUX fallback: set by muse-aux-fallback for this session, cleared for the next", async () => {
    const { result, rerender } = renderHook(({ k }) => useAuxFallback(k), { initialProps: { k: 1 as unknown } });
    await flush();
    expect(result.current).toBe(false);
    act(() => handlers.get("muse-aux-fallback")?.({ payload: { preset: "p50" } }));
    expect(result.current).toBe(true);
    rerender({ k: 2 });
    await flush();
    expect(result.current).toBe(false);
  });
});
