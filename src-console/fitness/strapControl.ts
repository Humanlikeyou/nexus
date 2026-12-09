// Strap haptics and controls once Amara owns the strap (Taisun 2026-12-09: "make sure all strap capabilities in
// NOOP are available in Amara"). Every buzz goes through `whoop_strap`, which writes NOOP's own hardware-confirmed
// bodies: RUN_HAPTICS_PATTERN preset 2 with N loops (+ RUN_ALARM for the one-shot buzz). The pure parts below are
// ports of NOOP's engines, kept in step with them: HapticClock (WhoopProtocol), BreathPacer and HRDownPacer
// (StrandAnalytics).
import { commands as bound } from "../bindings.gen";
import type { StrapAction, StrapReply_Serialize } from "../bindings.gen";

export const strapAct = (a: StrapAction): Promise<StrapReply_Serialize> => bound.whoopStrap(a);
export const buzzStrap = () => strapAct({ kind: "buzz" });
/** Fire-and-forget pulse for cues (a missed cue must never break a session). */
export function strapPulse(loops: number): void {
  if (loops <= 0) return;
  void Promise.resolve().then(() => strapAct({ kind: "haptic", loops: Math.max(1, Math.min(5, Math.round(loops))) })).catch(() => undefined);
}

// ── BreathPacer (NOOP): inhale onset = 1 light loop, exhale onset = 2 (heavier), a hold is silent ──
export const BREATH_LOOPS: Record<"in" | "out" | "hold", number> = { in: 1, out: 2, hold: 0 };

// ── HapticClock (NOOP #460, #981): tens = long pulse, units = short; hour block, then minute block ──
export type ClockPulse = { durationMs: number; gapMs: number; long: boolean };
const LONG_MS = 550, SHORT_MS = 200, INTRA_GAP_MS = 450, GROUP_GAP_MS = 900, BLOCK_GAP_MS = 1500;
export function hapticClockPulses(hour: number, minute: number, is24h = false): ClockPulse[] {
  const h24 = Math.min(Math.max(Math.trunc(hour), 0), 23);
  const m = Math.min(Math.max(Math.trunc(minute), 0), 59);
  const h = is24h ? h24 : (h24 % 12 === 0 ? 12 : h24 % 12);
  const out: ClockPulse[] = [];
  const group = (count: number, ms: number) => { for (let i = 0; i < count; i++) out.push({ durationMs: ms, gapMs: INTRA_GAP_MS, long: ms === LONG_MS }); };
  const close = (gap: number) => { if (out.length) out[out.length - 1] = { ...out[out.length - 1], gapMs: gap }; };
  group(Math.floor(h / 10), LONG_MS); close(GROUP_GAP_MS);
  group(h % 10, SHORT_MS); close(BLOCK_GAP_MS);
  group(Math.floor(m / 10), LONG_MS); close(GROUP_GAP_MS);
  group(m % 10, SHORT_MS);
  if (out.length) out[out.length - 1] = { ...out[out.length - 1], gapMs: 0 };
  return out;
}
/** Buzz the time now (JST) on the wrist: a long pulse is two stacked loops, a short one is one (NOOP). */
export function buzzTimeNow(now: Date = new Date(), is24h = false, pulse: (loops: number) => void = strapPulse): { pulses: number; cancel: () => void } {
  const [hh, mm] = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).split(":").map(Number);
  const pulses = hapticClockPulses(hh, mm, is24h);
  const timers: number[] = [];
  let at = 0;
  for (const p of pulses) { timers.push(window.setTimeout(() => pulse(p.long ? 2 : 1), at)); at += p.durationMs + p.gapMs; }
  return { pulses: pulses.length, cancel: () => timers.forEach((t) => window.clearTimeout(t)) };
}

// ── HRDownPacer (NOOP L2 "Calm me"): one light pulse per beat a few bpm BELOW the heart, trailing it down ──
export type CalmConfig = { startDeltaBpm: number; maxDeltaBpm: number; deltaRampSeconds: number; hrFloorBpm: number; recomputeSeconds: number; calmTargetBpm: number; maxDurationSeconds: number };
export const CALM: CalmConfig = { startDeltaBpm: 3, maxDeltaBpm: 8, deltaRampSeconds: 120, hrFloorBpm: 50, recomputeSeconds: 15, calmTargetBpm: 60, maxDurationSeconds: 180 };
export type CalmStep = { intervalMs: number | null; stop: boolean; targetBpm: number | null; stopReason: "settled" | "timeout" | "invalidHR" | null };
export const rampedDelta = (elapsed: number, c: CalmConfig = CALM) => (c.deltaRampSeconds <= 0 ? c.maxDeltaBpm : c.startDeltaBpm + (c.maxDeltaBpm - c.startDeltaBpm) * (Math.min(Math.max(elapsed, 0), c.deltaRampSeconds) / c.deltaRampSeconds));
export function calmStep(currentHR: number | null, elapsed: number, c: CalmConfig = CALM): CalmStep {
  if (currentHR == null || !Number.isFinite(currentHR) || currentHR <= 0) return { intervalMs: null, stop: true, targetBpm: null, stopReason: "invalidHR" };
  if (elapsed >= c.maxDurationSeconds) return { intervalMs: null, stop: true, targetBpm: null, stopReason: "timeout" };
  if (currentHR <= c.calmTargetBpm) return { intervalMs: null, stop: true, targetBpm: null, stopReason: "settled" };
  let target = currentHR - rampedDelta(elapsed, c);
  if (target < c.hrFloorBpm) target = c.hrFloorBpm;
  if (target > currentHR) target = currentHR;
  if (target > currentHR - 1) target = Math.max(c.hrFloorBpm, currentHR - 1);
  return { intervalMs: Math.round(60_000 / target), stop: false, targetBpm: target, stopReason: null };
}

/** Resonance breathing (NOOP L1): equal inhale and exhale at `bpm` breaths a minute, 4.5–7 (NOOP's sweep range). */
export const RESONANCE_PACES = [4.5, 5, 5.5, 6, 6.5, 7] as const;
export const resonanceStages = (bpm: number) => { const half = Math.round((60 / bpm / 2) * 10) / 10; return [{ kind: "in" as const, sec: half }, { kind: "out" as const, sec: half }]; };
