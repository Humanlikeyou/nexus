// Lucid dreaming without the strap (NOOP LucidDreamSettingsStore, pre-sleep training, morning check-in, cue notice).
// Pure: the settings with NOOP's defaults and ranges, the training rounds and prompts, the tally words, and the
// cue-notice rule. Overnight cues run in Amara's strap link (src-tauri whoop/lucid.rs + automations.rs) once it owns the strap.
import type { LucidJournal, LucidTally } from "../bindings.gen";

export type LucidSetting = { key: string; label: string; kind: "bool" | "int"; def: boolean | number; min?: number; max?: number; step?: number; unit?: string; help?: string };

/** NOOP's keys, defaults and ranges, except "Keep Mac awake", which Amara keeps off by default. */
export const LUCID_SETTINGS: readonly LucidSetting[] = [
  { key: "lucidDream.enabled", label: "Lucid Dream Mode", kind: "bool", def: false, help: "Watches your sleep overnight and gives a light buzz on the strap during steady REM. Runs once Amara owns the strap; until then NOOP's own Lucid mode is what runs." },
  { key: "lucidDream.monitoringDelayMinutes", label: "Start watching after", kind: "int", def: 270, min: 60, max: 600, step: 15, unit: "min" },
  { key: "lucidDream.stableREMMinutes", label: "Steady REM before a cue", kind: "int", def: 5, min: 1, max: 20, step: 1, unit: "min" },
  { key: "lucidDream.maxCuesPerEpisode", label: "Cues per REM episode", kind: "int", def: 2, min: 1, max: 4, step: 1 },
  { key: "lucidDream.cueDelaySeconds", label: "Time between cues", kind: "int", def: 60, min: 30, max: 300, step: 30, unit: "s" },
  { key: "lucidDream.stopOnArousal", label: "Stop cues if awakening or significant movement is detected", kind: "bool", def: true },
  { key: "lucidDream.loggingEnabled", label: "Logging", kind: "bool", def: true },
  { key: "lucidDream.notifyOnCue", label: "Notify on this Mac when a cue is recorded", kind: "bool", def: true, help: "When the Lucid log records new cues, Amara shows one Mac notification that day." },
  { key: "lucidDream.keepMacAwake", label: "Keep Mac awake overnight", kind: "bool", def: false, help: "Off by default. While Lucid is watching at night, Amara holds off idle sleep 15 minutes at a time (the display can still sleep), so cues keep running. It never overrides your power settings." },
  { key: "lucidDream.trainingMinutes", label: "Pre-sleep training", kind: "int", def: 10, min: 5, max: 20, step: 1, unit: "min" },
];

export const clampInt = (v: number, s: LucidSetting) => Math.min(s.max ?? v, Math.max(s.min ?? v, Math.round(v)));

/** The stored value, or NOOP's default; numbers clamped to NOOP's range, wrong types ignored. */
export function settingValue(stored: Record<string, unknown> | null, s: LucidSetting): boolean | number {
  const v = stored?.[s.key];
  if (s.kind === "bool") return typeof v === "boolean" ? v : (s.def as boolean);
  return typeof v === "number" && Number.isFinite(v) ? clampInt(v, s) : (s.def as number);
}

// ── Pre-sleep training (NOOP LucidDreamTrainingPlan) ──
export const ROUND_SECONDS = 60;
export const TRAINING_PROMPTS = [
  "Ask yourself: am I dreaming right now?",
  "Look around slowly. Notice anything unusual, and check your hands.",
  "Take a breath and notice your body. Is anything strange?",
  "Tell yourself: next time I feel this cue, I will know I am dreaming.",
];
export const CLOSING_PROMPT = "Done. Fall asleep repeating: next time I feel the cue, I will know I am dreaming.";

/** Where the practice is after `elapsedS` of `minutes`: the round (1-based), its prompt, and whether it's over. */
export function trainingStep(minutes: number, elapsedS: number): { round: number; total: number; prompt: string; done: boolean; left: number } {
  const total = Math.max(1, Math.round(minutes));
  const done = elapsedS >= total * ROUND_SECONDS;
  const round = Math.min(total, Math.floor(Math.max(0, elapsedS) / ROUND_SECONDS) + 1);
  return { round, total, done, prompt: done ? CLOSING_PROMPT : TRAINING_PROMPTS[(round - 1) % TRAINING_PROMPTS.length], left: Math.max(0, ROUND_SECONDS - (Math.max(0, elapsedS) % ROUND_SECONDS)) };
}

// ── Morning check-in tally (NOOP's words) ──
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
export function tallyLines(t: LucidTally | null | undefined): string[] {
  if (!t || !t.nights) return [];
  return [
    `Lucid on cued nights: ${t.lucidCued}/${t.cuedNights} (${pct(t.lucidCued, t.cuedNights)}) · uncued: ${t.lucidUncued}/${t.uncuedNights} (${pct(t.lucidUncued, t.uncuedNights)})`,
    `Woken by a cue: ${t.wokeFromCue}/${t.cuedNights} · dream recalled: ${t.recalled}/${t.nights}`,
  ];
}
/** A journal reply in the expected shape, or null (a bad reply must never break the Sleep tab). */
export function asJournal(v: unknown): LucidJournal | null {
  const j = v as LucidJournal | null;
  return j && typeof j === "object" && Array.isArray(j.checkIns) && j.tally && typeof j.tally === "object" && typeof j.nightCues === "number" ? j : null;
}
export const checkInLead = (j: LucidJournal) => (j.nightCues > 0 ? `Last night: ${j.nightCues} ${j.nightCues === 1 ? "cue" : "cues"} in the Lucid log.` : "Last night: no cues in the Lucid log.");

// ── Cue notice: once new cues appear in the Lucid log (the first read only sets the baseline) ──
export const CUES_SEEN_KEY = "amara.lucid.cuesSeen";
export function cueNotice(cuesSent: number, seen: number | null, notifyOn: boolean): { notify: boolean; newCues: number; seen: number } {
  if (seen == null || !Number.isFinite(seen) || cuesSent < seen) return { notify: false, newCues: 0, seen: cuesSent };
  const fresh = cuesSent - seen;
  return { notify: notifyOn && fresh > 0, newCues: fresh, seen: cuesSent };
}

// ── What Lucid is doing now (NOOP LucidDreamController.statusText, from Amara's strap link) ──
export function lucidStatusLine(owns: boolean, enabled: boolean, st: { lucidStatus: string; lucidLastCueAt: number | null } | null): string {
  if (!owns) return "Amara's copy of NOOP's Lucid settings. Cues run on the strap once you hand it to Amara; until then NOOP's Lucid mode runs.";
  if (!enabled) return "Lucid Mode is off.";
  const last = st?.lucidLastCueAt ? ` Last cue ${new Date(st.lucidLastCueAt * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" })}.` : "";
  return `${st?.lucidStatus || "Lucid Mode: waiting for sleep"}.${last}`.replace(/\.\./g, ".");
}
