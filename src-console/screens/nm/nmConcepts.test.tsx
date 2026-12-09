import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RecordedSession } from "../../types";
import { NmBrainWeatherView, NmConceptLinks, NmThresholdView } from "./NmConcepts";

/** Prompt 33, mock-ups 08 and 09: concept views keep their cards and never show a made-up forecast or night. */
const s = (id: string, day: number, focus: number, calm: number) => ({ id, device_type: "muse", start: `2026-10-${day}T21:00:00+09:00`, end: "", duration_secs: 600, data_points: 1, summary: { avg_focus: focus, avg_relaxation: calm } }) as RecordedSession;

describe("concept views (prompt 33)", () => {
  it("Explore opens each view", () => {
    const onOpen = vi.fn();
    render(<NmConceptLinks onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /Brain Weather/ }));
    expect(onOpen).toHaveBeenCalledWith("brain-weather");
  });

  it("Brain Weather: one point per saved session, no forecast before 21 days, Calendar blocked until then", () => {
    render(<NmBrainWeatherView sessions={[s("a", 27, 60, 70), s("b", 26, 50, 55)]} body={{ captured_at: null, recovery: 71, hrv_ms: 56, resting_hr: 51, sleep_minutes: 460 }} onCheck={() => undefined} onExit={() => undefined} />);
    const map = screen.getByRole("img", { name: /2 points$/ });
    expect(map.querySelectorAll("i")).toHaveLength(2);
    expect(screen.getByText("2 of 21 days")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Block focus time in Calendar" })).toBeDisabled();
    expect(within(screen.getByRole("region", { name: "Why this forecast" })).getByText("7h 40m")).toBeInTheDocument();
  });

  it("Threshold: nothing recorded yet is said plainly; Start waits until the session exists", () => {
    render(<NmThresholdView recovery={35} onExit={() => undefined} />);
    expect(screen.getByRole("button", { name: "Start tonight · 30 min" })).toBeDisabled();
    expect(screen.getByText(/No sleep-onset session recorded yet/)).toBeInTheDocument();
    expect(screen.getByText("Skip if recovery < 40% · today 35%")).toHaveAttribute("data-tone", "copper");
  });
});
