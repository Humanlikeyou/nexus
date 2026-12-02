import type { Page } from "@playwright/test";
import { expect, openApp, test } from "./fixtures/tauri-mock";

/**
 * 2026-11-14: Done folds "Today's one thing" into a slim line. These tests ran on Home.
 * 2026-12-02 (Taisun): "Today's one thing" is removed from the Home screen only; the take stays. The
 * fold itself still runs on the other pages' suggestion blocks (its logic is covered in vitest:
 * `takes/takes.test.tsx`). This spec now pins that Home has no suggestion block.
 */
const preview = (page: Page, takes: Record<string, unknown> = {}) => page.addInitScript((t) => {
  localStorage.setItem("nexus.sampleAdapters", "1");
  localStorage.setItem("nexus.takesPreview", JSON.stringify(t));
}, takes);

test("Home shows Amara's take but not Today's one thing", async ({ page, theme }) => {
  await preview(page);
  await openApp(page, { theme, reduceMotion: true });
  await expect(page.locator(".landing")).toBeVisible();
  await expect(page.locator(".landing [aria-label=\"Amara's take\"]")).toBeVisible();
  await expect(page.locator(".landing .t-block")).toHaveCount(0);
  await expect(page.locator(".landing").getByText("Today's one thing", { exact: false })).toHaveCount(0);
});
