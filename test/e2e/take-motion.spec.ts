import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/**
 * Taisun 2026-12-10: "make the amara take section show up with some type of clean animation on all pages with it".
 * Every page draws the same `.take` card, so one page proves the card's own motion; reduced motion turns it off.
 */
const data = { ...responses(), list_sessions: [], get_muse_state: { connected: false, device_name: null, streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: [], hemisync_sessions: [] };
const takeAnimations = (names: string[]) => names.filter((n) => n.startsWith("take-"));

test("Amara's take animates in", async ({ page, theme }) => {
  await openApp(page, { theme, data });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const take = field.getByRole("region", { name: "Amara's take" });
  await expect(take).toBeVisible();
  // The card's own keyframes (take-*) are declared on it, whatever state the note is in.
  const names = await take.evaluate((el) => [getComputedStyle(el).animationName, getComputedStyle(el, "::before").animationName].join(",").split(/,\s*/));
  expect(takeAnimations(names).length, names.join(",")).toBeGreaterThan(0);
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("Amara's take does not animate", async ({ page, theme }) => {
    await openApp(page, { theme, data });
    await navButton(page, "Mind–Body").click();
    const field = activeField(page, "Mind–Body");
    await field.getByRole("radio", { name: "Neuro", exact: true }).click();
    const take = field.getByRole("region", { name: "Amara's take" });
    await expect(take).toBeVisible();
    const names = await take.evaluate((el) => [el, ...Array.from(el.querySelectorAll("*"))].flatMap((n) => getComputedStyle(n).animationName.split(/,\s*/)));
    expect(takeAnimations(names)).toEqual([]);
  });
});
