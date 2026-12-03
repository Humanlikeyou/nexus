import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { STRAP_TESTS_ABOUT, STRAP_TESTS_CONNECT, STRAP_TESTS_WAIT, StrapTests, strapTestState } from "./StrapTests";
import { TestCentreCard } from "./MorePages";

const status = (over: Record<string, unknown> = {}) => ({ state: "live", enabled: true, amaraOwns: true, reason: null, ...over });
const CHECKS = [
  { name: "Strap answers commands", ok: true, detail: "yes" },
  { name: "Strap clock", ok: false, detail: "10 min behind this Mac" },
];

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });

describe("Strap tests (NOOP #58)", () => {
  it("state: wait for ownership, then a connection, then ready", () => {
    expect(strapTestState(null)).toBe("notOwned");
    expect(strapTestState(status({ amaraOwns: false }))).toBe("notOwned");
    expect(strapTestState(status({ enabled: false }))).toBe("notOwned");
    expect(strapTestState(status({ state: "waiting" }))).toBe("notConnected");
    expect(strapTestState(status())).toBe("ready");
    expect(strapTestState(status({ state: "syncing" }))).toBe("ready");
  });

  it("appears once inside the Test Centre, disabled with the waiting line while NOOP owns the strap", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_test_centre" ? [{ name: "Health store", ok: true, detail: "found" }] : cmd === "whoop_sync_status" ? status({ amaraOwns: false, state: "blocked" }) : null));
    render(<TestCentreCard />);
    expect(await screen.findByText(STRAP_TESTS_WAIT)).toBeInTheDocument();
    expect(screen.getAllByText("Strap tests")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Run strap tests" })).toBeDisabled();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("whoop_strap");
  });

  it("owned but not connected: still disabled, says how to connect", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "whoop_sync_status" ? status({ state: "waiting" }) : null));
    render(<StrapTests />);
    expect(await screen.findByText(STRAP_TESTS_CONNECT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run strap tests" })).toBeDisabled();
  });

  it("connected: says what it does, runs only on the button, and lists each check", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "whoop_sync_status" ? status() : cmd === "whoop_strap" ? { message: "1 of 2 strap checks passed. Nothing on the strap was changed.", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null, checks: CHECKS } : null));
    render(<StrapTests />);
    expect(await screen.findByText(STRAP_TESTS_ABOUT)).toBeInTheDocument();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("whoop_strap");
    fireEvent.click(screen.getByRole("button", { name: "Run strap tests" }));
    expect(await screen.findByText("1 of 2 strap checks passed. Nothing on the strap was changed.")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "selfTest" } }, undefined);
    expect(screen.getByText("Check · 10 min behind this Mac")).toBeInTheDocument();
    expect(screen.getByText("OK · yes")).toBeInTheDocument();
  });

  it("a failed run reads as friendly text and shows no stale rows", async () => {
    invoke.mockImplementation((cmd: string) => (cmd === "whoop_strap" ? Promise.reject("Amara isn't connected to the strap right now.") : Promise.resolve(cmd === "whoop_sync_status" ? status() : null)));
    render(<StrapTests />);
    fireEvent.click(await screen.findByRole("button", { name: "Run strap tests" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/\S/));
    expect(screen.getByRole("status").textContent).not.toMatch(/undefined|panicked|Error:/);
    expect(screen.queryByRole("list", { name: "Strap test results" })).toBeNull();
  });
});
