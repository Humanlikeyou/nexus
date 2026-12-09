import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, setMock, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/**
 * Prompt 33: full-page shots of the Neuro page on mocked data, to compare with the approved mock-ups
 * (~/nexus-review-1209/claude-handoff/mockups). Runs only with NEURO_SHOTS=<dir>, dark theme.
 */
const SHOTS = process.env.NEURO_SHOTS;

const sum = (focus: number, calm: number, tit: number | null) => ({ avg_focus: focus, avg_relaxation: calm, avg_hr: null, max_hr: null, avg_hrv: null, time_in_target_pct: tit, score_scale: 100 });
const curve = (n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => Math.round(from + (to - from) * (i / (n - 1)) + 3 * Math.sin(i / 2)));
const brainDetail = (protocol: string, score: number[]) => ({
  protocol_name: protocol, follow: "brain", birds: 4, calm_seconds: 312, clean_pct: 93.4, trained_seconds: 900, held_seconds: { blink: 6, jaw: 2, movement: 1 },
  artifact_events: { jaw: 2, blink: 9, movement: 1 }, relaxation_baseline: 48, alpha_eyes_closed_ratio: 1.9, score_kind: "protocol", score, in_target: score.map((s) => (s > 58 ? 1 : 0.2)), timeline_secs: 900,
});
const body = { today: { recovery: 68, hrv: 54, rhr: 52, strain: 11, sleep_total_min: 432 }, latest_night: { day: "2026-10-27", total_sleep_min: 432, efficiency: 91, deep_min: 92, rem_min: 104, light_min: 230 } };
const wave = (n: number, base: number, amp: number, k: number) => Array.from({ length: n }, (_, i) => +(base + amp * Math.sin(i / 7 + k)).toFixed(1));
const samples = (alpha: number) => ({ stepSecs: 5, bands: { delta: wave(200, 18, 2, 0), theta: wave(200, 14, 1.5, 1), alpha: wave(200, alpha, 3, 2), beta: wave(200, 24, 2, 3), gamma: wave(200, 13, 1, 4) },
  focus: wave(200, 55, 6, 1), calm: wave(200, 68, 8, 2), contact: { TP9: 97, AF7: 99, AF8: 98, TP10: 96 } });
export const SHOT_SESSIONS = [
  { id: "s-1", device_type: "muse", start: "2026-10-27T21:40:00+09:00", end: "2026-10-27T21:58:00+09:00", duration_secs: 1080, data_points: 1, file_path: "eeg_20261027_214000.ndjson", summary: sum(58, 71, 64), body_context: body, detail: brainDetail("Alpha / theta", curve(18, 40, 78)), samples: samples(31) },
  { id: "s-2", device_type: "muse", start: "2026-10-26T07:15:00+09:00", end: "2026-10-26T07:25:00+09:00", duration_secs: 600, data_points: 1, file_path: "eeg_20261026_071500.ndjson", summary: sum(52, 66, null), detail: { protocol_name: "Resonance pacer", follow: "breath", birds: 3, calm_seconds: 240, clean_pct: 90 } },
  { id: "s-3", device_type: "muse", start: "2026-10-25T22:05:00+09:00", end: "2026-10-25T22:32:00+09:00", duration_secs: 1620, data_points: 1, file_path: "eeg_20261025_220500.ndjson", summary: sum(50, 57, null), samples: samples(25) },
  { id: "s-4", device_type: "muse", start: "2026-10-24T09:30:00+09:00", end: "2026-10-24T09:45:00+09:00", duration_secs: 900, data_points: 1, file_path: "eeg_20261024_093000.ndjson", summary: sum(61, 60, 61), detail: brainDetail("Beta calm", curve(15, 45, 66)), samples: samples(26) },
  { id: "s-5", device_type: "muse", start: "2026-10-23T21:10:00+09:00", end: "2026-10-23T21:30:00+09:00", duration_secs: 1200, data_points: 1, file_path: "eeg_20261023_211000.ndjson", summary: sum(55, 63, 55), detail: brainDetail("Alpha / theta", curve(20, 38, 60)), samples: samples(24) },
  { id: "s-6", device_type: "muse", start: "2026-10-22T07:00:00+09:00", end: "2026-10-22T07:08:00+09:00", duration_secs: 480, data_points: 1, file_path: "eeg_20261022_070000.ndjson", summary: sum(49, 58, null), detail: { protocol_name: "HRV coherence", follow: "heart", birds: 2, calm_seconds: 150, clean_pct: 88 } },
  { id: "s-7", device_type: "muse", start: "2026-10-21T13:20:00+09:00", end: "2026-10-21T13:32:00+09:00", duration_secs: 720, data_points: 1, file_path: "eeg_20261021_132000.ndjson", summary: sum(50, 55, null) },
];
const CAL = [{ id: "c1", createdAt: "2026-10-28T07:12:00+09:00", kind: "pre_meditation", source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [
    { condition: "eyes_open", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 28, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 21 }, alphaPeakHz: null, alphaPeakEpochs: 0, alphaPeakClear: false, variability: null } },
    { condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 27, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 41 }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, alphaPeakClear: true, variability: null } },
  ] }];

