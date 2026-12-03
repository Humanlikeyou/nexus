import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: () => Promise.resolve(null) }));

import { BUILD_ITEMS, scoringGuide } from "./helpCopy";
import { CHARGE_MODEL } from "./MorePages";
import { BuildCard, LimitsCard, ScoringGuideCard } from "./NoopPages";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as navyMode/speak.test.ts)
import fitnessRaw from "../screens/HealthScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import routesRaw from "../app/routes.ts?raw";
// @ts-expect-error vite ?raw import
import viewRaw from "../settings/HealthDataView.tsx?raw";

const fitness = fitnessRaw as string, routes = routesRaw as string, view = viewRaw as string;

const all = () => [...scoringGuide(), ...BUILD_ITEMS].map((i) => `${i.title} ${i.body}`).join("\n");

describe("How scoring works / What's in this build", () => {
  it("Charge weights are the Intelligence card's, word for word, and add to 100", () => {
    const charge = scoringGuide()[0].body;
    for (const [label, pct] of CHARGE_MODEL) expect(charge).toContain(`${label.toLowerCase()} about ${pct}%`);
    expect(CHARGE_MODEL.reduce((n, [, p]) => n + p, 0)).toBe(100);
    expect(scoringGuide().map((i) => i.title)).toEqual(["Charge (recovery, 0–100%)", "Effort (0–100)", "Sleep", "Where it runs"]);
  });

  it("promises nothing: no coming-soon, roadmap, firmware or internet-feature claims", () => {
    expect(all()).not.toMatch(/coming|soon|roadmap|planned|will be added|firmware|coach|mi band|cloud sync|changelog/i);
  });

  it("every 'where' is a real place in the app", () => {
    for (const { where } of BUILD_ITEMS) {
      const [top, sub] = where.split(" › ");
      if (top === "Settings") expect(routes).toContain(`label: "${sub}"`);
      else {
        expect(top).toBe("Fitness");
        if (sub) expect(fitness).toContain(`label: "${sub}"`);
      }
    }
    // The Body and Insights items name the sections that exist there.
    for (const label of ["Stress", "Health monitor", "Breathe", "Live", "Day", "Trends", "What moves you", "Lab Book", "Week in review"]) expect(fitness).toContain(`label: "${label}"`);
  });

  it("the cards render beside the one limits card", () => {
    render(<><LimitsCard /><ScoringGuideCard /><BuildCard /></>);
    expect(screen.getAllByRole("heading", { name: "What Amara can and can't do yet" })).toHaveLength(1);
    expect(within(screen.getByRole("list", { name: "How scoring works" })).getAllByRole("listitem")).toHaveLength(4);
    expect(within(screen.getByRole("list", { name: "What's in this build" })).getAllByRole("listitem")).toHaveLength(BUILD_ITEMS.length);
    expect(screen.getByText("Fitness › Body")).toBeInTheDocument();
  });

  it("they appear once, inside Settings › Health data's Checks block", () => {
    const checks = view.slice(view.indexOf('<More label="Checks and strap-only controls">'));
    expect(checks.indexOf("<LimitsCard />")).toBeLessThan(checks.indexOf("<ScoringGuideCard />"));
    expect(checks.indexOf("<ScoringGuideCard />")).toBeLessThan(checks.indexOf("<BuildCard />"));
    expect(checks.indexOf("</More>")).toBeGreaterThan(checks.indexOf("<BuildCard />"));
    const everywhere = `${fitness}\n${view}`;
    expect(everywhere.match(/<ScoringGuideCard \/>/g)).toHaveLength(1);
    expect(everywhere.match(/<BuildCard \/>/g)).toHaveLength(1);
  });
});
