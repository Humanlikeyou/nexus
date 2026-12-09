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

test("N4: the Sessions rail lists every session with its facts, and a card opens that session's detail", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, data: { ...responses(), list_sessions: SESS, get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: [], hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const rail = field.getByRole("list", { name: "Recordings" });
  await expect(rail).toBeVisible();
  const cards = rail.getByRole("button");
  await expect(cards).toHaveCount(2);
  // Newest first: the Brain session, with its protocol, birds, calm time, clean time and a score line.
  await expect(cards.nth(0)).toContainText("Feedback · Brain · Overall calm");
  await expect(cards.nth(0)).toContainText("4 birds · 5 min 12 s calm · 93% clean");
  await expect(cards.nth(0).locator("svg path")).toHaveCount(1);
  await expect(cards.nth(1)).toContainText("Just record");

  // Open the plain recording, then the Brain session from the rail.
  await cards.nth(1).click();
  await expect(field.getByRole("heading", { name: "Just record" })).toBeVisible();
  await cards.nth(0).click();
  await expect(cards.nth(0)).toHaveAttribute("aria-pressed", "true");
  const report = field.getByRole("region", { name: "Feedback · Brain · Overall calm" });
  await expect(report).toBeVisible();
  await expect(report.getByRole("img", { name: /Overall calm over the session, 0 to 100; \d+ calm zones? shaded/ })).toBeVisible();
  const tiles = report.getByRole("list", { name: "How the session went" });
  for (const t of ["Clean time93%", "Jaw2", "Blink9", "Motion1", "Birds4", "Calm time5 min 12 s"]) await expect(tiles).toContainText(t);
  await expect(report.getByRole("textbox", { name: "Session label" })).toBeVisible();
  await expect(report.getByRole("img", { name: "Mindscape postcard: none for this session" })).toBeVisible();
  if (SHOTS) await report.screenshot({ path: `${SHOTS}/neuro-session-detail-${theme}.png` });
  if (SHOTS) await rail.screenshot({ path: `${SHOTS}/neuro-sessions-rail-${theme}.png` });
  expect(consoleErrors.filter((e) => !/^\[(scheduler|continuity)\]/.test(e))).toEqual([]);
});

const CAL = [{ id: "c1", createdAt: "2026-10-27T21:30:00+09:00", kind: "pre_meditation", source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [{ condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 27, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 41 }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, alphaPeakClear: true, variability: null } }] }];

test("N5: Progress shows four small charts over 7 / 30 / 90 days, with What the Muse found in the same section", async ({ page, theme }) => {
  await openApp(page, { theme, data: { ...responses(), list_sessions: SESS, get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null, neuro_calibration_list: CAL, hemisync_sessions: [] } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  const progress = field.getByRole("region", { name: "Progress" });
  await expect(progress).toBeVisible();
  const win = progress.getByRole("group", { name: "Progress window" });
  await expect(win.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
  for (const t of ["Alpha peak", "Calm time and birds", "Clean time", /^Heart rhythm\s*estimate$/]) await expect(progress.getByRole("heading", { level: 3, name: t })).toBeVisible();
  await expect(progress.getByRole("region", { name: "Alpha peak" })).toContainText("10.2 Hz");
  await expect(progress.getByRole("region", { name: "Clean time" })).toContainText("93%");
  await expect(progress.getByRole("region", { name: "Calm time and birds" })).toContainText("5.2 min calm a session");
  await expect(progress.getByRole("img", { name: /Individual alpha peak, Hz: 1 point/ })).toBeVisible();
  await expect(progress.getByRole("region", { name: /Heart rhythm/ })).toContainText("Shows after a Feedback · Heart or Breath session.");
  await expect(progress.locator(".np__found .nx-found")).toHaveCount(1);
  // A shorter window drops the October points (the page's clock is Oct 28, 2026; 7 days still holds them).
  await win.getByRole("button", { name: "7 days" }).click();
  await expect(progress.getByRole("region", { name: "Alpha peak" })).toContainText("10.2 Hz");
  if (SHOTS) await progress.screenshot({ path: `${SHOTS}/neuro-progress-${theme}.png` });
});
