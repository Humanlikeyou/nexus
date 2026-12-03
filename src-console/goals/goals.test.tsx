import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { sample } from "../lib/sampleAdapters";
import { StepQuestion } from "./StepQuestion";
import { streakOf, missedYesterday, Heatmap } from "./HabitTracker";
import { makeSampleRoadmaps, unwiredRoadmaps } from "./roadmap";


describe("habit helpers", () => {
  it("never invents a streak", () => {
    expect(streakOf(["none", "none"])).toBeNull();
    expect(streakOf(["met", "met", "none"])).toBe(2);
    expect(streakOf(["met", "missed", "met"])).toBe(1);
    expect(missedYesterday(["met", "missed", "none"])).toBe(true);
    expect(missedYesterday(["met", "none", "none"])).toBe(false);
  });
  it("heatmap is 84 cells and honest when empty", () => {
    const { container } = render(<Heatmap days={Array(7).fill("none")} label="Run" />);
    expect(container.querySelectorAll("i")).toHaveLength(84);
    expect(container.querySelectorAll("i[data-m='met']")).toHaveLength(0);
    expect(screen.getByRole("img")).toHaveAttribute("aria-label", expect.stringContaining("no data yet"));
  });
});

describe("StepQuestion", () => {
  it("asks and answers", async () => {
    const a = makeSampleRoadmaps(); const spy = vi.spyOn(a, "answerStep");
    render(<StepQuestion adapter={a} />);
    expect(screen.getByText(/Have you done: Order three samples/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(spy).toHaveBeenCalledWith("sample-goal", "s2", "yes");
  });
  it("renders nothing when unwired or no question", () => {
    expect(render(<StepQuestion adapter={unwiredRoadmaps} />).container).toBeEmptyDOMElement();
    expect(render(<StepQuestion adapter={{ ...unwiredRoadmaps, todaysQuestion: () => sample(null) }} />).container).toBeEmptyDOMElement();
  });
});
