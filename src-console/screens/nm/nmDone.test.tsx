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
