import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** 1112n: the Neuro redesign and the Hemi-Sync section, in every state the mock can reach (no live app, no real audio). */
async function blocking(page: Page) {
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}
const museData = (connected: boolean) => ({
  ...responses(),
  get_muse_state: { connected, device_name: "Muse 2", streaming: false },
  start_eeg_recording: "/tmp/mock-recording.bin", start_eeg_stream: null, stop_eeg_stream: null, stop_eeg_recording: null, save_session: "/tmp/mock-session.json", load_kv: null, save_kv: null,
});
async function openNeuro(page: Page, theme: "light" | "dark", opts: { sample: boolean; connected: boolean }) {
  if (opts.sample) await page.addInitScript(() => localStorage.setItem("nexus.sampleAdapters", "1"));
  await openApp(page, { theme, reduceMotion: true, data: museData(opts.connected) });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  await expect(field.getByRole("heading", { level: 1 })).toHaveText("Neuro");
  // Neuro redesign N2: Hemi-Sync is the Start card's third mode; its setup opens there.
  await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /^Hemi-Sync/ }).click();
  await expect(field.getByRole("region", { name: "Hemi-Sync setup" })).toBeVisible();
  return field;
}

for (const [name, opts] of [
  ["unwired, Muse connected", { sample: false, connected: true }],
  ["unwired, no Muse", { sample: false, connected: false }],
  ["sample, Muse connected", { sample: true, connected: true }],
  ["sample, no Muse", { sample: true, connected: false }],
] as const) {
  test(`(1112n) Neuro ${name}: sections present, honest tags, axe serious/critical = 0`, async ({ page, theme }) => {
    const field = await openNeuro(page, theme, opts);
    // Prompt 33 (mock-up 02): the wave journey, up next and what the Muse found sit in the Start card.
    const setup = field.getByRole("region", { name: "Hemi-Sync setup" });
    await expect(field.getByRole("heading", { level: 2, name: "Focus and calm over time" })).toBeVisible();
    if (opts.sample) {
      await expect(setup.getByText("Wave 1 of 3 · 2 of 5 tracks")).toBeVisible();
      await expect(setup.getByText("Up next · Wave I")).toBeVisible();
      await expect(setup.getByText("Best for you · what the Muse found")).toBeVisible();
      await setup.getByRole("button", { name: "All tracks" }).click();
      await expect(field.getByText("Sample data").first()).toBeVisible();
      await expect(field.getByRole("table", { name: "Focus and calm by track" })).toBeVisible();
    } else {
      await expect(field.getByText("Your Hemi-Sync library isn't connected yet.")).toBeVisible();
      await expect(field.getByText("Not available yet").first()).toBeVisible();
      await expect(field.getByText("Sample data")).toHaveCount(0);
    }
    await page.waitForTimeout(300);
    expect(await blocking(page)).toEqual([]);
  });
}

test("(1112n) sample library: tracks grouped by wave; with no Muse, Start explains and plays nothing", async ({ page, theme }) => {
  const field = await openNeuro(page, theme, { sample: true, connected: false });
  // Prompt 33: the wave journey leads; the full list sits behind "All tracks".
  await expect(field.getByTestId("wave-journey")).toBeVisible();
  await field.getByRole("button", { name: "All tracks" }).click();
  // His most recent session is in wave 5, so that wave is open and wave 1 is not.
  // Scope to the list rows (.hs-group): the wave journey above also shows "Choose <track>" buttons, and each row now has a second "Open the recording of ..." button, so anchor on the row's main button.
  const rows = field.locator(".hs-group");
  await expect(rows.getByRole("button", { name: /^Intro to Focus 15/ })).toBeVisible();
  await expect(rows.getByRole("button", { name: /^Orientation/ })).toBeHidden();
  await rows.getByRole("button", { name: /^Intro to Focus 15/ }).click();
  await expect(field.getByText("Intro to Focus 15", { exact: true }).first()).toBeVisible();
  // aria-disabled (not disabled), so it stays clickable and can explain itself; Playwright treats aria-disabled as disabled.
  await expect(field.getByRole("button", { name: /^Play & record/ })).toHaveAttribute("aria-disabled", "true");
  await field.getByRole("button", { name: /^Play & record/ }).click({ force: true });
  await expect(field.getByText(/Connect your Muse first/).first()).toBeVisible();
  expect(await page.evaluate(() => document.querySelectorAll("audio").length)).toBe(0);
  expect(await blocking(page)).toEqual([]);
});

test("(1112n) Import in unwired mode says it needs wiring and changes nothing", async ({ page, theme }) => {
  const field = await openNeuro(page, theme, { sample: false, connected: true });
  await field.getByRole("button", { name: "Import your collection" }).click();
  await expect(field.getByText("Importing isn't connected yet.")).toBeVisible();
});
