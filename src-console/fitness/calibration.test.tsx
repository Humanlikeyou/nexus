import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { BaselineView, Calibration } from "../bindings.gen";
import { baselineRow, learnedNote, learnedRows } from "./calibrationModel";
import { IntelligenceCard } from "./MorePages";

const base = (over: Partial<BaselineView> = {}): BaselineView => ({ label: "HRV", unit: "ms", baseline: 61.4, sigma: 7.2, validNights: 21, status: "trusted", nightsSinceUpdate: 0, seededByImport: false, ownNights: 21, importedNights: 0, ...over });
const cal = (over: Partial<Calibration> = {}): Calibration => ({
  anchorDay: "2026-12-03", windowDays: 21,
  hrv: base(), restingHr: base({ label: "Resting heart rate", unit: "bpm", baseline: 52.3, sigma: 2.5 }), respiration: base({ label: "Respiration", unit: "br/min", baseline: 15.08, sigma: 0.63 }),
  skinAnchor: { raw: 832, source: "device", samples: 4120 }, hrvSince: null, recoverySince: null, notInBuild: ["Skin-temperature baseline"], ...over,
});

beforeEach(() => invoke.mockReset());

describe("What the engine has learned (model)", () => {
  it("words each baseline with its status and nights", () => {
    expect(baselineRow(base())).toEqual({ label: "HRV baseline", value: "61 ± 7 ms", detail: "Trusted · 21 valid nights" });
    expect(baselineRow(base({ baseline: null, sigma: null, validNights: 2, status: "calibrating" })).value).toBe("Not learned yet");
    expect(baselineRow(base({ validNights: 2, status: "calibrating" })).detail).toBe("Calibrating · 2 valid nights (2 of 4 to start)");
    expect(baselineRow(base({ validNights: 9, status: "provisional", seededByImport: true, ownNights: 3 })).detail).toBe("Provisional · 9 valid nights (9 of 14 to trust) · seeded from imported history (3 of your own)");
    expect(baselineRow(base({ status: "stale", nightsSinceUpdate: 16 })).detail).toBe("Stale · 21 valid nights · no new night for 16 days");
    expect(baselineRow(base({ label: "Respiration", unit: "br/min", baseline: 15.08, sigma: 0.63 }), 1).value).toBe("15.1 ± 0.6 br/min");
  });

  it("the skin anchor, the default anchor and 'Not in this build'", () => {
    const rows = learnedRows(cal());
    expect(rows.map((r) => r.label)).toEqual(["HRV baseline", "Resting heart rate baseline", "Respiration baseline", "Skin-temperature anchor", "Skin-temperature baseline"]);
    expect(rows[3]).toEqual({ label: "Skin-temperature anchor", value: "raw 832 = 33.0 °C", detail: "Learned from this strap's worn readings (4,120 in the last 21 days)" });
    expect(rows[4].value).toBe("Not in this build");
    expect(learnedRows(cal({ skinAnchor: { raw: 826, source: "default", samples: 40 } }))[3].detail).toBe("NOOP's default anchor: fewer than 100 worn readings in the last 21 days (40)");
    expect(learnedRows(cal({ skinAnchor: null }))[3].value).toBe("Not in this build");
    expect(learnedRows(null)).toEqual([]);
  });

  it("notes the window and any saved recalibration", () => {
    expect(learnedNote(cal())).toBe("From the 21 nights ending 2026-12-03, folded the way NOOP's engine folds them. ± is one personal spread.");
    expect(learnedNote(cal({ hrvSince: "2026-11-20" }))).toMatch(/\(recalibrated: HRV since 2026-11-20\)/);
  });
});

describe("Intelligence card", () => {
  const view = (calibration: Calibration | null) => ({ days: [], last: null, running: false, calibration });
  it("shows what the engine has learned on the one Intelligence card", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_charge_detail" ? view(cal()) : cmd === "noop_metric_catalog" ? [] : cmd === "whoop_score_status" ? null : null));
    render(<IntelligenceCard />);
    expect(screen.getAllByRole("heading", { name: "Intelligence" })).toHaveLength(1);
    expect(await screen.findByRole("list", { name: "What the engine has learned" })).toBeInTheDocument();
    expect(screen.getByText("61 ± 7 ms")).toBeInTheDocument();
    expect(screen.getByText("raw 832 = 33.0 °C")).toBeInTheDocument();
    expect(screen.getByText("Not in this build")).toBeInTheDocument();
  });

  it("without a readable store it says so plainly", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_charge_detail" ? view(null) : cmd === "noop_metric_catalog" ? [] : null));
    render(<IntelligenceCard />);
    expect(await screen.findByText("The health store can't be read right now, so the baselines aren't shown.")).toBeInTheDocument();
  });
});
