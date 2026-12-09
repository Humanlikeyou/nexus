import { describe, expect, it } from "vitest";
import { PROTOCOLS } from "../legacy-core/lib/neurofeedback/protocols";
import type { useTraining } from "../neuro/useTraining";
import type { SessionWithSamples } from "../neuro/sessionSamples";
import { render, screen } from "@testing-library/react";
import { SessionFlow, calmByMinute, lengthOptions, liveSteps, planSteps, sessionScore, trainedBands } from "./NeuroCards";
import { fireEvent } from "@testing-library/react";
import { vi } from "vitest";

const base = (summary: SessionWithSamples["summary"], samples?: SessionWithSamples["samples"]): SessionWithSamples =>
  ({ id: "s", device_type: "muse", start: "2026-11-19T08:01:41Z", end: "2026-11-19T08:38:10Z", duration_secs: 2189, data_points: 1, summary, samples });
const training = (protocolId: string) => ({ protocolId, protocols: PROTOCOLS }) as unknown as ReturnType<typeof useTraining>;

describe("Neuro mock-up 14 helpers", () => {
  it("lengths: three around the protocol default inside 5–60 min, plus a saved one", () => {
    expect(lengthOptions(10, null)).toEqual([5, 10, 20]);
    expect(lengthOptions(25, 25)).toEqual([20, 25, 35]);
    expect(lengthOptions(5, null)).toEqual([5, 15]);
    expect(lengthOptions(15, 45)).toEqual([10, 15, 25, 45]);
    expect(lengthOptions(58, null)).toEqual([53, 58, 60]);
  });

  it("score: time in target when the session trained, else its calm; nothing is never 0", () => {
    expect(sessionScore(base({ time_in_target_pct: 3.5, calm_pct: 73 }))).toEqual({ value: 3.5, kind: "target" });
    expect(sessionScore(base({ time_in_target_pct: null, calm_pct: 10.8 }))).toEqual({ value: 10.8, kind: "calm" });
    expect(sessionScore(base({ avg_relaxation: 44.6, score_scale: 100 }))).toEqual({ value: 44.6, kind: "calm" });
    expect(sessionScore(base({}))).toEqual({ value: null, kind: "calm" });
  });

  it("calm by minute averages the calm series inside each minute", () => {
    const samples = { stepSecs: 30, bands: { delta: [], theta: [], alpha: [], beta: [], gamma: [] }, focus: [], calm: [10, 30, 50, 70, 90] };
    expect(calmByMinute(base({}, samples))).toEqual([20, 60, 90]);
    expect(calmByMinute(base({}))).toEqual([]);
  });

  it("trained bands follow the protocol's reward bands; Just record trains none", () => {
    expect(trainedBands(training("calm"))).toEqual(["alpha"]);
    expect(trainedBands(training("focus"))).toEqual(["beta"]);
    expect(trainedBands(training("off"))).toEqual([]);
  });

  it("N2 session steps: one 3-step line, Calibrate · Train · Rest & compare; the current step marked, elapsed on Train", () => {
    const { rerender } = render(<SessionFlow label="Session steps" steps={liveSteps({ stage: "training", calibration: "done", elapsed: "06:42", trainMin: 15, rest: "next" })} />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("data-state"))).toEqual(["done", "now", "next"]);
    expect(items[1]).toHaveAttribute("aria-current", "step");
    expect(items[1]).toHaveTextContent("06:42 / 15:00");
    expect(items[0]).toHaveTextContent("Eyes open + closed · saved");
    rerender(<SessionFlow label="Session steps" steps={liveSteps({ stage: "baseline-closed", calibration: "skipped", elapsed: "00:40", trainMin: 15, rest: "off" })} />);
    expect(screen.getAllByRole("listitem").map((li) => li.getAttribute("data-state"))).toEqual(["skipped", "now", "off"]);
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Skipped this time");
    expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("Baseline · eyes closed");
    rerender(<SessionFlow label="Session steps" steps={liveSteps({ stage: "after", calibration: "done", elapsed: "15:00", trainMin: 15, rest: "now" })} />);
    expect(screen.getAllByRole("listitem").map((li) => li.getAttribute("data-state"))).toEqual(["done", "done", "now"]);
  });

  it("N2 plan: Calibrate and Rest & compare are switches; Train shows the length and protocol", () => {
    const onCalibrate = vi.fn(), onRest = vi.fn();
    render(<SessionFlow label="How this session runs" steps={planSteps({ calibrate: true, rest: false, trainMin: 15, trainLine: "Deep relaxation", onCalibrate, onRest, busy: false })} />);
    expect(screen.getByRole("button", { name: "Calibrate first" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Rest and compare after" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getAllByRole("listitem")[1]).toHaveTextContent("15 min · Deep relaxation");
    fireEvent.click(screen.getByRole("button", { name: "Rest and compare after" }));
    expect(onRest).toHaveBeenCalled();
  });
});
