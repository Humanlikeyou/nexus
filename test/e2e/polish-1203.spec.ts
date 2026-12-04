import type { Page } from "@playwright/test";
import { expect, navButton, openApp, openSettingsTab, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";

/**
 * Polish pass (Taisun t414u, Dec 3): one headline size everywhere, tabs that fit the 900px minimum window,
 * the WHOOP connection paths inside their card, and greyed strap buttons that say why. Test-only values.
 */
// Life and Mind–Body Overview headlines are the 40 px titles of mock-ups 11 and 12 (decisions 0078, 0079), not page-hero statements.
const statement = (page: Page) => page.locator(".active-field :is(.page-hero:not(.page-hero--section) > .page-hero__statement, .lg-hero__title, .r3-hero__title)").first();

test("one hero headline size across the whole app", async ({ page, theme }) => {
  await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
  for (const host of ["Life", "Mind–Body", "Enterprise", "Agents"]) {
    await navButton(page, host).click();
    await expect(statement(page), host).toHaveCSS("font-size", "40px");
  }
  for (const tab of ["General", "Devices", "Health data", "Backup", "Voice"]) {
    await openSettingsTab(page, tab);
    await expect(statement(page), `Settings ${tab}`).toHaveCSS("font-size", "40px");
  }
  await navButton(page, "Life").click();
  for (const v of ["Overview", "Personal money"]) {
    await page.locator(".subview-bar").getByRole("radio", { name: v, exact: true }).click();
    await expect(statement(page), `Life ${v}`).toHaveCSS("font-size", "40px");
  }
});

test("at the 900px minimum window the tab bar scrolls instead of widening the page", async ({ page, theme }) => {
  await page.setViewportSize({ width: 900, height: 620 });
  await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
  for (const host of ["Life", "Enterprise", "Settings"]) {
    await navButton(page, host).click();
    const bar = page.locator(".subview-bar");
    await expect(bar).toBeVisible();
    const m = await bar.evaluate((b) => { const f = b.closest(".active-field")!.getBoundingClientRect(); const r = b.getBoundingClientRect(); return { right: r.right, fieldRight: f.right, doc: document.documentElement.scrollWidth, win: window.innerWidth }; });
    expect(m.right, host).toBeLessThanOrEqual(m.fieldRight + 1);
    expect(m.doc, host).toBeLessThanOrEqual(m.win);
    const last = bar.getByRole("radio").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last, host).toBeInViewport();
  }
});

test("Health data: paths sit inside the WHOOP connection card; greyed strap buttons say why", async ({ page, theme }) => {
  await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
  const s = await openSettingsTab(page, "Health data");
  const card = s.locator("#noop-settings .ui-inset-group");
  await expect(card.getByLabel("Health reader path")).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toBeVisible();
  const sync = s.getByRole("button", { name: "Sync Now" });
  await expect(sync).toBeDisabled();
  await expect(sync).toHaveAccessibleDescription(/switch on/);
  await expect(s.getByText(/Sync, buzz, re-pair and forget switch on/)).toBeVisible();
  await expect(s.getByRole("heading", { name: "Apple Health and WHOOP imports" })).toBeVisible();
  await expect(s.getByText(/Height Cm|Master Enabled|Hr Sample/)).toHaveCount(0);
});
