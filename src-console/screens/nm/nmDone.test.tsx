import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CalibrationReport } from "../../bindings.gen";
import { FEELS, NmSavedBanner, restCompare } from "./NmDone";

/** Prompt 33, mock-up 05: the saved bar and rest before → after. */
const rep = (kind: string, at: string, alpha: number, theta: number): CalibrationReport => ({ id: at, createdAt: at, kind, source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [{ condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 28, rejected: {}, channelQuality: {}, features: { relBands: { alpha, theta }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, alphaPeakClear: true, variability: null } }] } as unknown as CalibrationReport);

describe("session done (prompt 33)", () => {
  it("rest before → after pairs the calibration before with the rest recorded after, and nothing else", () => {
    const reports = [rep("pre_meditation", "2026-10-27T21:38:00+09:00", 24, 12), rep("post_session", "2026-10-27T22:01:00+09:00", 35, 15), rep("post_session", "2026-10-26T22:01:00+09:00", 99, 99)];
    const r = restCompare(reports, "2026-10-27T21:40:00+09:00", 19 * 60);
    expect(r.rows).toEqual([{ key: "alpha", label: "Alpha", before: 24, after: 35 }, { key: "theta", label: "Theta", before: 12, after: 15 }]);
    expect(restCompare(reports.slice(0, 1), "2026-10-27T21:40:00+09:00", 19 * 60).rows[0].after).toBeNull();
  });

  it("the saved bar: what was saved, the steps, How did it feel? (five answers) and its actions", () => {
    const done = vi.fn();
    render(<NmSavedBanner sessionId="s1" minutes={19} headline="Nice — you settled by minute 4." steps={[{ title: "Train", sub: "15:00", state: "done" }]} actions={<button type="button" onClick={done}>Done</button>} />);
    const bar = screen.getByRole("status", { name: "Session saved" });
    expect(bar).toHaveTextContent("✓ Saved · 19 min");
    expect(bar).toHaveTextContent("Nice — you settled by minute 4.");
    expect(within(bar).getByRole("group", { name: "How did it feel?" }).querySelectorAll("button")).toHaveLength(FEELS.length);
    fireEvent.click(within(bar).getByRole("button", { name: "Great" }));
    expect(within(bar).getByRole("button", { name: "Great" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(bar).getByRole("button", { name: "Done" }));
    expect(done).toHaveBeenCalled();
  });
});

import { act } from "@testing-library/react";
import { createSampleRecordings, SAMPLE_LIST, type RecordingsAdapter } from "../../neuro/recordings";
import { Replay } from "./NmDone";

/** Taisun 2026-12-10: "when I scrub through the brainwave session it glitches". */
describe("Neuro history replay: scrubbing", () => {
  it("scrubbing into a stretch that is still loading keeps the last frame instead of blanking the lanes", async () => {
    const base = createSampleRecordings();
    const item = SAMPLE_LIST.find((r) => r.raw === "available" && r.durationSecs > 300)!;
    let loaded = (start: number) => start < 60;
    const adapter: RecordingsAdapter = { ...base, window: (id, s, span, p) => (loaded(s) ? base.window(id, s, span, p) : { state: "unwired" }), body: (id, s, span) => (loaded(s) ? base.body(id, s, span) : { state: "unwired" }) };
    const { rerender } = render(<Replay item={item} adapter={adapter} />);
    const slider = screen.getByRole("slider", { name: "Position in recording" });
    await act(async () => { fireEvent.change(slider, { target: { value: "10" } }); });
    expect(screen.getAllByRole("img", { name: /, 0:10 to 0:18$/ }).length).toBeGreaterThan(0);
    // Into a stretch that isn't loaded: the slider moves, the 0:10 frame stays (dimmed), never the "can't be read" note.
    await act(async () => { fireEvent.change(slider, { target: { value: "200" } }); });
    expect(slider).toHaveValue("200");
    expect(screen.getAllByRole("img", { name: /, 0:10 to 0:18$/ }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/can't be read back yet/)).toBeNull();
    expect(document.querySelector(".nm-replay__lanes")).toHaveAttribute("data-waiting", "true");
    // The stretch arrives: the new frame replaces the held one.
    loaded = () => true;
    rerender(<Replay item={item} adapter={{ ...adapter, window: base.window, body: base.body }} />);
    expect((await screen.findAllByRole("img", { name: /, 3:20 to 3:28$/ })).length).toBeGreaterThan(0);
    expect(document.querySelector(".nm-replay__lanes")).not.toHaveAttribute("data-waiting");
  });
});
