import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DatesView } from "./DatesView";
import { LifeField } from "./LifeScreen";
import { GoalsSection, WeeklyReviewSection } from "../personal/TodaySections";
import { PersonalMoneyView } from "../personal/PageViews";
import { personalAdapter } from "../personal/adapters";
import { INITIAL_SNAPSHOT } from "../bridge";
import { AmaraTakeCard } from "../amaraTake/AmaraTakeCard";
import { takeView } from "../amaraTake/takeView";
import { UNWIRED } from "../lib/sampleAdapters";

const takes = () => screen.queryAllByRole("region", { name: /^Amara's take$/ });

// Taisun, Dec 3 2026: Amara's take shows only on Today/Mind, Fitness Today and the app Overview. The four Life sub-tabs that
// carried it (Goals & projects, Weekly review, Dates & deadlines, Personal money) no longer do.
describe("Life sub-tabs carry no Amara's take", () => {
  beforeEach(() => { localStorage.setItem("nexus.sampleAdapters", "1"); });
  afterEach(() => { cleanup(); localStorage.removeItem("nexus.sampleAdapters"); });

  it("Goals, Weekly review, Dates and Personal money render without the take card", () => {
    const personal = personalAdapter();
    const { rerender } = render(<GoalsSection adapter={personal} goals={[]} />);
    expect(takes()).toHaveLength(0);
    rerender(<WeeklyReviewSection adapter={personal} />);
    expect(takes()).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 1, name: "Weekly review" })).toBeInTheDocument();
    rerender(<DatesView adapter={personal} />);
    expect(takes()).toHaveLength(0);
    rerender(<PersonalMoneyView adapter={personal} />);
    expect(takes()).toHaveLength(0);
    expect(document.querySelector(".life__take")).toBeNull();
  });

  it("LifeField's Goals landing has no take", () => {
    render(<LifeField data={INITIAL_SNAPSHOT} view="goals" />);
    expect(takes()).toHaveLength(0);
  });

  it("Personal money never titles a card with an unrendered value", () => {
    render(<PersonalMoneyView adapter={personalAdapter()} />);
    expect(document.body.textContent).not.toContain("[object Object]");
  });

  it("the take card itself still renders its Not available yet state (used on Today, Fitness and Overview)", () => {
    localStorage.removeItem("nexus.sampleAdapters");
    render(<AmaraTakeCard page="life" view={takeView("life", UNWIRED, false)} />);
    const take = screen.getByRole("region", { name: /^Amara's take$/ });
    expect(take).toHaveAttribute("data-state", "unwired");
    expect(take).toHaveTextContent(/isn't written yet/);
  });
});
