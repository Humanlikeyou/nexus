import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { nameError, STRAP_DETAILS_EMPTY, strapConnected, strapFacts } from "./strapDevice";
import { NoopTakeoverGroup } from "../settings/NoopTakeoverGroup";

const sync = (over: Partial<WhoopSyncStatus_Serialize> = {}): WhoopSyncStatus_Serialize => ({ state: "live", reason: null, enabled: true, amaraOwns: true, noopRunning: "no", lastSyncAt: 1, lastChunkRows: 0, chunksThisSession: 1, batteryPct: 80, liveBpm: null, liveAt: null, strapName: "WHOOP 4C0001", firmware: "41.17.3.0", liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0, ...over });
const SAVED = { selectedWhoopModel: "WHOOP 4.0", "noop.lastFirmware": "41.16.6.0" };

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

describe("Strap details model (NOOP #19 #20)", () => {
  it("shows only the model and firmware NOOP saved, trimmed, while NOOP owns the strap", () => {
    expect(strapFacts({ selectedWhoopModel: " WHOOP 4.0 ", "noop.lastFirmware": "41.17.3.0", "profile.heightCm": 180 })).toEqual([
      { label: "Model", value: "WHOOP 4.0", live: false },
      { label: "Firmware", value: "41.17.3.0", live: false },
    ]);
  });

  it("live name and firmware win once Amara reads them; the model stays NOOP's", () => {
    expect(strapFacts(SAVED, sync())).toEqual([
      { label: "Name", value: "WHOOP 4C0001", live: true },
      { label: "Model", value: "WHOOP 4.0", live: false },
      { label: "Firmware", value: "41.17.3.0", live: true },
    ]);
    expect(strapFacts(SAVED, sync({ firmware: null, strapName: null })).map((f) => [f.label, f.live])).toEqual([["Model", false], ["Firmware", false]]);
  });

  it("never guesses: missing, empty, non-text or odd values show nothing", () => {
    expect(strapFacts(null)).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: "", "noop.lastFirmware": "  " })).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: 4, "noop.lastFirmware": true })).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: "<b>x</b>", "noop.lastFirmware": "1.2 beta; rm" })).toEqual([]);
    expect(strapFacts({}, sync({ strapName: "\u0007bell", firmware: "x".repeat(30) }))).toEqual([]);
  });

  it("connected means Amara owns the strap and the link is up", () => {
    expect(strapConnected(sync())).toBe(true);
    expect(strapConnected(sync({ state: "syncing" }))).toBe(true);
    expect(strapConnected(sync({ state: "waiting" }))).toBe(false);
    expect(strapConnected(sync({ amaraOwns: false }))).toBe(false);
    expect(strapConnected(null)).toBe(false);
  });

  it("names follow NOOP's 24-byte limit", () => {
    expect(nameError("  ")).toBe("Enter a name.");
    expect(nameError("Taisun's strap")).toBeNull();
    expect(nameError("x".repeat(25))).toBe("Use 24 characters or fewer.");
    expect(nameError("é".repeat(13))).toBe("Use 24 characters or fewer.");
    expect(nameError("Strap ✓")).toMatch(/simple punctuation/);
  });
});

describe("Strap details on Settings › Health data", () => {
  it("while NOOP owns the strap: imported values once, and no strap controls", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_settings" ? SAVED : cmd === "whoop_sync_status" ? sync({ amaraOwns: false, state: "blocked", strapName: null, firmware: null }) : null));
    render(<NoopTakeoverGroup />);
    expect(await screen.findByText("41.16.6.0")).toBeInTheDocument();
    expect(screen.getAllByText("Strap details")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /rename strap|list flags|ask the strap|read again/i })).toBeNull();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("whoop_strap");
  });

  it("before an import it says where the details come from", async () => {
    invoke.mockImplementation((cmd: string) => (cmd === "noop_settings" ? Promise.reject("NOOP's settings haven't been imported yet.") : Promise.resolve(null)));
    render(<NoopTakeoverGroup />);
    const row = await screen.findByText(STRAP_DETAILS_EMPTY);
    expect(within(row.closest("li, div") as HTMLElement).getByText("Model and firmware")).toBeInTheDocument();
  });

  it("once Amara owns the strap: live values, and rename goes through the sheet to whoop_strap", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "noop_settings") return Promise.resolve(SAVED);
      if (cmd === "whoop_sync_status") return Promise.resolve(sync());
      if (cmd === "whoop_strap") return Promise.resolve({ message: "Renamed. Your strap restarts to apply the new name.", name: "Dojo", firmware: null, flags: [], flagsComplete: false, rawHex: null });
      return Promise.resolve(null);
    });
    render(<NoopTakeoverGroup />);
    expect(await screen.findByText("WHOOP 4C0001")).toBeInTheDocument();
    expect(screen.getByText("41.17.3.0")).toBeInTheDocument();
    expect(screen.queryByText("41.16.6.0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rename strap" }));
    const sheet = await screen.findByRole("dialog", { name: "Rename strap" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(await within(sheet).findByText("Enter a name.")).toBeInTheDocument();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("whoop_strap");
    fireEvent.change(within(sheet).getByLabelText("New name"), { target: { value: " Dojo " } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(await screen.findByText("Renamed. Your strap restarts to apply the new name.")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "rename", name: "Dojo" } }, undefined);
  });

  it("feature flags list names only; body location shows the raw reply; failures read friendly", async () => {
    let reply: unknown = { message: "2 feature flags, names only (Amara reads no values and changes nothing).", name: null, firmware: null, flags: ["hr_broadcast", "sleep_v2"], flagsComplete: true, rawHex: null };
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "noop_settings") return Promise.resolve(SAVED);
      if (cmd === "whoop_sync_status") return Promise.resolve(sync());
      if (cmd === "whoop_strap") return reply instanceof Error ? Promise.reject(reply.message) : Promise.resolve(reply);
      return Promise.resolve(null);
    });
    render(<NoopTakeoverGroup />);
    fireEvent.click(await screen.findByRole("button", { name: "List flags" }));
    expect(await screen.findByText("hr_broadcast")).toBeInTheDocument();
    expect(screen.getByText("Flags the strap listed")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "featureFlags" } }, undefined);
    reply = { message: "The strap answered (result 1).", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: "01 02 0a" };
    fireEvent.click(screen.getByRole("button", { name: "Ask the strap" }));
    expect(await screen.findByText("01 02 0a")).toBeInTheDocument();
    reply = new Error("Amara isn't connected to the strap right now.");
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/\S/));
    expect(screen.getByRole("status").textContent).not.toMatch(/undefined|panicked|Error:/);
  });
});
