import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, setMock, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Neuro redesign N6: Mindscape mounts and unmounts cleanly on a fake EEG stream, and leaves a postcard. NEURO_SHOTS=<dir> saves shots. */
const SHOTS = process.env.NEURO_SHOTS;
const museData = () => ({
  ...responses(),
  get_muse_state: { connected: true, device_name: "Muse 2", streaming: false },
  start_eeg_recording: "/tmp/mock-recording.bin", start_eeg_stream: null, stop_eeg_stream: null, stop_eeg_recording: null, save_session: "/tmp/mock-session.json",
  load_kv: null, save_kv: null, neuro_postcard_save: true, neuro_postcard_get: null,
});

/** A fake headset: 256 Hz in packets of 12, strong alpha (the calm the world grows from). */
async function startHeadset(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void; __n: number };
    w.__n = 0;
    setInterval(() => {
      for (let packet = 0; packet < 2; packet++) {
        const start = w.__n; w.__n += 12;
        for (const [i, channel] of ["TP9", "AF7", "AF8", "TP10"].entries()) {
          const samples = Array.from({ length: 12 }, (_, k) => { const t = (start + k) / 256; return 30 * Math.sin(2 * Math.PI * 10 * t) + 4 * Math.sin(2 * Math.PI * 22 * t + i) + 3 * Math.sin(2 * Math.PI * 6 * t); });
          w.__E2E_EMIT("muse-eeg", { timestamp: Date.now(), channel, samples, source: "live" });
        }
      }
    }, 80);
  });
}

test("N6: Mindscape mounts on the live screen, runs, unmounts cleanly, and the session keeps its postcard", async ({ page, theme, consoleErrors }) => {
  test.setTimeout(60_000);
  await openApp(page, { theme, data: museData() });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse 2", streaming: true });
  await field.getByRole("button", { name: "Calibrate first" }).click();
  await field.getByRole("button", { name: /^Start · \d+ min$/ }).click();
  await startHeadset(page);
  await page.clock.runFor(4_000);
  await field.getByRole("button", { name: "Begin baseline" }).click();
  await page.clock.runFor(42_000);
  await expect(field.getByRole("region", { name: "Live feedback" })).toBeVisible();

  const view = field.getByRole("region", { name: "Session in progress" }).getByRole("group", { name: "View" });
  await view.getByRole("button", { name: "Mindscape" }).click();
  const stage = field.getByRole("figure", { name: "Mindscape" });
  await expect(stage).toBeVisible();
  const canvas = stage.getByTestId("mindscape-canvas");
  await expect(canvas).toHaveAttribute("data-gl", "ready");
  await page.clock.runFor(2_000);
  await expect(stage.locator("figcaption")).toContainText(/%/);
  if (SHOTS) { await page.waitForTimeout(600); await stage.screenshot({ path: `${SHOTS}/neuro-mindscape-${theme}.png` }); }

  // Back to Classic: the stage is gone (the WebGL context released), the light is back.
  await view.getByRole("button", { name: "Classic" }).click();
  await expect(stage).toHaveCount(0);
  await expect(field.getByRole("region", { name: "Live feedback" })).toHaveAttribute("data-view", "classic");
  // And Mindscape again, then the session ends there: its last scene is stored with the saved session.
  await view.getByRole("button", { name: "Mindscape" }).click();
  await expect(field.getByTestId("mindscape-canvas")).toHaveAttribute("data-gl", "ready");
  await page.clock.runFor(1_000);
  await field.getByRole("button", { name: "Stop session" }).click();
  await setMock(page, "get_muse_state", { connected: true, device_name: "Muse 2", streaming: false });
  await page.clock.runFor(6_000);
  await expect(field.getByTestId("mindscape-canvas")).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __E2E_CALLS: Array<{ cmd: string; args?: { pngBase64?: string } }> }).__E2E_CALLS
    .filter((c) => c.cmd === "neuro_postcard_save").map((c) => (c.args?.pngBase64 ?? "").slice(0, 8)))).toEqual(["iVBORw0K"]);
  await expect(field.getByRole("figure", { name: "Mindscape postcard" }).getByRole("img")).toBeVisible();
  expect(consoleErrors.filter((e) => !/^\[(scheduler|continuity)\]/.test(e))).toEqual([]);
});
