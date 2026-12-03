import type { Page } from "@playwright/test";
import { expect, navButton, openApp, openSettingsTab, openView, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";

/**
 * Polish pass (Taisun t414u, Dec 3): one headline size per host, tabs that fit the 900px minimum window,
 * the WHOOP connection paths inside their card, greyed strap buttons that say why, and body-clock times
 * that aren't clipped. Test-only values.
 */
const statementSize = (page: Page) => page.locator(".active-field .page-hero:not(.page-hero--section) > .page-hero__statement").first().evaluate((e) => getComputedStyle(e).fontSize);

test("one hero headline size per host (Settings, Life)", async ({ page, theme }) => {
  await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
  const settings = new Set<string>();
  for (const tab of ["General", "Devices", "Health data", "Backup", "Voice"]) { await openSettingsTab(page, tab); settings.add(await statementSize(page)); }
  expect([...settings]).toEqual(["27px"]);
  await navButton(page, "Life").click();
  const life = new Set<string>();
  for (const v of ["Overview", "Personal money"]) {
    await page.locator(".subview-bar").getByRole("radio", { name: v, exact: true }).click();
    life.add(await statementSize(page));
  }
  expect(life.size).toBe(1);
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

test("Sleep: the body-clock times aren't clipped", async ({ page, theme }) => {
  await openApp(page, { theme, data: R3_DATA, reduceMotion: true });
  const f = await openView(page, "Fitness");
  await f.getByRole("radiogroup", { name: "Fitness section" }).getByRole("radio", { name: "Sleep", exact: true }).click();
  const tiles = f.locator(".hp-dial .hp-tile");
  await expect(tiles.first()).toBeVisible();
  const clipped = await tiles.evaluateAll((ts) => ts.filter((t) => { const v = t.querySelector(".hp-tile__v")!; const range = document.createRange(); range.selectNodeContents(v); return range.getBoundingClientRect().right > t.getBoundingClientRect().right - 2; }).map((t) => t.textContent));
  expect(clipped).toEqual([]);
});
