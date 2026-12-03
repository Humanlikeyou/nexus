import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { MetricKeyInfo } from "../bindings.gen";
import { HealthExport } from "./HealthRound2";
import { EXPORT_DAYS, exportColumns, exportName, healthCsv, savedLine, TREND_COLUMNS } from "./healthExport";

const k = (key: string, source = "daily", count = 5): MetricKeyInfo => ({ key, source, count, lastDay: "2026-12-02" });

beforeEach(() => invoke.mockReset());

describe("Health CSV model", () => {
  it("columns: Trends' nine measures first in Trends order, then other daily columns, then series; empty ones skipped", () => {
    const cols = exportColumns([k("skinTempC"), k("steps"), k("recovery"), k("fitness_age", "series"), k("avgHrv"), k("deepMin"), k("efficiency", "daily", 0), k("activeKcalEst"), k("body_age", "series")]);
    expect(cols.map((c) => c.header)).toEqual(["recovery", "avgHrv", "steps", "activeKcalEst", "deepMin", "skinTempC", "body_age", "fitness_age"]);
    expect(TREND_COLUMNS).toHaveLength(9);
    // A series key that collides with a daily one keeps both, named apart.
    expect(exportColumns([k("steps"), k("steps", "series")]).map((c) => c.header)).toEqual(["steps", "series:steps"]);
  });

  it("one row per day, sorted, blanks for missing values, nulls never written as 0", () => {
    const b = healthCsv([
      { header: "recovery", points: [{ day: "2026-12-02", value: 64 }, { day: "2026-11-30", value: 71.25 }] },
      { header: "avgHrv", points: [{ day: "2026-12-01", value: 58.1234 }, { day: "2026-12-02", value: null }] },
    ]);
    expect(b.text).toBe("day,recovery,avgHrv\n2026-11-30,71.25,\n2026-12-01,,58.123\n2026-12-02,64,\n");
    expect([b.days, b.columns]).toEqual([3, 2]);
    expect(healthCsv([]).days).toBe(0);
  });

  it("names and success text", () => {
    expect(exportName("2026-12-03")).toBe("amara-health-2026-12-03.csv");
    expect(savedLine("/Users/x/amara-health.csv", { text: "", days: 1200, columns: 31 })).toBe("Saved 1,200 days × 31 columns to /Users/x/amara-health.csv");
    expect(savedLine(null, { text: "", days: 1, columns: 1 })).toBeNull();
  });
});

describe("Export CSV (Settings › Health data › On this Mac)", () => {
  it("reads only daily numbers, never raw tables, and saves one local file", async () => {
    invoke.mockImplementation((cmd?: string, a?: { key?: string; source?: string; days?: number; name?: string; text?: string }) => {
      if (cmd === "noop_metric_catalog") return Promise.resolve([k("recovery"), k("totalSleepMin"), k("vitality", "series")]);
      if (cmd === "noop_metric_any") return Promise.resolve(a?.key === "recovery" ? [{ day: "2026-12-01", value: 60 }] : a?.key === "totalSleepMin" ? [{ day: "2026-12-01", value: 420 }, { day: "2026-12-02", value: 435 }] : [{ day: "2026-12-02", value: 31 }]);
      if (cmd === "noop_save_csv") return Promise.resolve("/Users/x/Desktop/amara-health.csv");
      return Promise.resolve(null);
    });
    render(<HealthExport />);
    expect(screen.getByText(/Raw heart-rate seconds aren't included/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText("Saved 2 days × 3 columns to /Users/x/Desktop/amara-health.csv")).toBeInTheDocument();
    const calls = invoke.mock.calls.map((c) => c[0]);
    expect(calls.filter((c) => c === "noop_metric_any")).toHaveLength(3);
    expect(calls.some((c) => /hr_?sample|rr_?interval|workout_hr|timeline|rr_recent|store_summary/i.test(String(c)))).toBe(false);
    for (const c of invoke.mock.calls.filter((x) => x[0] === "noop_metric_any")) expect(c[1].days).toBe(EXPORT_DAYS);
    const save = invoke.mock.calls.find((c) => c[0] === "noop_save_csv");
    expect(save?.[1].name).toMatch(/^amara-health-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(save?.[1].text).toBe("day,recovery,totalSleepMin,vitality\n2026-12-01,60,420,\n2026-12-02,,435,31\n");
  });

  it("a failure says so plainly; an empty store says there's nothing to export", async () => {
    invoke.mockImplementation((cmd?: string) => (cmd === "noop_metric_catalog" ? Promise.reject(new Error("store locked")) : Promise.resolve(null)));
    const { unmount } = render(<HealthExport />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText("Couldn't export your health data. Try again in a moment.")).toBeInTheDocument();
    unmount();
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_metric_catalog" ? [k("recovery", "daily", 0)] : null));
    render(<HealthExport />);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(screen.getByText("Nothing to export yet: the store has no daily numbers.")).toBeInTheDocument());
    expect(invoke.mock.calls.some((c) => c[0] === "noop_save_csv")).toBe(false);
  });
});
