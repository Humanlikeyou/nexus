import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { StrapPanel, strapKind, strapTone } from "../fitness/StrapPanel";
import { sensorStatus } from "./hrSensorModel";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as helpCopy.test.tsx)
import viewSource from "./HealthDataView.tsx?raw";

const sync = (over: Record<string, unknown> = {}) => ({ state: "off", reason: null, enabled: true, amaraOwns: false, noopRunning: "yes", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0, batteryPct: 64, liveBpm: 62, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0, ...over });

beforeEach(() => invoke.mockReset());

describe("Health data › Devices (modern pass, decision 0073)", () => {
  it("strap card: pill tone and the line under the name", () => {
    expect(strapTone(sync({ amaraOwns: true, state: "live" }))).toBe("ok");
    expect(strapTone(sync({ amaraOwns: true, state: "syncing" }))).toBe("ok");
    expect(strapTone(sync())).toBe("wait");
    expect(strapTone(sync({ amaraOwns: true, state: "off" }))).toBe("off");
    expect(strapKind(sync())).toBe("WHOOP strap · NOOP owns it");
    expect(strapKind(sync({ amaraOwns: true, firmware: "41.17.1.0" }))).toBe("WHOOP · firmware 41.17.1.0 · Amara owns it");
  });

  it("strap card shows the strap's own name, a status pill and three figures", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_battery_history" ? [] : sync({ strapName: "Taisun WHOOP" })));
    render(<StrapPanel />);
    expect(await screen.findByRole("heading", { name: "Taisun WHOOP" })).toBeInTheDocument();
    expect(screen.getByText("NOOP still syncs your strap")).toBeInTheDocument();
    expect(screen.getByText("64%")).toBeInTheDocument();
    expect(screen.getByText("62 bpm")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Taisun WHOOP" })).toHaveAttribute("data-tone", "wait");
  });

  it("heart-rate monitor pill", () => {
    expect(sensorStatus(null)).toEqual({ label: "None yet", tone: "off" });
    expect(sensorStatus({ state: "idle", saved: { id: "a", name: "x" } })).toEqual({ label: "Not connected", tone: "off" });
    expect(sensorStatus({ state: "live", saved: null })).toEqual({ label: "Connected · live", tone: "ok" });
    expect(sensorStatus({ state: "error", saved: null }).tone).toBe("wait");
  });

  it("both devices sit once, side by side, under Devices; the owner switch stays in the WHOOP section", () => {
    const view = viewSource as string;
    const devices = view.slice(view.indexOf('<Group id="hd-devices" title="Devices">'), view.indexOf('<Group id="hd-strap"'));
    expect(devices).toContain("<StrapPanel />");
    expect(devices).toContain("<HeartRateSensorGroup />");
    expect(view.match(/<StrapPanel \/>/g)).toHaveLength(1);
    expect(view.match(/<HeartRateSensorGroup \/>/g)).toHaveLength(1);
    expect(view.slice(view.indexOf('<Group id="hd-strap"'))).toContain("<NoopTakeoverGroup />");
  });
});
