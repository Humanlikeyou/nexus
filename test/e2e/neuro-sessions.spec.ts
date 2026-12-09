import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Neuro redesign N4: the Sessions rail on the idle Neuro page, and one session's detail opened from it. NEURO_SHOTS=<dir> saves a shot. */
const SHOTS = process.env.NEURO_SHOTS;
const summary = { avg_focus: 58, avg_relaxation: 71, avg_hr: null, max_hr: null, avg_hrv: null, time_in_target_pct: 64, score_scale: 100 };
const score = Array.from({ length: 60 }, (_, i) => Math.round(40 + 30 * (i / 59) + 4 * Math.sin(i / 3)));
const inTarget = score.map((s) => (s > 58 ? 1 : 0.2));
const SESS = [
  { id: "brain-1", device_type: "muse", start: "2026-10-27T21:40:00+09:00", end: "2026-10-27T21:59:00+09:00", duration_secs: 1140, data_points: 1, file_path: "eeg_20261027_214000.ndjson", summary,
    detail: { protocol_name: "Overall calm", follow: "brain", birds: 4, calm_seconds: 312, clean_pct: 93.4, trained_seconds: 900, held_seconds: { blink: 6, jaw: 2, movement: 1 },
      artifact_events: { jaw: 2, blink: 9, movement: 1 }, relaxation_baseline: 48, alpha_eyes_closed_ratio: 1.9, score_kind: "protocol", score, in_target: inTarget, timeline_secs: 900 } },
  { id: "raw-1", device_type: "muse", start: "2026-10-26T13:20:00+09:00", end: "2026-10-26T13:32:00+09:00", duration_secs: 720, data_points: 1, file_path: "eeg_20261026_132000.ndjson",
    summary: { ...summary, time_in_target_pct: null } },
];

test("N4 / prompt 33: the Sessions rail lists every session with its score, and a card opens that session's detail", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, data: { ...responses(), list_sessions: SESS, get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: [], hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const rail = field.getByRole("list", { name: "Recordings" });
  await expect(rail).toBeVisible();
  const cards = rail.getByRole("button");
  await expect(cards).toHaveCount(2);
  // Newest first: the Brain session by its protocol, with its score; Just record has none.
  await expect(cards.nth(0)).toContainText("Overall calm");
  await expect(cards.nth(0)).toContainText("Yesterday · 21:40 · 19 min");
  await expect(cards.nth(1)).toContainText("Just record");
  await expect(cards.nth(1)).toContainText("—");
  // The short detail (mock-up 01): four numbers, the score minute by minute, Open session for the full one.
  const short = field.getByRole("region", { name: "Neurofeedback · Overall calm session" });
  await expect(short.getByRole("list", { name: "Session numbers" })).toContainText("Score");
  await expect(short.getByRole("img", { name: /^Score per minute, 19 minutes/ })).toBeVisible();
  await short.getByRole("button", { name: "Open session" }).click();
  // Mock-up 05: the full detail, six numbers and how it ran from the saved summary.
  const report = field.getByRole("region", { name: "Neurofeedback · Overall calm session" });
  await expect(report.getByRole("list", { name: "Session numbers" }).getByRole("listitem")).toHaveCount(6);
  await expect(report).toContainText("Overall calm · 93% clean · 4 birds · 5 min 12 s calm · jaw 2 · blink 9 · motion 1");
  // The rail filter: Raw shows only Just record.
  await field.getByRole("group", { name: "Show sessions" }).getByRole("button", { name: "Raw" }).click();
  await expect(cards).toHaveCount(1);
  if (SHOTS) await field.locator("#nx-sec-sessions").screenshot({ path: `${SHOTS}/neuro-sessions-${theme}.png` });
  expect(consoleErrors.filter((e) => !/^\[(scheduler|continuity)\]/.test(e))).toEqual([]);
});

const CAL = [{ id: "c1", createdAt: "2026-10-27T21:30:00+09:00", kind: "pre_meditation", source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [{ condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 27, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 41 }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, alphaPeakClear: true, variability: null } }] }];

test("N5 / prompt 33: Progress is focus and calm over time, the resting baseline and what works, over 7 / 30 / 90 days", async ({ page, theme }) => {
  await openApp(page, { theme, data: { ...responses(), list_sessions: SESS, get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: CAL, hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const progress = field.getByRole("region", { name: "Progress" });
  await expect(progress).toBeVisible();
  const win = progress.getByRole("group", { name: "Progress window" });
  await expect(win.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
  for (const t of ["Focus and calm over time", "Resting baseline", "What works for you"]) await expect(progress.getByRole("heading", { level: 2, name: t })).toBeVisible();
  await expect(progress.getByRole("img", { name: "Calm and focus over 2 sessions in the last 30 days" })).toBeVisible();
  // No baseline is saved in this mock, and two sessions are too few to say what works: both say so.
  await expect(progress.getByText("No baseline yet. Turn on Calibrate before a session and it builds over time.")).toBeVisible();
  await expect(progress.getByText(/^Shows once a kind of session has two or more/)).toBeVisible();
  // A shorter window keeps these October sessions (the page's clock is Oct 28, 2026).
  await win.getByRole("button", { name: "7 days" }).click();
  await expect(progress.getByRole("img", { name: "Calm and focus over 2 sessions in the last 7 days" })).toBeVisible();
  if (SHOTS) await progress.screenshot({ path: `${SHOTS}/neuro-progress-${theme}.png` });
});
