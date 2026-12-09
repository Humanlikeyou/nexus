/**
 * N3: live signal quality from the headband's own EEG (blink, jaw clench, eye movement), fed sample by sample
 * into `ArtifactDetector` (adopt/artifactDetect.ts). The live header's chip and panel read it, and Feedback holds
 * on jaw and blink (with the gyroscope for motion).
 *
 * Tuned 2026-12-09 on Taisun's Muse 2 (prompt 31): the cued recording `muse-capture-2026-12-09-183753.jsonl` in
 * <app data>/muse/ (muse_probe `artifacts` mode, every cue time stored in the file; the raw data stays on the Mac).
 * Kept here, in one place, so the next recording can re-tune them.
 */
import { ArtifactDetector, DEFAULT_CONFIG, type ArtifactConfig, type ArtifactEvent } from "./adopt/artifactDetect";

/**
 * Fitted on one real Muse 2 recording (`muse-capture-2026-12-09-183753.jsonl`: 30 s still, 10 cued blinks, 5 cued
 * jaw clenches, 10 cued eye movements, 30 s eyes closed), replayed through this detector and scored against the cue
 * times. With these values: blinks 10/10, jaw clenches 4/5 (the first clench left no muscle burst at any setting),
 * eye movements 8/10; blinks + clenches 14/15 = 93 %, all 25 events 22/25 = 88 %; false events at rest 0 per
 * minute (60 s of still and eyes-closed rest). The synthetic defaults caught 0/10 blinks and 0/5 clenches on him:
 *  - blink.minAmpUv 60 -> 20: his blinks peak at roughly 25–95 uV after the 0.5–8 Hz filter (rest stays under ~40).
 *  - blink.sigmas 5 -> 4.
 *  - blink.maxAsymmetry 0.35 -> 0.7: on this headset 60–80 % of a blink's peak is the AF7–AF8 difference, so the
 *    old limit called every blink an eye movement. Eye movements are still told apart (much smaller common mode).
 *  - jaw.onRatio 3 -> 1.5, offRatio 1.8 -> 1.1: his clenches lift the 20–45 Hz envelope about 1.5–2x, not 3x.
 * One recording only: re-check after a real session with talking or swallowing (more false holds is the risk).
 */
export const ARTIFACT_CONFIG: ArtifactConfig = {
  ...DEFAULT_CONFIG,
  blink: { ...DEFAULT_CONFIG.blink, minAmpUv: 20, sigmas: 4, maxAsymmetry: 0.7 },
  jaw: { ...DEFAULT_CONFIG.jaw, onRatio: 1.5, offRatio: 1.1 },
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
