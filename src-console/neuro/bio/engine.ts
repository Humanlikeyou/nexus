/**
 * Decision 0082 (Round 5 mock-ups 19–20): the biofeedback session as plain, testable steps.
 *
 * The sound is the feedback. One level (0–1) drives the soundscape (rain heaviness, wind, waves), and a
 * bird call is the reward. Every goal is fixed for the whole session: doing well is rewarded, never made
 * harder. When the signal drops out the level holds and nothing is counted.
 *
 * - Heart: the goal is set once, after the first minute: 5 bpm under the heart rate you started at,
 *   never under your night resting rate. Seated, awake heart rate sits well above the night resting rate
 *   (Taisun's Muse sessions read 80–87 bpm against a resting rate in the 50s), so a goal at the night rate
 *   would never pay out. One bird per 10 s held at or under the goal.
 * - Breath: a pacer at the resonance rate (in 40 %, out 60 %). Each breath's heart swing (highest minus lowest
 *   beat-to-beat rate in that breath) is the signal; a breath is in rhythm when the swing reaches the goal.
 *   One bird per 3 breaths in rhythm.
 * - Body: stillness from the gyroscope. One bird (a gull on Ocean) per 20 s still.
 * - Resonance test: the pacer at six rates, two minutes each; the first 30 s of each rate settle and are not
 *   counted. The rate with the biggest average swing is the result.
 */

import type { BioMetricId } from "./bioMetric";

export type BioMode = "heart" | "breath" | "body" | "resonance";
export type Scape = "rain" | "forest" | "ocean" | "quiet";
export type BioStatus = "starting" | "settling" | "calm" | "held" | "in rhythm" | "finding rhythm" | "still" | "moving" | "paused";

export type BioConfig = {
  mode: BioMode;
  scape: Scape;
  minutes: number;
  /** Night resting heart rate (WHOOP, median of the last 7 nights), or null when NOOP has none. */
  restingHr: number | null;
  /** Breaths a minute for the Breath pacer (the resonance rate, or 6 until the test has run). */
  rate: number;
  /** Heart swing per breath (bpm) that counts as in rhythm. Fixed for the session. */
  swingGoal: number;
  /** N3 Feedback: the picked Heart / Breath protocol (feedbackProtocols.ts). Absent in older sessions. */
  protocol?: string;
  /** N3: a scored protocol (HRV coherence, LF/HF balance, Recovery tone, Vagal share) decides calm and birds. */
  metric?: BioMetricId | null;
};

export type Beat = { at: number; bpm: number };
export type BioInput = { now: number; hr: number | null; beats: Beat[]; moved: boolean | null; /** N3: the scored protocol's calm, 0–1 (higher is calmer), or null while it warms up. */ metric?: number | null };

export const HEART_BIRD_S = 10;
/** N3: a scored protocol counts as calm at or above this (fixed for the session, like every goal here). A guess. */
export const METRIC_GOAL = 0.5;
/** N3: one bird per this many seconds held at or above the goal. */
export const METRIC_BIRD_S = 10;
export const BREATHS_PER_BIRD = 3;
export const BODY_BIRD_S = 20;
export const HEART_SETTLE_S = 60;
export const HEART_GOAL_DROP = 5;
export const DEFAULT_RATE = 6;
export const DEFAULT_SWING_GOAL = 6;
export const RESONANCE_RATES = [4.5, 5, 5.5, 6, 6.5, 7] as const;
export const RESONANCE_STAGE_S = 120;
const RESONANCE_SETTLE_S = 30;
/** About a 5 s time constant at 4 steps a second: "it changes slowly, over seconds, never jumpy". */
const LEVEL_EASE = 0.05;
const TRACE_EVERY_S = 2;

export type BioState = {
  config: BioConfig;
  startedAt: number;
  lastAt: number;
  /** Seconds of session time (pauses excluded). */
  elapsed: number;
  paused: boolean;
  done: boolean;
  status: BioStatus;
  hr: number | null;
  startHr: number | null;
  goalHr: number | null;
  /** Heart rate every 2 s of session time. */
  trace: Array<{ t: number; bpm: number }>;
  level: number;
  peak: { level: number; t: number } | null;
  birds: number;
  /** Seconds counted (signal good, not paused) and, of those, seconds calm / still. */
  countedS: number;
  goodS: number;
  heldS: number;
  runS: number;
  breaths: number;
  breathsInRhythm: number;
  rhythmRun: number;
  lastSwing: number | null;
  stillness: number;
  beats: Beat[];
  /** Resonance test: swings per rate, in RESONANCE_RATES order. */
  stageSwings: number[][];
  /** N3: the scored protocol's latest calm (0–1). */
  metric?: number | null;
};

export function initBio(config: BioConfig, now: number): BioState {
  return {
    config, startedAt: now, lastAt: now, elapsed: 0, paused: false, done: false, status: "starting",
    hr: null, startHr: null, goalHr: null, trace: [], level: config.mode === "body" ? 0.5 : 0.7, peak: null, birds: 0,
    countedS: 0, goodS: 0, heldS: 0, runS: 0, breaths: 0, breathsInRhythm: 0, rhythmRun: 0, lastSwing: null, stillness: 0,
    beats: [], stageSwings: RESONANCE_RATES.map(() => []),
  };
}

