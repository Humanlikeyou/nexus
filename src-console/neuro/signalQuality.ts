/**
 * N3: live signal quality from the headband's own EEG (blink, jaw clench, eye movement), fed sample by sample
 * into `ArtifactDetector` (adopt/artifactDetect.ts). The live header's chip and panel read it, and Feedback holds
 * on jaw and blink (with the gyroscope for motion).
 *
 * THRESHOLDS NEED TUNING: every number in ARTIFACT_CONFIG was tuned on synthetic EEG only (muse-adopt tests).
 * They are kept here, in one place, so one pass over a real recording can set them.
 */
import { ArtifactDetector, DEFAULT_CONFIG, type ArtifactConfig, type ArtifactEvent } from "./adopt/artifactDetect";

/** Synthetic-tuned, NOT yet tuned on a real Muse 2 recording. Change here only. */
export const ARTIFACT_CONFIG: ArtifactConfig = {
  ...DEFAULT_CONFIG,
  blink: { ...DEFAULT_CONFIG.blink },
  jaw: { ...DEFAULT_CONFIG.jaw },
  gestures: { ...DEFAULT_CONFIG.gestures },
};
/** Counts in the panel cover this window. */
export const QUALITY_WINDOW_S = 60;
/** A channel queue longer than this (one channel stopped) drops its oldest samples, so the detector never lags. */
const MAX_LAG = 64;

export type SignalQuality = {
  /** Flags now: a blink or eye movement in the last 500 ms; jaw active (or within its hold). */
  blink: boolean; jaw: boolean; eyeMove: boolean;
  /** Events in the last QUALITY_WINDOW_S seconds of signal. */
  blinks: number; jawEvents: number; eyeMoves: number;
  /** Jaw clenches this session (since the stream started). */
  jawTotal: number;
  seconds: number;
};

export const QUIET_QUALITY: SignalQuality = { blink: false, jaw: false, eyeMove: false, blinks: 0, jawEvents: 0, eyeMoves: 0, jawTotal: 0, seconds: 0 };

const CH = ["TP9", "AF7", "AF8", "TP10"] as const;

/** Aligns the four channels' packets (they arrive separately) and feeds the detector one sample at a time. */
export function createArtifactMonitor(config: ArtifactConfig = ARTIFACT_CONFIG) {
  let detector = new ArtifactDetector(config);
  let queues: Record<string, number[]> = { TP9: [], AF7: [], AF8: [], TP10: [] };
  let events: Array<{ type: ArtifactEvent["type"]; at: number }> = [];
  let jawTotal = 0;
  const drain = () => {
    while (CH.every((c) => queues[c].length > 0)) {
      const s = { TP9: queues.TP9.shift()!, AF7: queues.AF7.shift()!, AF8: queues.AF8.shift()!, TP10: queues.TP10.shift()! };
      for (const e of detector.push(s)) {
        if (e.type === "gesture") continue;
        events.push({ type: e.type, at: detector.tSec });
        if (e.type === "jaw") jawTotal += 1;
      }
    }
    for (const c of CH) if (queues[c].length > MAX_LAG) queues[c].splice(0, queues[c].length - MAX_LAG);
    const cutoff = detector.tSec - QUALITY_WINDOW_S;
    if (events.length && events[0].at < cutoff) events = events.filter((e) => e.at >= cutoff);
  };
  return {
    push(channel: string, samples: number[]) {
      if (!(channel in queues)) return;
      queues[channel].push(...samples);
      drain();
    },
    read(): SignalQuality {
      const f = detector.flags;
      const count = (t: ArtifactEvent["type"]) => events.filter((e) => e.type === t).length;
      return { blink: f.blink, jaw: f.jaw, eyeMove: f.eyeMove, blinks: count("blink"), jawEvents: count("jaw"), eyeMoves: count("eyeMove"), jawTotal, seconds: detector.tSec };
    },
    reset() {
      detector = new ArtifactDetector(config);
      queues = { TP9: [], AF7: [], AF8: [], TP10: [] };
      events = []; jawTotal = 0;
    },
  };
}

export type QualityChip = { tone: "good" | "warn"; text: string; detail: string };

/** One chip for blink, jaw and motion. It only speaks up when feedback is paused. */
export function qualityChip(q: SignalQuality | null | undefined, moving: boolean | null): QualityChip {
  if (q?.jaw) return { tone: "warn", text: "Jaw clench detected · feedback paused", detail: "Reward is paused and the sound is ducked. It resumes shortly after the jaw relaxes." };
  if (moving) return { tone: "warn", text: "Moving · feedback paused", detail: "Reward is paused while the head moves. Settle back in." };
  if (q?.blink || q?.eyeMove) return { tone: "good", text: "Blink · removed", detail: "Blinks are removed, not rewarded." };
  return { tone: "good", text: "Signal clean", detail: "Feedback is running. Blinks are removed, not rewarded." };
}