export const shotData = (connected = true) => ({
  ...responses(), list_sessions: SHOT_SESSIONS, get_muse_state: { connected, device_name: "Muse S", streaming: false },
  load_kv: null, save_kv: null, neuro_calibration_list: CAL, hemisync_sessions: [],
  neuro_baseline_get: { version: "v1", note: "", alphaReactivity: { median: 1.9, robustSd: 0.2, n: 6 }, conditions: [
    { condition: "eyes_open", recordings: 6, relBands: { alpha: { median: 21, robustSd: 2, n: 6 } }, alphaPeakHz: null, confidence: "moderate", uncertainty: "" },
    { condition: "eyes_closed", recordings: 6, relBands: { alpha: { median: 41, robustSd: 3, n: 6 } }, alphaPeakHz: { median: 10.2, robustSd: 0.2, n: 6 }, confidence: "moderate", uncertainty: "" }] },
});

export async function toNeuro(page: Page) {
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  await expect(field.getByRole("heading", { level: 1, name: "Neuro" })).toBeVisible();
  return field;
}

/** Shoots the whole scrolled field, not just the viewport. */
export async function fieldShot(page: Page, name: string) {
  const el = page.locator(".neuro").first();
  const h = await el.evaluate((n) => n.scrollHeight);
  await page.setViewportSize({ width: 1440, height: Math.min(8000, h + 200) });
  await page.waitForTimeout(800);
  await el.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

test.describe("neuro shots", () => {
  test.skip(!SHOTS, "NEURO_SHOTS not set");
  test("01 idle", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openApp(page, { theme, data: shotData() });
    await toNeuro(page);
    await fieldShot(page, "01-home-idle");
    const boxes = await page.evaluate(() => [...document.querySelectorAll(".neuro > *")].map((n) => { const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return `${n.className} ${Math.round(r.y)} ${Math.round(r.height)} op=${cs.opacity} vis=${cs.visibility}`; }));
    console.log(boxes.join("\n"));
    await page.screenshot({ path: `${SHOTS}/01-page.png`, fullPage: true });
  });
  test("02 modes", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    await page.addInitScript(() => localStorage.setItem("nexus.sampleAdapters", "1"));
    await openApp(page, { theme, data: shotData() });
    const field = await toNeuro(page);
    const start = field.getByRole("region", { name: "Start a session" });
    const tiles = start.getByRole("group", { name: "Kind of session" });
    await tiles.getByRole("button", { name: /^Biofeedback/ }).click();
    await start.getByRole("group", { name: "Follow your" }).getByRole("button", { name: "Breath" }).click();
    await page.waitForTimeout(400);
    await start.screenshot({ path: `${SHOTS}/02-bio.png` });
    await start.getByRole("button", { name: /^Meter/ }).click();
    await start.screenshot({ path: `${SHOTS}/02-bio-picker.png` });
    await page.keyboard.press("Escape");
    await tiles.getByRole("button", { name: /^Hemi-Sync/ }).click();
    await page.waitForTimeout(400);
    await start.screenshot({ path: `${SHOTS}/02-hemi.png` });
    await tiles.getByRole("button", { name: /^Just record/ }).click();
    await start.screenshot({ path: `${SHOTS}/02-raw.png` });
    await tiles.getByRole("button", { name: /^Neurofeedback/ }).click();
    await start.getByRole("button", { name: /^Protocol/ }).click();
    await start.screenshot({ path: `${SHOTS}/01-picker-open.png` });
    await start.getByRole("option", { name: /^Frontal gamma/ }).click();
    await start.screenshot({ path: `${SHOTS}/02-picker-closed.png` });
  });
  test("03 live neurofeedback", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    test.setTimeout(90_000);
    await openApp(page, { theme, data: { ...shotData(), start_eeg_recording: "/tmp/m.bin", start_eeg_stream: null, stop_eeg_stream: null, stop_eeg_recording: null, save_session: "/tmp/s.json" } });
    const field = await toNeuro(page);
    await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
    await field.getByRole("button", { name: "Calibrate first" }).click();
    await field.getByRole("button", { name: /^Start · \d+ min$/ }).click();
    await page.evaluate(() => {
      const w = window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void; __a: number; __n: number; __p: number; __ph: number };
      w.__a = 14; w.__n = 0; w.__p = 0; w.__ph = 0;
      setInterval(() => {
        for (let k = 0; k < 2; k++) {
          const st = w.__n; w.__n += 12;
          const smp = (seed: number) => Array.from({ length: 12 }, (_, i) => { const t = (st + i) / 256; return w.__a * Math.sin(2 * Math.PI * 10 * t) + 4 * Math.sin(2 * Math.PI * 22 * t + seed) + 3 * Math.sin(2 * Math.PI * 6 * t) + 2 * Math.sin(2 * Math.PI * 47 * t + seed); });
          for (const [i, c] of ["TP9", "AF7", "AF8", "TP10"].entries()) w.__E2E_EMIT("muse-eeg", { timestamp: Date.now(), channel: c, samples: smp(i), source: "live" });
        }
        const ppg = Array.from({ length: 6 }, () => { w.__ph += 61 / 60 / 64; w.__p++; const q = w.__ph % 1; return Math.round(100000 + 400 * Math.exp(-((q - 0.15) ** 2) / 0.004) - 120 * q); });
        w.__E2E_EMIT("muse-ppg", { timestamp: Date.now(), channel: "infrared", sequence: w.__p, samples: ppg });
        w.__E2E_EMIT("muse-motion", { timestamp: Date.now(), sensor: "gyroscope", unit: "deg/s", sequence: w.__p, samples: [[0.4, 0.2, 0.1], [0.3, 0.1, 0.2], [0.4, 0.2, 0.1]] });
      }, 80);
    });
    await page.clock.runFor(4_000);
    await field.getByRole("button", { name: "Begin baseline" }).click();
    await page.clock.runFor(43_000);
    await page.evaluate(() => { (window as unknown as { __a: number }).__a = 40; });
    for (let i = 0; i < 40; i++) await page.clock.runFor(1_000);
    await page.waitForTimeout(1500);
    await page.evaluate(() => { document.querySelectorAll("main, .active-field").forEach((el) => { (el as HTMLElement).scrollTop = 0; }); });
    await fieldShot(page, "03-live-nf");
    await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: false });
    await field.getByRole("button", { name: "End session" }).click();
    await page.clock.runFor(3_000);
    await page.waitForTimeout(800);
    await fieldShot(page, "05-done");
  });
  test("04 live biofeedback", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    test.setTimeout(90_000);
    await openApp(page, { theme, data: { ...shotData(), start_eeg_recording: "/tmp/m.bin", start_eeg_stream: null, stop_eeg_stream: null, stop_eeg_recording: null, save_session: "/tmp/s.json" } });
    const field = await toNeuro(page);
    await field.getByRole("group", { name: "Kind of session" }).getByRole("button", { name: /^Biofeedback/ }).click();
    await field.getByRole("group", { name: "Follow your" }).getByRole("button", { name: "Breath" }).click();
    await setMock(page, "get_muse_state", { connected: true, device_name: "Muse S", streaming: true });
    await field.getByRole("button", { name: "Start biofeedback · 10 min" }).click();
    await page.evaluate(() => {
      const w = window as unknown as { __E2E_EMIT: (e: string, p: unknown) => void; __p: number; __ph: number };
      w.__p = 0; w.__ph = 0;
      setInterval(() => {
        const samples = Array.from({ length: 6 }, () => { w.__ph += (62 + 6 * Math.sin(2 * Math.PI * 0.1 * w.__p / 64)) / 60 / 64; w.__p++; const k = w.__ph % 1; return Math.round(100000 + 400 * Math.exp(-((k - 0.15) ** 2) / 0.004) - 120 * k); });
        w.__E2E_EMIT("muse-ppg", { timestamp: Date.now(), channel: "infrared", sequence: w.__p, samples });
        w.__E2E_EMIT("muse-motion", { timestamp: Date.now(), sensor: "gyroscope", unit: "deg/s", sequence: w.__p, samples: [[0.4, 0.2, 0.1], [0.3, 0.1, 0.2], [0.4, 0.2, 0.1]] });
      }, 94);
    });
    for (let i = 0; i < 90; i++) await page.clock.runFor(1_000);
    await page.waitForTimeout(1200);
    await fieldShot(page, "04-live-bio");
  });
  test("05 full detail", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    await openApp(page, { theme, data: shotData() });
    const field = await toNeuro(page);
    await field.getByRole("button", { name: "Open session" }).click();
    await fieldShot(page, "05-full");
  });
  test("07-09 concepts", async ({ page, theme }) => {
    test.skip(theme !== "dark", "dark only");
    await openApp(page, { theme, data: shotData() });
    const field = await toNeuro(page);
    for (const [name, file] of [["Mindscape", "07-mindscape"], ["Brain Weather", "08-brain-weather"], ["Threshold", "09-threshold"]] as const) {
      await field.getByRole("region", { name: "Explore" }).getByRole("button", { name: new RegExp(name) }).click();
      await expect(field.getByRole("heading", { level: 1, name })).toBeVisible();
      await fieldShot(page, file);
      await field.getByRole("button", { name: "Exit" }).click();
    }
  });
});
