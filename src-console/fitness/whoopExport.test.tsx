import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
let progressHandler: ((e: { payload: { stage: string; done: number; total: number } }) => void) | null = null;
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async (_: string, h: typeof progressHandler) => { progressHandler = h; return () => { progressHandler = null; }; }) }));

import type { ExportReport } from "../bindings.gen";
import { WhoopExportImport } from "./WhoopExportImport";
import { canImport, dayText, exportRows, lastText, rangeText, stageText, totalAdded, verdict } from "./whoopExportModel";

const counts = (o: Partial<ExportReport["days"]> = {}) => ({ found: 0, added: 0, updated: 0, unchanged: 0, keptExisting: 0, invalid: 0, ...o });
// Test-only numbers.
const PREVIEW: ExportReport = {
  source: "whoop-export", applied: false, fileKind: "zip", fileName: "my_whoop_data_2024.zip",
  files: ["physiological_cycles.csv", "sleeps.csv", "workouts.csv", "journal_entries.csv"],
  days: counts({ found: 900, added: 800, unchanged: 0, keptExisting: 100 }), sleeps: counts({ found: 880, added: 790, keptExisting: 90 }),
  workouts: counts({ found: 210, added: 200, keptExisting: 10 }), journal: counts({ found: 5000, added: 5000 }),
  napsSkipped: 41, firstDay: "2024-01-02", lastDay: "2026-11-20", addedFirstDay: "2024-01-02", addedLastDay: "2026-09-30", warnings: ["1 cycle(s) shared a day with another and were merged into it."], finishedAt: 1_764_700_000,
};
const DONE: ExportReport = { ...PREVIEW, applied: true, finishedAt: 1_764_700_100 };
const NOTHING: ExportReport = { ...PREVIEW, days: counts({ found: 3, unchanged: 3 }), sleeps: counts(), workouts: counts(), journal: counts(), napsSkipped: 0, warnings: [] };

