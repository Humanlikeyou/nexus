import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { HeartRateSensorGroup } from "./HeartRateSensorGroup";
import { HR_SENSOR_EMPTY, contactLabel, liveBpm, sensorActive, sensorFacts, sensorLine, signalLabel } from "./hrSensorModel";

const NOW = 1_800_000_000;
const base = { state: "idle", reason: null, saved: null, found: [], connectedName: null, bpm: null, at: null, rrMs: [], rrBeats: 0, batteryPct: null, contact: null, keeping: false };
const st = (over: Record<string, unknown> = {}) => ({ ...base, ...over });
const SAVED = { id: "A1", name: "Taisun's Body Tracker" };

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

describe("Other heart-rate monitors › model (NOOP #23)", () => {
  it("says what the sensor is doing in plain words", () => {
    expect(sensorLine(null, NOW)).toBe("Checking…");
    expect(sensorLine(st(), NOW)).toBe(HR_SENSOR_EMPTY);
    expect(sensorLine(st({ saved: SAVED }), NOW)).toBe("Not connected");
    expect(sensorLine(st({ state: "scanning" }), NOW)).toBe("Looking for sensors nearby…");
    expect(sensorLine(st({ state: "connecting", saved: SAVED }), NOW)).toBe("Connecting…");
    expect(sensorLine(st({ state: "live", saved: SAVED, bpm: 61, at: NOW - 2 }), NOW)).toBe("61 bpm, live");
    expect(sensorLine(st({ state: "live", saved: SAVED, bpm: 61, at: NOW - 30 }), NOW)).toBe("Connected. Waiting for a reading…");
    expect(sensorLine(st({ state: "error", reason: "Taisun's Body Tracker wasn't found nearby." }), NOW)).toBe("Taisun's Body Tracker wasn't found nearby.");
  });

  it("only a fresh reading counts as live, and only while connected", () => {
    expect(liveBpm(st({ state: "live", bpm: 70, at: NOW - 5 }), NOW)).toBe(70);
    expect(liveBpm(st({ state: "live", bpm: 70, at: NOW - 6 }), NOW)).toBeNull();
    expect(liveBpm(st({ state: "idle", bpm: 70, at: NOW }), NOW)).toBeNull();
    expect(sensorActive(st({ state: "live" }))).toBe(true);
    expect(sensorActive(st({ state: "error" }))).toBe(false);
  });

  it("shows only figures the sensor sent", () => {
    expect(sensorFacts(st({ state: "idle", batteryPct: 80 }))).toEqual([]);
    expect(sensorFacts(st({ state: "live", rrMs: [990, 1004], batteryPct: 80, contact: "detected", keeping: true }))).toEqual([
      { label: "Beat to beat", value: "1004 ms" },
      { label: "Battery", value: "80%" },
      { label: "Contact", value: "On skin" },
      { label: "Kept in Amara's health store", value: "Yes, separate from the WHOOP" },
    ]);
    expect(sensorFacts(st({ state: "live" })).map((f) => f.label)).toEqual(["Kept in Amara's health store"]);
    expect(contactLabel("notSupported")).toBeNull();
    expect(contactLabel("notDetected")).toMatch(/fit/);
    expect([signalLabel(-50), signalLabel(-70), signalLabel(-95), signalLabel(null)]).toEqual(["Close by", "Nearby", "Far away", "Signal unknown"]);
  });
});

describe("Other heart-rate monitors › card (NOOP #23)", () => {
  it("does nothing over Bluetooth until a button is pressed", async () => {
    invoke.mockResolvedValue(st());
    render(<HeartRateSensorGroup now={() => NOW} />);
    expect(await screen.findByText(HR_SENSOR_EMPTY)).toBeInTheDocument();
    expect(invoke.mock.calls.map((c) => c[1])).toEqual([{ action: { kind: "status" } }]);
    expect(screen.getAllByText("Heart-rate monitor")).toHaveLength(1);
  });

  it("Find lists nearby sensors; Connect remembers the one picked", async () => {
    invoke.mockImplementation((_c: string, a: { action: { kind: string } }) => Promise.resolve(
      a.action.kind === "find" ? st({ found: [{ id: "A1", name: "Taisun's Body Tracker", rssi: -55 }] })
        : a.action.kind === "connect" ? st({ state: "connecting", saved: SAVED }) : st()));
    render(<HeartRateSensorGroup now={() => NOW} />);
    fireEvent.click(await screen.findByRole("button", { name: "Find" }));
    expect(await screen.findByText("Close by")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("hr_sensor", { action: { kind: "connect", id: "A1" } }, undefined));
    expect(await screen.findByText("Connecting…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
  });

  it("live: shows bpm and figures; Forget only when not connected", async () => {
    invoke.mockResolvedValue(st({ state: "live", saved: SAVED, connectedName: SAVED.name, bpm: 58, at: NOW, rrMs: [1030], batteryPct: 64, keeping: true }));
    render(<HeartRateSensorGroup now={() => NOW} />);
    expect(await screen.findByText("58 bpm, live")).toBeInTheDocument();
    expect(screen.getByText("1030 ms")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Forget" })).toBeNull();
  });

  it("a failed action reads as friendly text", async () => {
    invoke.mockImplementation((_c: string, a: { action: { kind: string } }) => (a.action.kind === "connect"
      ? Promise.reject("Find the sensor first, then connect to it.") : Promise.resolve(st({ saved: SAVED }))));
    render(<HeartRateSensorGroup now={() => NOW} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/\S/));
    expect(screen.getByRole("status").textContent).not.toMatch(/undefined|panicked|Error:/);
    expect(screen.getByRole("button", { name: "Forget" })).toBeInTheDocument();
  });
});
