import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { STRAP_DETAILS_EMPTY, strapFacts } from "./strapDevice";
import { NoopTakeoverGroup } from "../settings/NoopTakeoverGroup";

beforeEach(() => invoke.mockReset());

describe("Strap details (NOOP #19 #20, read-only)", () => {
  it("shows only the model and firmware NOOP saved, trimmed", () => {
    expect(strapFacts({ selectedWhoopModel: " WHOOP 4.0 ", "noop.lastFirmware": "41.17.3.0", "profile.heightCm": 180 })).toEqual([
      { label: "Model", value: "WHOOP 4.0" },
      { label: "Firmware", value: "41.17.3.0" },
    ]);
    expect(strapFacts({ "noop.lastFirmware": "50.36.1.0" })).toEqual([{ label: "Firmware", value: "50.36.1.0" }]);
  });

  it("never guesses: missing, empty, non-text or odd values show nothing", () => {
    expect(strapFacts(null)).toEqual([]);
    expect(strapFacts({})).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: "", "noop.lastFirmware": "  " })).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: 4, "noop.lastFirmware": true })).toEqual([]);
    expect(strapFacts({ selectedWhoopModel: "<b>x</b>", "noop.lastFirmware": "1.2 beta; rm" })).toEqual([]);
    expect(strapFacts({ "noop.lastFirmware": "1".repeat(25) })).toEqual([]);
  });

  it("appears once on Settings › Health data with the imported values, and no rename control", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_settings" ? { selectedWhoopModel: "WHOOP 4.0", "noop.lastFirmware": "41.17.3.0" } : null));
    render(<NoopTakeoverGroup />);
    const firmware = await screen.findByText("41.17.3.0");
    expect(screen.getAllByText("Strap details")).toHaveLength(1);
    expect(screen.getAllByText("41.17.3.0")).toHaveLength(1);
    expect(screen.getAllByText("WHOOP 4.0")).toHaveLength(1);
    expect(firmware).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /rename/i })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /name/i })).toBeNull();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("noop_settings_set");
  });

  it("before an import it says where the details come from", async () => {
    invoke.mockImplementation((cmd: string) => (cmd === "noop_settings" ? Promise.reject("NOOP's settings haven't been imported yet.") : Promise.resolve(null)));
    render(<NoopTakeoverGroup />);
    const row = await screen.findByText(STRAP_DETAILS_EMPTY);
    expect(within(row.closest("li, div") as HTMLElement).getByText("Model and firmware")).toBeInTheDocument();
    expect(screen.queryByText("Firmware")).toBeNull();
  });
});
