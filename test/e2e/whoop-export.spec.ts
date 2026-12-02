import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openApp, openSettingsTab, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";

/**
 * WHOOP data export import (Settings › Health data › Data sources): choose → preview → import → result, in the
 * round 4 sheet. Counts are test-only values in the real command shape. Set WHOOP_SHOTS=<dir> to also write
 * screenshots (the design review shots).
 */
const counts = (o = {}) => ({ found: 0, added: 0, updated: 0, unchanged: 0, keptExisting: 0, invalid: 0, ...o });
const PREVIEW = {
  source: "whoop-export", applied: false, fileKind: "zip", fileName: "my_whoop_data_2026.zip", files: ["physiological_cycles.csv", "sleeps.csv", "workouts.csv", "journal_entries.csv"],
  days: counts({ found: 1042, added: 968, keptExisting: 74 }), sleeps: counts({ found: 1020, added: 951, keptExisting: 69 }), workouts: counts({ found: 318, added: 301, keptExisting: 17 }), journal: counts({ found: 6120, added: 6120 }),
  napsSkipped: 57, firstDay: "2023-04-11", lastDay: "2026-11-30", addedFirstDay: "2023-04-11", addedLastDay: "2026-09-18", warnings: [], finishedAt: 1_764_700_000,
};
const DONE = { ...PREVIEW, applied: true, finishedAt: 1_764_700_300 };
const SHOTS = process.env.WHOOP_SHOTS;
const emit = (page: Page, event: string, payload: unknown) => page.evaluate(([e, p]) => (window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void }).__E2E_EMIT(e as string, p), [event, payload]);
const blocking = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
const shot = async (page: Page, name: string, theme: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/whoop-import-${name}${theme === "light" ? "-light" : ""}.png` }); };

test.use({ viewport: { width: 1440, height: 1000 } });

test("WHOOP export import: how to get it, preview before saving, progress, result", async ({ page, theme, consoleErrors }) => {
  test.setTimeout(90_000);
  await openApp(page, { theme, reduceMotion: true, data: { ...R3_DATA, whoop_export_last: null, whoop_export_preview: PREVIEW, whoop_export_import: DONE }, delays: { whoop_export_import: 1500 } });
  const s = await openSettingsTab(page, "Health data");
  // The only home: Settings › Health data, in the same card as the Apple Health import
  const card = s.locator(".ui-card", { has: page.getByRole("button", { name: "Apple Health export (export.zip or export.xml)" }) });
  await expect(card.getByRole("button", { name: "WHOOP data export (zip or folder)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "WHOOP data export (zip or folder)" })).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  await shot(page, "card", theme);

  await card.getByRole("button", { name: "WHOOP data export (zip or folder)" }).click();
  const sheet = page.getByRole("dialog", { name: "Import a WHOOP data export" });
  await expect(sheet.getByRole("list", { name: "How to get your export" })).toBeVisible();
  await shot(page, "choose", theme);
  expect(await blocking(page), "choose").toEqual([]);

  await sheet.getByRole("button", { name: "Choose…" }).click();
  await expect(sheet.getByText("my_whoop_data_2026.zip")).toBeVisible();
  await expect(sheet.getByText("Apr 11, 2023 – Nov 30, 2026")).toBeVisible();
  await expect(sheet.getByRole("table", { name: "What importing would do" })).toBeVisible();
  await shot(page, "preview", theme);
  expect(await blocking(page), "preview").toEqual([]);
  // Previewing wrote nothing: the import command has not been called
  const calls = () => page.evaluate(() => ((window as unknown as { __E2E_CALLS: Array<{ cmd: string }> }).__E2E_CALLS).map((c) => c.cmd));
  expect(await calls()).not.toContain("whoop_export_import");

  await sheet.getByRole("button", { name: "Import", exact: true }).click();
  await emit(page, "whoop-export://progress", { stage: "workouts", done: 190, total: 301 });
  await expect(sheet.getByText("Saving workouts: 190 of 301")).toBeVisible();
  await shot(page, "progress", theme);
  await expect(sheet.getByText("Imported", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("table", { name: "What was imported" })).toBeVisible();
  await shot(page, "result", theme);
  expect(await blocking(page), "result").toEqual([]);
  expect(await calls()).toContain("whoop_export_import");

  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(card.getByText(/Last WHOOP export: .*8,340 rows added/)).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
