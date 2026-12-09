import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, openApp, openView, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";

/**
 * design-1202 round 3 (Taisun approved, Dec 2): the premium scenes on Breathe, Sleep, Body › Stress,
 * Body › Workouts, Insights, Health monitor and Settings › Health data. Real command shapes, test-only values.
 * Round 4: workouts moved to Training › Sessions; Sleep has a compact naps card with an Add a nap sheet.
 * Round 7 (decision 0084): the same features under the new names (Latest session, Stress today, Body › Health, Trends).
 */
const pick = (f: Locator, group: string, name: string) => f.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true }).click();
async function blocking(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`);
}
async function walk(page: Page) {
  const f = await openView(page, "Fitness");
  await pick(f, "Fitness section", "Sleep");
  await expect(f.getByRole("region", { name: "Last night's sleep" })).toBeVisible();
  await expect(f.getByRole("img", { name: "Bedtime 23:30, wake 07:00, mid-sleep 03:15, usual mid-sleep 03:10" })).toBeVisible();
  await expect(f.getByRole("group", { name: "Night to show" })).toBeVisible();
  await expect(f.getByRole("button", { name: "Add a nap" }).first()).toBeVisible();
  expect(await blocking(page), "sleep").toEqual([]);
  await f.getByRole("button", { name: "Add a nap" }).first().click();
  const napSheet = page.getByRole("dialog", { name: "Add a nap" });
  await expect(napSheet).toBeVisible();
  expect(await blocking(page), "nap sheet").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(napSheet).toHaveCount(0);

  await pick(f, "Fitness section", "Training");
  await expect(f.getByRole("region", { name: "Latest session" })).toBeVisible();
  await expect(f.getByRole("list", { name: "Sessions" })).toBeVisible();
  expect(await blocking(page), "training").toEqual([]);

  await pick(f, "Fitness section", "Body");

  await pick(f, "Body section", "Stress");
  await expect(f.getByRole("region", { name: "Stress today" })).toBeVisible();
  await expect(f.getByRole("img", { name: /^Stress curve through the day: / })).toBeVisible();
  expect(await blocking(page), "stress").toEqual([]);
  await f.getByRole("button", { name: "Open Breathe" }).click();
  await expect(f.getByRole("radiogroup", { name: "Body section" }).getByRole("radio", { name: "Breathe", exact: true })).toHaveAttribute("aria-checked", "true");

  const session = f.getByRole("region", { name: "Breathing session" });
  await expect(session).toBeVisible();
  // Taisun's pick: strap-only modes are greyed out until the takeover.
  // Taisun 2026-12-09: Resonance is paced breathing, usable without the strap (only its buzz needs it).
  await expect(session.getByRole("button", { name: "Resonance" })).toBeEnabled();
  await expect(session.getByRole("button", { name: "Calm me" })).toBeDisabled();
  await expect(session.getByRole("button", { name: "Test buzz" })).toBeDisabled();
  await session.getByRole("button", { name: "Box 4·4·4·4" }).click();
  await expect(session).toHaveAttribute("style", /--hp-pace: var\(--sys-teal\)/);
  await session.getByRole("button", { name: "Start Box 4·4·4·4" }).click();
  await expect(session.getByText("Breathe in", { exact: true })).toBeVisible();
  expect(await blocking(page), "breathe").toEqual([]);
  await session.getByRole("button", { name: "End session" }).click();
  await expect(f.getByRole("region", { name: "Last session" })).toBeVisible();

  await pick(f, "Body section", "Health");
  await expect(f.getByRole("region", { name: "Fitness age" })).toBeVisible();
  await expect(f.getByRole("img", { name: /^Resting HR \d+ bpm; usual / })).toBeVisible();
  expect(await blocking(page), "monitor").toEqual([]);

  await pick(f, "Fitness section", "Insights");
  await expect(f.getByRole("region", { name: "Trends" })).toBeVisible();
  await expect(f.getByRole("radiogroup", { name: "Trends mode" })).toBeVisible();
  expect(await blocking(page), "insights").toEqual([]);

  // Today stays as it was: no round-3 scene there.
  await pick(f, "Fitness section", "Today");
  await expect(f.locator(".hp-scene")).toHaveCount(0);

  const s = await openView(page, "Settings");
  await pick(s, "Settings view", "Health data");
  await expect(s.getByRole("region", { name: "Health data on this Mac" })).toBeVisible();
  await s.getByText("Checks and strap-only controls").click();
  const locked = s.getByLabel("Strap-only controls, off until Amara owns the strap");
  await expect(locked).toBeVisible();
  await expect(locked.getByRole("textbox", { name: "Wake alarm (JST)" }).or(locked.getByLabel("Wake alarm (JST)"))).toBeDisabled();
  expect(await blocking(page), "health data").toEqual([]);
}

test.describe("Fitness round 3 (design-1202)", () => {
  test("seven premium pages read real commands, grey out strap-only controls and stay axe clean", async ({ page, theme, consoleErrors }) => {
    test.setTimeout(120_000);
    await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
    await walk(page);
    await expect(page.getByText("Sample data")).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });
  test("navy: the same pages stay axe clean", async ({ page, theme }) => {
    test.skip(theme !== "dark", "navy rides on the dark theme");
    test.setTimeout(120_000);
    await page.addInitScript(() => { localStorage.setItem("nexus.navyPreview", JSON.stringify({ scenario: "on" })); });
    await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
    await page.waitForFunction(() => document.documentElement.getAttribute("data-navy") === "on");
    await walk(page);
  });
  test("reduced motion parks the orb mid-level while the words still count", async ({ page, theme }) => {
    await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
    const f = await openView(page, "Fitness");
    await pick(f, "Fitness section", "Body");
    await pick(f, "Body section", "Breathe");
    const session = f.getByRole("region", { name: "Breathing session" });
    await session.getByRole("button", { name: /^Start / }).click();
    await page.waitForTimeout(1500);
    expect(await session.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--b"))).toBe("0.5");
    await expect(session.getByText("Breathe in", { exact: true })).toBeVisible();
  });
});
