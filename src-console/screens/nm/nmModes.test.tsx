import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HemisyncWave } from "../../neuro/hemisync/adapters";
import { NmHemiSetup, NmRawSetup } from "./NmModes";

/** Prompt 33, mock-up 02-start-modes: Raw recording and Hemi-Sync setups. */
const waves: HemisyncWave[] = [1, 2, 3].map((w) => ({ wave: w, waveName: ["Discovery", "Threshold", "Freedom"][w - 1], tracks: [1, 2].map((o) => ({ id: `w${w}t${o}`, wave: w, waveName: ["Discovery", "Threshold", "Freedom"][w - 1], order: o, title: `Track ${w}.${o}`, durationMs: 27 * 60_000 })) })) as HemisyncWave[];

describe("Raw recording setup", () => {
  it("length 5 / 10 / Open-ended, a label, where it is saved, and the action", () => {
    const onMinutes = vi.fn(), onLabel = vi.fn();
    render(<NmRawSetup minutes={0} onMinutes={onMinutes} label="" onLabel={onLabel} busy={false} action={<button type="button">Record</button>} />);
    const len = screen.getByRole("group", { name: "Recording length" });
    expect(within(len).getAllByRole("button").map((b) => b.textContent)).toEqual(["5", "10", "Open-ended"]);
    expect(within(len).getByRole("button", { name: "Open-ended" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(len).getByRole("button", { name: "10" }));
    expect(onMinutes).toHaveBeenCalledWith(10);
    fireEvent.change(screen.getByRole("textbox", { name: "Label" }), { target: { value: "Reading" } });
    expect(onLabel).toHaveBeenCalledWith("Reading");
    expect(screen.getByText("Saved to Sessions → Raw · kept 90 days")).toBeInTheDocument();
  });
});

describe("Hemi-Sync setup", () => {
  it("shows the wave journey, the next track, what the Muse found and Play & record", () => {
    const onPlay = vi.fn(), onMark = vi.fn();
    const done = new Set(["w1t1", "w1t2", "w2t1"]);
    render(<NmHemiSetup waves={waves} doneIds={done} upNext={waves[1].tracks[1]} connected playing={false} busy={false} onPlay={onPlay} onMarkDone={onMark} allTracks={<p>every track</p>} empty={null}
      stats={[{ trackId: "w1t1", sessions: 2, lastAt: null, avgRating: null, focusAvg: 60, calmAvg: 74 }, { trackId: "w1t2", sessions: 1, lastAt: null, avgRating: null, focusAvg: 50, calmAvg: 60 }]} />);
    expect(screen.getByText("Wave 2 of 3 · 3 of 6 tracks")).toBeInTheDocument();
    expect(screen.getByText("Threshold — Track 2.2")).toBeInTheDocument();
    expect(screen.getByText("Up next · Wave II")).toBeInTheDocument();
    const best = screen.getAllByRole("listitem");
    expect(best[0]).toHaveTextContent("Track 1.1calm +7");
    fireEvent.click(screen.getByRole("button", { name: "Play & record · 27 min" }));
    expect(onPlay).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark Track 2.2 done" }));
    expect(onMark).toHaveBeenCalled();
    expect(screen.queryByText("every track")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All tracks" }));
    expect(screen.getByText("every track")).toBeInTheDocument();
  });

  it("with no library it keeps its place and says so", () => {
    render(<NmHemiSetup waves={[]} doneIds={new Set()} upNext={null} stats={[]} connected={false} playing={false} busy={false} onPlay={() => undefined} allTracks={null} empty={<p>Your Hemi-Sync library isn&apos;t connected yet.</p>} />);
    expect(screen.getByRole("region", { name: "Hemi-Sync setup" })).toHaveTextContent("Your Hemi-Sync library isn't connected yet.");
    expect(screen.queryByRole("button", { name: /Play & record/ })).toBeNull();
  });
});
