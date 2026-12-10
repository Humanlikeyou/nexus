import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/**
 * Taisun 2026-12-10: the headset menu (▼ beside the Muse on the idle strip) opened under Amara's take.
 * The page's entrance animation gives every top-level block its own layer, so the later take card painted
 * over the header's menu. The menu must be the top thing where it is drawn.
 */
test("the headset menu on the Neuro page opens above Amara's take", async ({ page, theme }) => {
  await openApp(page, { theme, data: { ...responses(), list_sessions: [], get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: [], hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const take = field.locator(".neuro__take");
  await expect(take).toBeVisible();
  await field.getByRole("button", { name: "Headset actions" }).click();
  const menu = field.locator(".nm-strip__menu");
  await expect(menu).toBeVisible();
  // Let the entrance animation finish so the layers are in their resting order.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  const m = await menu.boundingBox();
  const t = await take.boundingBox();
  expect(m && t, "menu and take are laid out").toBeTruthy();
  // The test only means something where the two overlap.
  const top = Math.max(m!.y, t!.y), bottom = Math.min(m!.y + m!.height, t!.y + t!.height);
  expect(bottom - top, "the open menu reaches down over the take card").toBeGreaterThan(4);
  const x = m!.x + m!.width / 2, y = (top + bottom) / 2;
  const onTop = await page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest(".nm-strip__menu"), [x, y]);
  expect(onTop, "the menu, not the take card, is under the pointer").toBe(true);
});
