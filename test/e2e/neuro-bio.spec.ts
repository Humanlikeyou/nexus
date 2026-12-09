import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, setMock, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Decision 0082, N3: Feedback › Follow Heart / Breath on mocked heart (PPG) and motion. NEURO_SHOTS=<dir> saves screenshots. */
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
    const w = window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void; __bpm: number; __p: number; __ph: number; __move: boolean; __swing: number };
    w.__bpm = rate; w.__p = 0; w.__ph = 0; w.__move = false; w.__swing = 6;
    setInterval(() => {
      const samples = Array.from({ length: 6 }, () => {
        // A 0.1 Hz swing in heart rate (slow breathing), so coherence has something to find.
        w.__ph += (w.__bpm + w.__swing * Math.sin(2 * Math.PI * 0.1 * w.__p / 64)) / 60 / 64; w.__p++;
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
  // Prompt 33 (mock-up 02): Biofeedback is its own tile again; Follow your Heart / Breath / Body.
  await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /^Biofeedback/ }).click();
  await field.getByRole("group", { name: "Follow your" }).getByRole("button", { name: "Heart" }).click();
  return field;
}
const follow = (field: ReturnType<typeof activeField>, f: "Heart" | "Breath" | "Body") => field.getByRole("group", { name: "Follow your" }).getByRole("button", { name: f }).click();

test("Feedback › Heart and Breath: protocol picker, soundscapes, the Find my pace pace, length", async ({ page, theme }) => {
  const field = await toBio(page, theme);
  await expect(field.getByRole("group", { name: "Soundscape" }).getByRole("button")).toHaveText([/Rain/, /Forest/, /Ocean/, /Quiet/]);
  await field.getByRole("button", { name: /^Meter/ }).click();
  await expect(field.getByRole("listbox", { name: "Heart protocols" }).getByRole("option")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await follow(field, "Breath");
  await field.getByRole("group", { name: "Session length" }).getByRole("button", { name: "5", exact: true }).click();
  await expect(field.getByRole("button", { name: "Start biofeedback · 5 min" })).toBeVisible();
  // The pace comes from Fitness › Breathe › Resonance › Find my pace; no second resonance test here.
  await expect(field.getByRole("group", { name: "Your resonance pace" })).toBeVisible();
  await expect(field.getByRole("group", { name: "Your resonance pace" }).getByRole("button", { name: "Find my pace" })).toBeVisible();
  await expect(field.getByRole("heading", { name: "Find your resonance rate" })).toHaveCount(0);
  await shot(page, `bio-start-${theme}`);
  // Body has no meter and no pace; Neurofeedback is one tile away, with the goal and the plan.
  await follow(field, "Body");
  await expect(field.getByRole("button", { name: /^Meter/ })).toHaveCount(0);
  await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /^Neurofeedback/ }).click();
  await expect(field.getByRole("group", { name: "Goal" })).toBeVisible();
});

test("a Heart session (HRV coherence): live score from Muse PPG, birds and calm time, then the summary", async ({ page, theme }) => {
  test.setTimeout(90_000);
  const field = await toBio(page, theme);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
  await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
  await expect(field.getByRole("heading", { name: "HRV coherence · Forest" })).toBeVisible();
  await startBody(page, 66);
  await page.clock.runFor(90_000);
  const live = field.locator('[data-area="bio-live"]');
  // Prompt 33 (mock-up 04): the hero's big number is the heart rate; heart beat to beat is Muse PPG.
  await expect(live.locator(".nm-hero__big b")).toHaveText(/^\d+$/);
  await expect(field.getByRole("region", { name: "Heart, beat to beat" })).toContainText("Muse PPG");
  await expect(field.getByRole("region", { name: "How the sound follows you" }).getByRole("listitem")).toHaveCount(4);
  await shot(page, `bio-heart-${theme}`);
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: false });
  await field.getByRole("region", { name: "Session in progress" }).getByRole("button", { name: "End session" }).click();
  // Prompt 33 (mock-up 05): the saved bar says what the session did.
  const saved = field.getByRole("status", { name: "Session saved" });
  await expect(saved).toBeVisible();
  await expect(saved).toContainText(/\d+ birds?/);
  await shot(page, `bio-summary-${theme}`);
});

test("Breath is the resonance pacer at your Find my pace pace", async ({ page, theme }) => {
  test.setTimeout(60_000);
  const field = await toBio(page, theme);
  await follow(field, "Breath");
  await field.getByRole("group", { name: "Soundscape" }).getByRole("button", { name: /Ocean/ }).click();
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
  await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
  await startBody(page, 66);
  await page.clock.runFor(20_000);
  await expect(field.getByRole("heading", { name: "Resonance pacer · Ocean" })).toBeVisible();
  await expect(field.getByRole("img", { name: /Breathing pacer/ })).toBeVisible();
  await expect(field.locator('[data-area="bio-live"] .nm-hero__big')).toHaveText("6breaths / min · a starting pace");
  await expect(field.getByText(/^breathe (in|out)$/)).toBeVisible();
  await shot(page, `bio-breath-${theme}`);
});
