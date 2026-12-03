import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, routeSettled, test } from "./fixtures/tauri-mock";

/** design-1111w put Amara's take on four Life tabs; Taisun took it off them on Dec 3 2026. */
const sample = (page: Page) => page.addInitScript(() => { localStorage.setItem("nexus.sampleAdapters", "1"); });
const settle = async (p: Page) => { await routeSettled(p).catch(() => undefined); await p.waitForTimeout(300); };
const lifeTab = async (p: Page, label: string) => {
  await navButton(p, "Life").click(); await settle(p);
  const r = activeField(p, "Life").getByRole("radio", { name: label, exact: true });
  if ((await r.getAttribute("aria-checked")) !== "true") await r.click();
  await settle(p);
  return activeField(p, "Life");
};
const takes = (host: ReturnType<typeof activeField>) => host.getByRole("region", { name: /^Amara's take$/ });

// Taisun, Dec 3 2026: Amara's take shows only on Today/Mind, Fitness Today and the app Overview, so these four Life tabs carry none.
for (const withSample of [true, false]) {
  test(`Life Goals, Weekly review, Dates and Personal money show no Amara's take${withSample ? " (sample data)" : ""}`, async ({ page, theme, consoleErrors }) => {
    if (withSample) await sample(page);
    await openApp(page, { theme, reduceMotion: true });
    for (const label of ["Goals & projects", "Weekly review", "Dates & deadlines", "Personal money"] as const) {
      const field = await lifeTab(page, label);
      await expect(field.getByRole("heading", { level: 1, name: label })).toBeVisible();
      await expect(takes(field)).toHaveCount(0);
      await expect(field.locator(".life__take")).toHaveCount(0);
      await expect(field).not.toContainText("[object Object]");
    }
    expect(consoleErrors).toEqual([]);
  });
}
