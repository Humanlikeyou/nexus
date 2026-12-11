import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/**
 * Taisun 2026-12-11: "when I click on the mind-body tab and I switch from Fitness to Neuro, it gets stuck on the
 * Neuro page and I can't click back over to the Fitness." Fitness → Neuro → Fitness must land on Fitness.
 */
for (const [w, h] of [[1280, 800], [1728, 1117]] as const) test(`Mind–Body: Fitness → Neuro → back to Fitness works at ${w}×${h}`, async ({ page, theme }) => {
  // 1728×1117 is his MacBook Pro full screen: from 1600 px the tabs sit in the header row, where the Neuro header
  // (z-index 2) used to take their clicks.
  await page.setViewportSize({ width: w, height: h });
  await openApp(page, { theme, data: { ...responses(), list_sessions: [], get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: [], hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  const fitness = field.getByRole("radio", { name: "Fitness", exact: true });
  const neuro = field.getByRole("radio", { name: "Neuro", exact: true });
  await fitness.click();
  await expect(fitness).toBeChecked();
  await neuro.click();
  await expect(neuro).toBeChecked();
  await expect(field.locator(".nm").first()).toBeVisible();
  await fitness.click({ timeout: 3000 });
  await expect(fitness, "Fitness is selected again").toBeChecked();
  await expect(field.locator(".nm"), "the Neuro page is gone").toHaveCount(0);
});
