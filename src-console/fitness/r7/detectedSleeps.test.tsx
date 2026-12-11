// Taisun 2026-12-11: 21:16–23:09 was YouTube in bed, not sleep. Not sleep, confirm, then Undo.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { DetectedSleeps } from "./DetectedSleeps";

const doze = { startTs: 1796904984, endTs: 1796911794, edited: false };
const night = { startTs: 1796915125, endTs: 1796941298, edited: false };

describe("Fitness › Sleep › Detected sleep", () => {
  beforeEach(() => { invoke.mockReset(); });
  it("lists the evening doze and the night, marks one as not sleep after a confirm, and Undo puts it back", async () => {
    invoke.mockImplementation(async (cmd: string, a?: { day?: string }) => {
      if (cmd === "whoop_sleeps_on") return a?.day === "2026-12-10" ? [doze] : [night];
      if (cmd === "whoop_not_sleep") return null;
      throw new Error(cmd);
    });
    render(<DetectedSleeps day="2026-12-11" />);
    const btn = await screen.findByRole("button", { name: "Not sleep: 21:16 to 23:09" });
    expect(screen.getByText("00:05–07:21")).toBeInTheDocument();
    fireEvent.click(btn);
    fireEvent.click(screen.getByRole("button", { name: "Not sleep" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("whoop_not_sleep", { startTs: doze.startTs, endTs: doze.endTs, undo: false }, undefined));
    expect(await screen.findByText(/21:16–23:09 marked as not sleep/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("whoop_not_sleep", { startTs: doze.startTs, endTs: doze.endTs, undo: true }, undefined));
  });
});
