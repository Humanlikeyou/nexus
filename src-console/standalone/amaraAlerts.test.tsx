// Decision 0089 (Taisun 2026-12-10): notices and Amara's own buzzes go to his Telegram chat with Amara. "Yes no quiet hours."
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AmaraAlertsCard } from "./AmaraAlertsCard";

describe("Settings › Notifications › Amara on Telegram", () => {
  beforeEach(() => { invoke.mockReset(); });
  it("reads the switch, saves a flip, and sends a test only when it is on", async () => {
    let on = false;
    invoke.mockImplementation(async (cmd: string, a?: { settings?: { telegram: boolean } }) => {
      if (cmd === "amara_alerts_get") return { telegram: on };
      if (cmd === "amara_alerts_set") { on = !!a?.settings?.telegram; return { telegram: on }; }
      if (cmd === "amara_alerts_test") return null;
      throw new Error(cmd);
    });
    render(<AmaraAlertsCard />);
    const sw = await screen.findByRole("switch", { name: "Amara on Telegram" });
    await waitFor(() => expect(sw).not.toBeDisabled());
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: "Send test" })).toBeDisabled();
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "true"));
    expect(invoke).toHaveBeenCalledWith("amara_alerts_set", { settings: { telegram: true } }, undefined);
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));
    expect(await screen.findByText("Sent. Check your chat with Amara.")).toBeInTheDocument();
  });
  it("a failed test says why", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "amara_alerts_get") return { telegram: true };
      if (cmd === "amara_alerts_test") throw "Telegram couldn't be reached. Check the Mac's connection and try again.";
      throw new Error(cmd);
    });
    render(<AmaraAlertsCard />);
    const btn = await screen.findByRole("button", { name: "Send test" });
    await waitFor(() => expect(btn).not.toBeDisabled());
    fireEvent.click(btn);
    expect(await screen.findByText(/couldn't be reached/)).toBeInTheDocument();
  });
});
