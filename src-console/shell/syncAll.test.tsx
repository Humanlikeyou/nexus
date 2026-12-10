// Taisun 2026-12-10: "the refresh icon at the top right of the page is that thing actually working and can you combine
// that with the sync icon that's on the Fitness page". One Sync button: reloads the app, tells every page to re-read,
// and pulls the strap's newest readings.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { RELOAD_EVENTS, SyncAllButton } from "./SyncAllButton";

const status = (over: Partial<WhoopSyncStatus_Serialize> = {}): WhoopSyncStatus_Serialize => ({
  state: "live", reason: null, enabled: true, amaraOwns: true, noopRunning: "no", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0,
  batteryPct: 63, liveBpm: 72, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0,
  ...over,
} as WhoopSyncStatus_Serialize);

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); });

const mount = async (owns: boolean) => {
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "whoop_sync_status") return status({ amaraOwns: owns });
    if (cmd === "noop_battery_history") return [];
    if (cmd === "whoop_strap") return { message: "Syncing now." };
    return 0;
  });
  const onSync = vi.fn();
  render(<SyncAllButton syncedAt={Date.now()} onSync={onSync} />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return onSync;
};

describe("Toolbar Sync: one button for the app's data and the strap", () => {
  it("shows the strap's battery inside the dial and when the app last synced", async () => {
    await mount(true);
    const btn = await screen.findByRole("button", { name: /^Sync everything\. Strap: Connected · 72 bpm/ });
    expect(btn).toHaveTextContent("63");
    expect(btn).toHaveTextContent("Synced now");
  });

  it("Amara holds the strap: one click fires every page reload event and asks the strap for its history", async () => {
    const onSync = await mount(true);
    await screen.findByRole("button", { name: /Connected/ });
    const seen: string[] = [];
    const on = (e: Event) => seen.push(e.type);
    RELOAD_EVENTS.forEach((e) => window.addEventListener(e, on));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Sync everything/ })); });
    RELOAD_EVENTS.forEach((e) => window.removeEventListener(e, on));
    expect(seen).toEqual([...RELOAD_EVENTS]);
    expect(invoke.mock.calls.filter(([c]) => c === "whoop_strap").map(([, a]) => a)).toEqual([{ action: { kind: "syncNow" } }]);
    expect(onSync).toHaveBeenCalledWith("strap");
    expect(screen.getByRole("button", { name: /^Sync everything/ })).toHaveTextContent("Syncing");
  });

  it("NOOP holds the strap: a click brings NOOP's newest rows over instead and never writes to the strap", async () => {
    const onSync = await mount(false);
    await screen.findByRole("button", { name: /NOOP syncs the strap/ });
    invoke.mockClear();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Sync everything/ })); });
    expect(invoke.mock.calls.map(([c]) => c)).toContain("whoop_today_tail");
    expect(invoke.mock.calls.map(([c]) => c)).not.toContain("whoop_strap");
    expect(onSync).toHaveBeenCalledWith("noop");
  });
});
