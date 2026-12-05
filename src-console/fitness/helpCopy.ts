// Settings › Health data › Checks and strap-only controls: the help beside "What Amara can and can't do yet".
// "How scoring works" (plain words, the same Charge weights the Intelligence card lists) and "What's in this build"
// (the NOOP-in-Amara port, written for Amara; not NOOP's changelog). Pure data so tests can pin it.
import { CHARGE_MODEL } from "./MorePages";

export type HelpItem = { title: string; body: string };

export function scoringGuide(model: ReadonlyArray<readonly [string, number]> = CHARGE_MODEL): HelpItem[] {
  const weights = model.map(([label, pct]) => `${label.toLowerCase()} about ${pct}%`).join(", ");
  return [
    { title: "Charge (recovery, 0–100%)", body: `Scored each morning from the night's sleep, against your own baselines rather than population averages: ${weights}. It needs about four nights to learn your baseline and shows "Calibrating" until then; it keeps sharpening over the first two weeks.` },
    { title: "Effort (0–100)", body: "A heart-rate load for the day from the time spent in each heart-rate zone. Day pages also show it on NOOP's 0–21 strain scale." },
    { title: "Sleep", body: "Staged into light, deep, REM and awake from the strap's movement and heart rate. Time asleep, efficiency and the stages come from that staging." },
    { title: "Where it runs", body: "All of it is NOOP's own scoring code, bundled inside Amara and run on this Mac from the strap's raw data, so the numbers match NOOP. Nothing is sent anywhere to be scored." },
  ];
}

/** The NOOP pages that are in Amara now, and where each lives. Only what's built; nothing promised. */
export const BUILD_ITEMS: ReadonlyArray<HelpItem & { where: string }> = [
  { title: "Your NOOP history", where: "Settings › Health data", body: "A one-time, read-only import of everything NOOP recorded, plus WHOOP data-export imports. NOOP's own files are never changed." },
  { title: "NOOP's scoring engine", where: "Settings › Health data", body: "Charge, Effort, sleep staging, HRV and the other daily scores, recomputed on this Mac." },
  { title: "Today, Sleep and Training", where: "Fitness", body: "The summary cards, your day so far, sleep stages and naps, workouts, plans and the exercise library." },
  { title: "Deep Timeline", where: "Fitness › Today", body: "Any metric for a whole day, zoomable down to single seconds." },
  { title: "Stress, Health, Heart and Breathe", where: "Fitness › Body", body: "Daytime stress, the illness watch and vitals, the read-only live console with beat-to-beat Rhythm and the HRV reading, and guided breathing. Today's optimal strain is on Today." },
  { title: "Trends, What moves you and Lab Book", where: "Fitness › Insights", body: "Your Monday–Sunday in one glance, trends and comparisons, which habits move your numbers, the Intelligence card with Charge reasons and baselines, lab results and your lift log." },
  { title: "Health notices", where: "Settings › Notifications", body: "Mac notifications for health notices, once per kind per day, each with its own switch." },
  { title: "Your own strap sync", where: "Settings › Health data", body: "Built for the WHOOP 4.0 and switched off: NOOP keeps the strap until you approve the takeover." },
];
