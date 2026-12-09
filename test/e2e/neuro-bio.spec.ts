import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, setMock, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Decision 0082: biofeedback sessions on mocked heart (PPG) and motion. NEURO_SHOTS=<dir> saves screenshots. */
const SHOTS = process.env.NEURO_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };

const museData = () => ({
  ...responses(),
  get_muse_state: { connected: true, device_name: "Muse S", streaming: false },
  start_eeg_recording: "/tmp/mock-recording.bin", start_eeg_stream: null, stop_eeg_stream: null, stop_eeg_recording: null, save_session: "/tmp/mock-session.json",
  load_kv: null, save_kv: null,
});

/** A mock headset sending the forehead PPG (about 64 Hz, a pulse at `bpm`) and a still gyroscope. */
async function startBody(page: Page, bpm: number) {
  await page.evaluate((rate) => {
    const w = window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void; __bpm: number; __p: number; __ph: number; __move: boolean };
    w.__bpm = rate; w.__p = 0; w.__ph = 0; w.__move = false;
    setInterval(() => {
      const samples = Array.from({ length: 6 }, () => {
        w.__ph += w.__bpm / 60 / 64; w.__p++;
        const k = w.__ph % 1;
        return Math.round(100000 + 400 * Math.exp(-((k - 0.15) ** 2) / 0.004) - 120 * k);
      });
      w.__E2E_EMIT("muse-ppg", { timestamp: Date.now(), channel: "infrared", sequence: w.__p, samples });
      const g = w.__move ? 40 : 0.5;
      w.__E2E_EMIT("muse-motion", { timestamp: Date.now(), sensor: "gyroscope", unit: "deg/s", sequence: w.__p, samples: [[g, 0.2, 0.1], [g, 0.1, 0.2], [g, 0.2, 0.1], [g, 0.1, 0.1], [g, 0.2, 0.2]] });
    }, 94);
  }, bpm);
}

async function toBio(page: Page, theme: "light" | "dark") {
  await openApp(page, { theme, data: museData() });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  await expect(field.getByRole("heading", { level: 1 })).toHaveText("Neuro");
  await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /Biofeedback/ }).click();
  return field;
}

test("Biofeedback has its own start: Heart, Breath, Body, soundscapes, the Find my pace pace, length", async ({ page, theme }) => {
  const field = await toBio(page, theme);
  await expect(field.getByRole("group", { name: "Biofeedback mode" }).getByRole("button")).toHaveCount(3);
  await expect(field.getByRole("group", { name: "Soundscape" }).getByRole("button")).toHaveText([/Rain/, /Forest/, /Ocean/, /Quiet/]);
  await field.getByRole("group", { name: "Biofeedback mode" }).getByRole("button", { name: /Breath/ }).click();
  await field.getByRole("group", { name: "Session length" }).getByRole("button", { name: "5 min", exact: true }).click();
  await expect(field.getByRole("button", { name: "Start biofeedback · 5 min" })).toBeVisible();
  // Neuro redesign N2: the pace comes from Fitness › Breathe › Resonance › Find my pace; no second resonance test here.
  await expect(field.getByRole("group", { name: "Your resonance pace" })).toBeVisible();
  await expect(field.getByRole("button", { name: "Find my pace" })).toBeVisible();
  await expect(field.getByRole("heading", { name: "Find your resonance rate" })).toHaveCount(0);
  await shot(page, `bio-start-${theme}`);
  // Neurofeedback is one click back, with its own start.
  await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /Neurofeedback/ }).click();
  await expect(field.getByRole("group", { name: "Goal" })).toBeVisible();
});

test("a Heart session: live heart rate, a fixed goal after the first minute, birds, then the summary", async ({ page, theme }) => {
  test.setTimeout(90_000);
  const field = await toBio(page, theme);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
  await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
  await expect(field.getByRole("heading", { name: "Heart · Rain" })).toBeVisible();
  await startBody(page, 84);
  await page.clock.runFor(30_000);
  const live = field.locator('[data-area="bio-live"]');
  await expect(live.locator(".bio-big b")).toHaveText(/^8[3-5]$/);
  await expect(field.getByText(/Set after the first minute/)).toBeVisible();
  await page.clock.runFor(35_000);
  await expect(field.getByText(/\b(7[89]|80) bpm: 5 under the 8[3-5] you started at/)).toBeVisible();
  await page.evaluate(() => { (window as unknown as { __bpm: number }).__bpm = 70; });
  await page.clock.runFor(45_000);
  await expect(live.locator(".bio-stat[data-reward] b")).not.toHaveText("0");
  await shot(page, `bio-heart-${theme}`);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: false });
  await live.getByRole("button", { name: "End session" }).click();
  await expect(field.getByRole("heading", { name: "Session summary · Heart" })).toBeVisible();
  await expect(field.locator('[data-area="bio-summary"]')).toContainText("→");
  await shot(page, `bio-summary-${theme}`);
});

test("Body and Breath sessions show their own stage", async ({ page, theme }) => {
  test.setTimeout(60_000);
  const field = await toBio(page, theme);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
  await field.getByRole("group", { name: "Biofeedback mode" }).getByRole("button", { name: /Body/ }).click();
  await field.getByRole("group", { name: "Soundscape" }).getByRole("button", { name: /Ocean/ }).click();
  await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
  await startBody(page, 70);
  await page.clock.runFor(45_000);
  await expect(field.getByRole("heading", { name: "Body · Ocean" })).toBeVisible();
  await expect(field.getByRole("meter", { name: "Stillness" })).toBeVisible();
  await expect(field.getByText(/one gull call after each 20 s of stillness · [1-9]/)).toBeVisible();
  await shot(page, `bio-body-${theme}`);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: false });
  await field.locator('[data-area="bio-live"]').getByRole("button", { name: "End session" }).click();
  await expect(field.getByRole("heading", { name: "Session summary · Body" })).toBeVisible();
  await field.getByRole("button", { name: "Done" }).click();
  await field.getByRole("group", { name: "Biofeedback mode" }).getByRole("button", { name: /Breath/ }).click();
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
  await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
  await startBody(page, 66);
  await page.clock.runFor(20_000);
  await expect(field.getByRole("heading", { name: "Breath · Ocean" })).toBeVisible();
  await expect(field.getByRole("img", { name: /Breathing pacer/ })).toBeVisible();
  await expect(field.getByText(/6 breaths a minute · until you find your resonance rate · in 4\.0 s, out 6\.0 s/)).toBeVisible();
  await shot(page, `bio-breath-${theme}`);
});
