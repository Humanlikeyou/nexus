import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, openMore, openSettingsTab, openView, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";
import { chooseOption } from "./fixtures/select";

/**
 * design-1202 round 4 (Taisun's picks 1a–6a, Dec 2): one Training tab, the compact naps card, Health data as the
 * only home for the strap, the slim Mind × Body overview, and the macOS-style form controls (menus, segmented
 * controls, sheets). Real command shapes, test-only values.
 */
type Call = { cmd: string; args?: Record<string, unknown> };
const DATA = { ...R3_DATA, noop_workout_add: null };
const pick = (f: Locator, group: string, name: string) => f.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true }).click();
const callsOf = (page: Page, cmd: string) => page.evaluate((c) => ((window as unknown as { __E2E_CALLS: Call[] }).__E2E_CALLS).filter((x) => x.cmd === c), cmd);
async function blocking(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`);
}

async function walk(page: Page) {
  const f = await openView(page, "Fitness");
  // Today: the premium summary cards; Last 14 days moved to Insights (pick 5b).
  await expect(f.locator('[data-summary="premium"]')).toBeVisible();
  await expect(f.getByRole("region", { name: "Last 14 days" })).toHaveCount(0);

  // Training (pick 1a): Sessions · Plans · Library; one list of every session.
  await pick(f, "Fitness section", "Training");
  const sections = f.getByRole("radiogroup", { name: "Training section" });
  await expect(sections.getByRole("radio")).toHaveText(["Sessions", "Plans", "Library"]);
  await expect(f.getByRole("list", { name: "Sessions" })).toBeVisible();
  await expect(f.getByRole("radiogroup", { name: "Session source" })).toBeVisible();
  expect(await blocking(page), "training").toEqual([]);

  // Log a workout: a sheet with the new menu, fields and steppers.
  await f.getByRole("button", { name: "Log a workout" }).click();
  const sheet = page.getByRole("dialog", { name: "Log a workout" });
  await expect(sheet).toBeVisible();
  const activity = sheet.getByRole("combobox", { name: "Activity" });
  await activity.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("listbox", { name: "Activity" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("option", { name: "Running" })).toHaveAttribute("aria-selected", "true");
  expect(await blocking(page), "activity menu").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(activity).toBeFocused();
  await expect(sheet).toBeVisible();
  await chooseOption(activity, "cycling");
  await expect(activity).toHaveText("Cycling");
  await sheet.getByLabel("Minutes", { exact: true }).fill("45");
  await expect(sheet.getByRole("status")).toHaveText("45m of cycling");
  expect(await blocking(page), "workout sheet").toEqual([]);
  await sheet.getByRole("button", { name: "Save workout" }).click();
  await expect(sheet).toHaveCount(0);
  const added = await callsOf(page, "noop_workout_add");
  expect(added).toHaveLength(1);
  expect(added[0].args).toMatchObject({ sport: "cycling", kcal: null, avgHr: null, notes: null });
  expect((added[0].args!.endTs as number) - (added[0].args!.startTs as number)).toBe(45 * 60);

  await pick(f, "Training section", "Plans");
  await expect(f.getByRole("button", { name: "New workout" })).toBeVisible();
  await pick(f, "Training section", "Library");
  expect(await blocking(page), "library").toEqual([]);

  // Sleep: the compact naps card; Lucid stays hidden with no lucid night (pick 6a).
  await pick(f, "Fitness section", "Sleep");
  await expect(f.getByRole("list", { name: "Naps" }).getByRole("listitem").first()).toBeVisible();
  await expect(f.getByRole("button", { name: "Add a nap" })).toBeVisible();
  await expect(f.getByRole("heading", { name: /Lucid/ })).toHaveCount(0);
  await expect(f.getByRole("img", { name: /^Time asleep, last 14 nights/ })).toHaveCount(0);

  // Body has no workouts any more; Insights holds Last 14 days.
  await pick(f, "Fitness section", "Body");
  await expect(f.getByRole("radiogroup", { name: "Body section" }).getByRole("radio")).toHaveText(["Stress", "Health monitor", "Breathe", "Live", "Day"]);
  await pick(f, "Fitness section", "Insights");
  await expect(f.getByRole("region", { name: "Last 14 days" })).toBeVisible();
  await expect(f.getByRole("list", { name: "Insights" })).toBeVisible();
  expect(await blocking(page), "insights").toEqual([]);

  // Settings (pick 4a): Devices has one WHOOP row, which opens Health data, the strap's one home.
  const s = await openSettingsTab(page, "Devices");
  await expect(s.getByRole("list", { name: "Devices" }).getByRole("listitem")).toHaveCount(2); // the Muse and the one strap row
  await expect(s.getByRole("button", { name: "Open Health data" })).toHaveCount(1);
  await expect(s.getByRole("heading", { name: "WHOOP connection" })).toHaveCount(0);
  await expect(s.locator("#noop-settings")).toHaveCount(0);
  await s.getByRole("button", { name: "Open Health data" }).click();
  const hd = page.locator(".hx-health-data");
  await expect(hd.getByRole("heading", { level: 2, name: "WHOOP strap", exact: true })).toBeVisible();
  await expect(hd.getByRole("heading", { level: 2, name: "Store and imports", exact: true })).toBeVisible();
  await expect(hd.locator("#noop-settings")).toHaveCount(1);
  expect(await blocking(page), "health data").toEqual([]);

  // Mind × Body overview stays slim (no Training load); Taisun t411u: the take is back in its original place.
  await navButton(page, "Mind–Body").click();
  const mb = activeField(page, "Mind–Body");
  await openMore(page);
  await expect(mb.locator(".mb-take").getByRole("region", { name: "Amara's take" })).toBeVisible();
  await expect(mb.getByRole("heading", { level: 2, name: "Readiness" })).toBeVisible();
  await expect(mb.getByRole("heading", { level: 2, name: "Training load" })).toHaveCount(0);
  await expect(mb.getByRole("button", { name: /Open Fitness/ })).toBeVisible();
  expect(await blocking(page), "overview").toEqual([]);
}

test.describe("Fitness round 4 (design-1202)", () => {
  test("one Training tab, compact naps, Health data as the one home, slim overview, modern controls", async ({ page, theme, consoleErrors }) => {
    test.setTimeout(120_000);
    await openApp(page, { theme, data: DATA, reduceMotion: true });
    await walk(page);
    await expect(page.getByText("Sample data")).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });
  test("navy: the same pages stay axe clean", async ({ page, theme }) => {
    test.skip(theme !== "dark", "navy rides on the dark theme");
    test.setTimeout(120_000);
    await page.addInitScript(() => { localStorage.setItem("nexus.navyPreview", JSON.stringify({ scenario: "on" })); });
    await openApp(page, { theme, data: DATA, reduceMotion: true });
    await page.waitForFunction(() => document.documentElement.getAttribute("data-navy") === "on");
    await walk(page);
  });
});
