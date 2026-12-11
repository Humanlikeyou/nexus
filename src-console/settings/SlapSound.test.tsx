import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { SpankStatus } from "../bindings.gen";

const status = vi.fn();
const setEnabled = vi.fn();
vi.mock("../bridge", () => ({ getSpankStatus: () => status(), setSpankEnabled: (v: boolean) => setEnabled(v) }));
import { SLAP_SOUND_COPY, SlapSoundGroup, slapNote } from "./SlapSound";

const st = (p: Partial<SpankStatus> = {}): SpankStatus => ({ enabled: false, helper_installed: true, spank_installed: true, running: false, ...p });
const toggle = () => screen.getByRole("switch", { name: "Slap sound" });

describe("SlapSoundGroup", () => {
  beforeEach(() => { status.mockReset(); setEnabled.mockReset(); });

  it("reads only on load and is off by default", async () => {
    status.mockResolvedValue(st());
    render(<SlapSoundGroup />);
    expect(toggle()).toBeDisabled();
    await waitFor(() => expect(toggle()).not.toBeDisabled());
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("turns on and off through the bridge", async () => {
    status.mockResolvedValue(st());
    setEnabled.mockResolvedValueOnce(st({ enabled: true, running: true })).mockResolvedValueOnce(st());
    render(<SlapSoundGroup />);
    await waitFor(() => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "true"));
    expect(setEnabled).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(SLAP_SOUND_COPY.on)).toBeInTheDocument();
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    expect(setEnabled).toHaveBeenLastCalledWith(false);
  });

  it("stays greyed when the read fails, and when spank isn't installed", async () => {
    status.mockRejectedValue(new Error("x"));
    const { unmount } = render(<SlapSoundGroup />);
    await waitFor(() => expect(screen.getByText(SLAP_SOUND_COPY.readError)).toBeInTheDocument());
    expect(toggle()).toBeDisabled();
    unmount();
    status.mockResolvedValue(st({ spank_installed: false }));
    render(<SlapSoundGroup />);
    await waitFor(() => expect(screen.getByText(SLAP_SOUND_COPY.noSpank)).toBeInTheDocument());
    expect(toggle()).toBeDisabled();
  });

  it("says plainly when the one-time setup is missing, and what each state means", () => {
    expect(slapNote(st({ helper_installed: false }), null)).toBe(SLAP_SOUND_COPY.setup);
    expect(slapNote(st({ enabled: true, running: false }), null)).toBe(SLAP_SOUND_COPY.starting);
    expect(slapNote(st({ enabled: true, running: true }), null)).toBe(SLAP_SOUND_COPY.on);
    expect(slapNote(st(), null)).toBe(SLAP_SOUND_COPY.footer);
    expect(slapNote(st(), "boom")).toBe("boom");
  });
});