beforeEach(() => { invoke.mockReset(); progressHandler = null; vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("WHOOP export model", () => {
  it("rows, range, verdict and the import switch follow the report", () => {
    expect(exportRows(PREVIEW).map((r) => [r.label, r.found, r.added, r.before, r.kept])).toEqual([["Days", 900, 800, 0, 100], ["Sleeps", 880, 790, 0, 90], ["Workouts", 210, 200, 0, 10], ["Journal answers", 5000, 5000, 0, 0]]);
    expect(dayText("2024-01-02")).toBe("Jan 2, 2024");
    expect(dayText(null)).toBe("");
    expect(rangeText(PREVIEW)).toBe("Jan 2, 2024 – Nov 20, 2026");
    expect(totalAdded(PREVIEW)).toBe(6790);
    expect(verdict(PREVIEW)).toBe("6,790 new rows will be added. 200 stay as they are because the strap or NOOP already has them.");
    expect(verdict(DONE)).toBe("Added 6,790 rows, kept 200 the strap or NOOP already had.");
    expect(verdict(NOTHING)).toBe("Everything in this export is already in Amara. Nothing new to import.");
    expect(canImport(PREVIEW) && !canImport(NOTHING)).toBe(true);
    expect(stageText("days", 120, 900)).toBe("Saving days: 120 of 900");
    expect(stageText("saving", 0, 0)).toBe("Finishing…");
    expect(lastText(DONE)).toMatch(/^Last WHOOP export: .* \(JST\), 6,790 rows added, Jan 2, 2024 – Nov 20, 2026\.$/);
    expect(lastText(PREVIEW)).toBeNull();
    expect(lastText(null)).toBeNull();
  });
});

describe("WhoopExportImport", () => {
  const route = (h: Record<string, unknown>) => (cmd: string) => (cmd in h ? (h[cmd] instanceof Error ? Promise.reject((h[cmd] as Error).message) : Promise.resolve(h[cmd])) : Promise.reject("unknown"));
  const open = async () => { fireEvent.click(await screen.findByRole("button", { name: "WHOOP data export (zip or folder)" })); return screen.findByRole("dialog", { name: "Import a WHOOP data export" }); };

  it("explains how to get the export, then previews counts and the date range before anything is saved", async () => {
    invoke.mockImplementation(route({ whoop_export_last: null, whoop_export_preview: PREVIEW }));
    render(<WhoopExportImport />);
    const sheet = await open();
    expect(within(sheet).getByRole("list", { name: "How to get your export" })).toHaveTextContent("Data Export");
    expect(within(sheet).getByRole("radio", { name: "Zip file" })).toBeChecked();
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose…" }));
    expect(await within(sheet).findByText("my_whoop_data_2024.zip")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("whoop_export_preview", { kind: "zip" }, undefined);
    expect(within(sheet).getByText("Jan 2, 2024 – Nov 20, 2026")).toBeInTheDocument();
    expect(within(sheet).getByText("Preview, nothing saved yet")).toBeInTheDocument();
    const t = within(sheet).getByRole("table", { name: "What importing would do" });
    expect(within(t).getByRole("row", { name: /Days 900 800 0 100/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("list", { name: "Notes" })).toHaveTextContent("41 naps are in the file. Naps aren't imported.");
    expect(invoke).not.toHaveBeenCalledWith("whoop_export_import", undefined, undefined);
  });

  it("imports with progress and shows the result; a choice of folder is sent as folder", async () => {
    let finish: (r: ExportReport) => void = () => {};
    invoke.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === "whoop_export_last") return Promise.resolve(null);
      if (cmd === "whoop_export_preview") return Promise.resolve(PREVIEW);
      if (cmd === "whoop_export_import") return new Promise((res) => { finish = res; });
      return Promise.reject(`unknown ${cmd} ${JSON.stringify(args)}`);
    });
    render(<WhoopExportImport />);
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole("radio", { name: "Unzipped folder" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose…" }));
    expect(invoke).toHaveBeenCalledWith("whoop_export_preview", { kind: "folder" }, undefined);
    fireEvent.click(await within(sheet).findByRole("button", { name: "Import" }));
    await within(sheet).findByText(/Reading the export/);
    await waitFor(() => expect(progressHandler).not.toBeNull());
    act(() => progressHandler?.({ payload: { stage: "days", done: 450, total: 900 } }));
    expect(await within(sheet).findByText("Saving days: 450 of 900")).toBeInTheDocument();
    expect(within(sheet).getByRole("progressbar", { name: "Import progress" })).toBeInTheDocument();
    act(() => finish(DONE));
    expect(await within(sheet).findByText("Imported")).toBeInTheDocument();
    expect(within(sheet).getByRole("table", { name: "What was imported" })).toBeInTheDocument();
    expect(within(sheet).getByText("All of it is marked as whoop-export.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(await screen.findByText(/Last WHOOP export: .*6,790 rows added/)).toBeInTheDocument();
  });

  it("a picker cancel keeps the sheet where it was; Nothing new cannot be imported; errors say nothing changed", async () => {
    invoke.mockImplementation(route({ whoop_export_last: DONE, whoop_export_preview: null }));
    render(<WhoopExportImport />);
    expect(await screen.findByText(/Last WHOOP export: /)).toBeInTheDocument();
    const sheet = await open();
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose…" }));
    await waitFor(() => expect(within(sheet).getByRole("button", { name: "Choose…" })).toBeInTheDocument());

    invoke.mockImplementation(route({ whoop_export_last: null, whoop_export_preview: NOTHING }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose…" }));
    const btn = await within(sheet).findByRole("button", { name: "Nothing new" });
    expect(btn).toBeDisabled();
    expect(within(sheet).getByText("Everything in this export is already in Amara. Nothing new to import.")).toBeInTheDocument();

    invoke.mockImplementation(route({ whoop_export_preview: new Error("This doesn't look like a WHOOP export.") }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose another" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Choose…" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("This doesn't look like a WHOOP export.");
    expect(within(sheet).getByText("Nothing was changed.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Try again" }));
    expect(within(sheet).getByRole("button", { name: "Choose…" })).toBeInTheDocument();
  });
});