export const sessionSeconds = (c: BioConfig) => (c.mode === "resonance" ? RESONANCE_RATES.length * RESONANCE_STAGE_S : c.minutes * 60);

/** The pacer rate at a moment of session time (it steps through six rates in the resonance test). */
export function rateAt(c: BioConfig, elapsed: number): number {
  if (c.mode !== "resonance") return c.rate;
  return RESONANCE_RATES[Math.min(RESONANCE_RATES.length - 1, Math.floor(elapsed / RESONANCE_STAGE_S))];
}

export type Pacer = { phase: "in" | "out"; /** 0 (empty) – 1 (full lungs). */ size: number; inS: number; outS: number; breath: number };

/** Breathe in for 40 % of each breath and out for 60 %, the circle following a smooth ease. */
export function pacer(rate: number, elapsed: number, from = 0): Pacer {
  const period = 60 / rate, inS = period * 0.4, outS = period - inS;
  const t = Math.max(0, elapsed - from), k = t % period, breath = Math.floor(t / period);
  const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
  return k < inS ? { phase: "in", size: ease(k / inS), inS, outS, breath } : { phase: "out", size: 1 - ease((k - inS) / outS), inS, outS, breath };
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Highest minus lowest beat rate between two moments; null when there are too few beats to tell. */
export function swingBetween(beats: Beat[], from: number, to: number): number | null {
  const inside = beats.filter((b) => b.at >= from && b.at < to).map((b) => b.bpm);
  return inside.length < 3 ? null : Math.max(...inside) - Math.min(...inside);
}

/** Session time → wall time of the pacer's breath boundaries needs the pause-free clock; kept as offsets. */
function mergeBeats(have: Beat[], incoming: Beat[], now: number): Beat[] {
  const out = [...have];
  for (const b of incoming) if (!out.some((o) => Math.abs(o.at - b.at) < 150)) out.push(b);
  return out.filter((b) => b.at > now - 90_000).sort((a, b) => a.at - b.at);
}

/** One step, about four a second. Pure: returns the next state and whether a bird should sing now. */
export function stepBio(s: BioState, input: BioInput): { state: BioState; bird: boolean } {
  if (s.done) return { state: s, bird: false };
  const dt = Math.max(0, Math.min(2, (input.now - s.lastAt) / 1000));
  if (s.paused) return { state: { ...s, lastAt: input.now, status: "paused" }, bird: false };
  const c = s.config;
  const n: BioState = { ...s, lastAt: input.now, elapsed: s.elapsed + dt, beats: mergeBeats(s.beats, input.beats, input.now) };
  let bird = false;
  const total = sessionSeconds(c);
  if (n.elapsed >= total) { n.elapsed = total; n.done = true; }

  if (c.mode === "body") {
    if (input.moved == null) { n.status = "held"; n.heldS += dt; }
    else {
      n.countedS += dt;
      n.stillness = n.stillness + ((input.moved ? 0 : 1) - n.stillness) * 0.04;
      if (input.moved) { n.runS = 0; n.status = "moving"; }
      else {
        n.goodS += dt; n.runS += dt; n.status = "still";
        if (n.runS >= BODY_BIRD_S) { n.runS -= BODY_BIRD_S; n.birds += 1; bird = true; }
      }
      n.level += (clamp(1 - n.stillness) - n.level) * LEVEL_EASE;
    }
  } else {
    n.hr = input.hr;
    if (input.hr != null && Math.floor(n.elapsed / TRACE_EVERY_S) > Math.floor(s.elapsed / TRACE_EVERY_S)) n.trace = [...n.trace, { t: Math.round(n.elapsed), bpm: input.hr }];
    if (input.hr == null) { n.status = "held"; n.heldS += dt; }
    else if (c.metric) {
      // N3: a scored protocol. The pacer (Breath) still runs below; the calm score sets the sound and the birds.
      const m = input.metric ?? null;
      n.metric = m;
      if (m == null) { n.status = "settling"; }
      else {
        n.countedS += dt;
        n.level += (clamp(1 - m) - n.level) * LEVEL_EASE;
        if (m >= METRIC_GOAL) {
          n.goodS += dt; n.runS += dt; n.status = "calm";
          if (n.runS >= METRIC_BIRD_S) { n.runS -= METRIC_BIRD_S; n.birds += 1; bird = true; }
        } else { n.runS = 0; n.status = "settling"; }
      }
    }
    else if (c.mode === "heart") {
      if (n.goalHr == null && n.elapsed >= HEART_SETTLE_S && n.trace.length) {
        const first = median(n.trace.map((p) => p.bpm)) as number;
        n.startHr = Math.round(first);
        n.goalHr = Math.max(c.restingHr != null ? Math.round(c.restingHr) : 0, n.startHr - HEART_GOAL_DROP);
      }
      if (n.goalHr == null) { n.status = "settling"; }
      else {
        n.countedS += dt;
        const span = Math.max(6, (n.startHr ?? n.goalHr) + 10 - n.goalHr);
        n.level += (clamp((input.hr - n.goalHr) / span) - n.level) * LEVEL_EASE;
        if (input.hr <= n.goalHr) {
          n.goodS += dt; n.runS += dt; n.status = "calm";
          if (n.runS >= HEART_BIRD_S) { n.runS -= HEART_BIRD_S; n.birds += 1; bird = true; }
        } else { n.runS = 0; n.status = "settling"; }
      }
    }
    if ((c.mode === "breath" && !c.metric) || c.mode === "resonance") {
      // A breath closes on each pacer boundary; its swing is read from the beats inside it.
      const stageFrom = c.mode === "resonance" ? Math.floor(Math.min(n.elapsed, total - 1e-6) / RESONANCE_STAGE_S) * RESONANCE_STAGE_S : 0;
      const rate = rateAt(c, Math.min(n.elapsed, total - 1e-6));
      const before = pacer(rate, s.elapsed, stageFrom).breath, after = pacer(rate, n.elapsed, stageFrom).breath;
      if (after > before && s.elapsed >= stageFrom) {
        const period = 60 / rate;
        const swing = swingBetween(n.beats, input.now - period * 1000, input.now);
        n.lastSwing = swing ?? n.lastSwing;
        if (swing != null) {
          n.breaths += 1; n.countedS += period;
          if (c.mode === "resonance") {
            if (n.elapsed - stageFrom >= RESONANCE_SETTLE_S) n.stageSwings = n.stageSwings.map((row, i) => (RESONANCE_RATES[i] === rate ? [...row, swing] : row));
          } else if (swing >= c.swingGoal) {
            n.breathsInRhythm += 1; n.goodS += period; n.rhythmRun += 1;
            if (n.rhythmRun >= BREATHS_PER_BIRD) { n.rhythmRun = 0; n.birds += 1; bird = true; }
          } else n.rhythmRun = 0;
        }
      }
      if (input.hr != null) {
        n.status = n.lastSwing != null && n.lastSwing >= c.swingGoal ? "in rhythm" : "finding rhythm";
        n.level += (clamp(n.lastSwing == null ? 0.6 : 1 - n.lastSwing / (c.swingGoal * 2)) - n.level) * LEVEL_EASE;
      }
    }
  }
  if (!n.peak || n.level > n.peak.level + 0.02) n.peak = { level: n.level, t: Math.round(n.elapsed) };
  if (n.done) n.status = s.status;
  return { state: n, bird };
}

export const levelWord = (level: number) => (level > 0.66 ? "Heavy" : level > 0.33 ? "Steady" : level > 0.1 ? "Light" : "Soft");

export type ResonanceResult = { rate: number; at: string; swings: Array<{ rate: number; swing: number | null }> };

/** The resonance test's result, or null when no rate had enough clean breaths. */
export function resonanceResult(s: BioState, at: Date): ResonanceResult | null {
  const swings = RESONANCE_RATES.map((rate, i) => {
    const row = s.stageSwings[i];
    return { rate, swing: row.length >= 3 ? row.reduce((a, b) => a + b, 0) / row.length : null };
  });
  const best = swings.filter((x) => x.swing != null).sort((a, b) => (b.swing as number) - (a.swing as number))[0];
  return best ? { rate: best.rate, at: at.toISOString(), swings } : null;
}

export type BioRecord = {
  id: string; mode: Exclude<BioMode, "resonance">; scape: Scape; at: string; minutes: number; seconds: number;
  hrStart: number | null; hrEnd: number | null; goalHr: number | null; goodPct: number | null; birds: number;
  breaths: number; note: string; sessionId: string | null;
  /** N3: the Feedback protocol and the seconds held calm. Absent in older records (still read as before). */
  protocol?: string; calmSeconds?: number;
  /** N4: HRV RMSSD (ms) and coherence (0–1) for the session, from Muse forehead PPG: estimates. Absent before N4. */
  ppgEstimate?: { rmssdMs: number | null; coherence: number | null } | null;
};

/** The summary of a finished (or ended early) session, from what was really measured. */
export function bioRecord(s: BioState, id: string, sessionId: string | null): BioRecord {
  const firstMin = s.trace.filter((p) => p.t <= 60).map((p) => p.bpm);
  const lastMin = s.trace.filter((p) => p.t >= s.elapsed - 60).map((p) => p.bpm);
  const round = (v: number | null) => (v == null ? null : Math.round(v));
  return {
    id, mode: s.config.mode === "resonance" ? "breath" : s.config.mode, scape: s.config.scape, at: new Date(s.startedAt).toISOString(),
    minutes: s.config.minutes, seconds: Math.round(s.elapsed),
    hrStart: s.config.mode === "body" ? null : round(median(firstMin)), hrEnd: s.config.mode === "body" ? null : round(median(lastMin)),
    goalHr: s.goalHr, goodPct: s.countedS >= 10 ? Math.round((100 * s.goodS) / s.countedS) : null, birds: s.birds, breaths: s.breaths,
    note: "", sessionId,
    ...(s.config.protocol ? { protocol: s.config.protocol } : {}), calmSeconds: Math.round(s.goodS),
  };
}
