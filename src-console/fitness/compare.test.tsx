import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { pairUp, pearson, relationWords } from "./noopPagesModel";
import { AutomationsCard, FusedCard, RhythmCard, sourceOf } from "./ComparePanel";

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
const s = (vals: Array<number | null>) => vals.map((value, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, value }));

describe("compare model", () => {
  it("pairs same day and next day, skipping gaps", () => {
    expect(pairUp(s([1, 2, null]), s([5, 6, 7]))).toHaveLength(2);
    expect(pairUp(s([1, 2, 3]), s([5, 6, 7]), 1)).toEqual([{ day: "2026-11-01", a: 1, b: 6 }, { day: "2026-11-02", a: 2, b: 7 }]);
  });
  it("pearson needs five pairs and reads direction in plain words", () => {
    expect(pearson(pairUp(s([1, 2]), s([1, 2])))).toBeNull();
    const r = pearson(pairUp(s([1, 2, 3, 4, 5, 6]), s([2, 4, 6, 8, 10, 12])))!;
    expect(r).toBeCloseTo(1);
    expect(relationWords(r, "Sleep", "Recovery", true)).toBe("When sleep is higher, recovery the next day tends to be higher (strongly, r = 1.00).");
    expect(relationWords(0.02, "Sleep", "Steps", false)).toBe("Sleep and Steps don't move together.");
    expect(relationWords(null, "a", "b", false)).toMatch(/Not enough days/);
  });
  it("groups store tables by source", () => {
    expect([sourceOf("hrSample"), sourceOf("labMarker"), sourceOf("journal"), sourceOf("dailyMetric"), sourceOf("zzz")]).toEqual(["WHOOP strap", "Lab Book and lifting", "Journal", "NOOP scoring", "Other"]);
  });
});

describe("compare / data cards", () => {
  it("Rhythm shows beats in JST", async () => {
    invoke.mockResolvedValue({ available: true, newestRrAt: "2026-12-02T05:00:00Z", beatsLast24h: 41000, source: "amara" });
    render(<RhythmCard />);
    expect(await screen.findByText("41,000")).toBeInTheDocument();
    expect(screen.getByText(/14:00 JST/)).toBeInTheDocument();
  });
  it("Fused groups rows by source", async () => {
    invoke.mockResolvedValue({ owner: "amara", bytes: 2.4e9, tables: [{ name: "hrSample", rows: 1000 }, { name: "rrInterval", rows: 500 }, { name: "journal", rows: 3 }] });
    render(<FusedCard />);
    expect(await screen.findByText("about 1,500 records")).toBeInTheDocument();
    expect(screen.getByText(/2.4 GB/)).toBeInTheDocument();
  });
  it("Automations stay off while the strap switch is off", () => {
    render(<AutomationsCard strapOn={false} />);
    for (const t of screen.getAllByRole("switch")) expect(t).toBeDisabled();
  });
});
