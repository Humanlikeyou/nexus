import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BioState } from "../../neuro/bio/engine";
import { NmBioHero, NmHowCard, howRows } from "./NmBio";

/** Prompt 33, mock-up 04: the live biofeedback hero and how the sound follows you, from the engine's real state. */
const run = (p: Partial<BioState> = {}, c: Partial<BioState["config"]> = {}): BioState => ({
  config: { mode: "breath", scape: "forest", minutes: 10, restingHr: null, rate: 5.5, swingGoal: 6, protocol: "resonance_pacer", metric: null, ...c },
  startedAt: 0, lastAt: 0, elapsed: 258, paused: false, done: false, status: "in rhythm", hr: 62, startHr: 66, goalHr: null, trace: [], level: 0.5, peak: null, birds: 3,
  countedS: 200, goodS: 142, heldS: 0, runS: 0, breaths: 25, breathsInRhythm: 22, rhythmRun: 0, lastSwing: 11, stillness: 0.96, beats: [], stageSwings: [], metric: null, ...p,
} as BioState);

describe("live biofeedback (prompt 33)", () => {
  it("Breath: the pace, on pace from the breaths in rhythm, calm from counted time, HRV only when read", () => {
    render(<NmBioHero run={run()} hrv={null} paceTested moving={false} />);
    const hero = screen.getByRole("region", { name: "Resonance pacer · Forest" });
    expect(hero.querySelector(".nm-hero__big")).toHaveTextContent("5.5breaths / min · your resonance pace");
    expect(within(hero).getByText("On pace").nextSibling).toHaveTextContent("88%");
    expect(within(hero).getByText("Calm").nextSibling).toHaveTextContent("0.71");
    expect(within(hero).getByText("HRV now").nextSibling).toHaveTextContent("—");
    expect(within(hero).getByRole("img", { name: /^Breathing pacer, 5\.5 breaths a minute/ })).toBeInTheDocument();
  });

  it("Heart: the heart rate leads and the goal is named once it is set", () => {
    render(<NmBioHero run={run({ goalHr: 58 }, { mode: "heart", protocol: undefined })} hrv={52} paceTested={false} moving={null} />);
    expect(document.querySelector(".nm-hero__big")).toHaveTextContent("62bpm · easing toward 58");
    expect(screen.queryByText("On pace")).toBeNull();
  });

  it("how the sound follows you: four rows with the engine's own rules", () => {
    render(<NmHowCard run={run()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(howRows(run({}, { mode: "heart", scape: "rain" }))[0]).toEqual(["Heart slows", "Rain softens to drizzle"]);
    expect(howRows(run({}, { mode: "body", scape: "ocean" }))[1]).toEqual(["20 s still", "One gull call"]);
  });
});
