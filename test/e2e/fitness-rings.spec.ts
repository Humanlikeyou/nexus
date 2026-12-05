import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openApp, openView, routeSettled, test } from "./fixtures/tauri-mock";

/** Round 7 (decision 0084): Recovery, Effort and Sleep are three rings in one card, the five vitals under them. */
async function blocking(page: Page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}
const card = (p: Page) => p.getByRole("region", { name: "Today's scores" });

for (const sample of [false, true]) {
  test(`(Round 7) Recovery, Effort and Sleep rings${sample ? " with sample adapters" : ""}: one card, vitals, axe clean`, async ({ page, theme }) => {
    if (sample) await page.addInitScript(() => localStorage.setItem("nexus.sampleAdapters", "1"));
    await openApp(page, { theme, reduceMotion: true });
    await openView(page, "Fitness");
    await routeSettled(page).catch(() => undefined);
    const recovery = card(page).getByRole("region", { name: "Recovery" });
    const effort = card(page).getByRole("region", { name: "Effort" });
    await expect(recovery.getByRole("meter", { name: "Recovery" })).toHaveAttribute("aria-valuenow", "74");
    await expect(recovery.getByRole("img", { name: /^Recovery, last 7 days/ })).toBeVisible();
    await expect(effort.getByRole("meter", { name: "Effort" })).toBeVisible();
    await expect(card(page).getByRole("region", { name: "Sleep" })).toBeVisible();
    for (const v of ["Resting HR", "HRV", "Respiratory", "Blood oxygen", "Skin temp"]) await expect(card(page).getByText(v, { exact: true })).toBeVisible();
    if (!sample) await expect(page.getByText("Sample data")).toHaveCount(0);
    // The three rings sit at the same top; nothing spills out of the card.
    const boxes = await card(page).locator(".f7-scores > *").evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { top: b.top }; }));
    expect(boxes).toHaveLength(3);
    expect(Math.abs(boxes[0].top - boxes[1].top)).toBeLessThanOrEqual(1);
    const spill = await card(page).evaluate((el) => { const b = el.getBoundingClientRect(); return [...el.querySelectorAll("*")].filter((c) => c.getBoundingClientRect().right > b.right + .5 && c.getBoundingClientRect().width > 0).length; });
    expect(spill).toBe(0);
    await page.waitForTimeout(300);
    expect(await blocking(page)).toEqual([]);
  });
}
