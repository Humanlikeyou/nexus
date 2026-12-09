import { pinkNoise, rng } from "./welch";

export const FS = 256;

export interface Plan {
  seconds: number;
  seed?: number;
  /** [timeSec, ampUv, durSec] same-polarity bilateral bump (blink) */
  blinks?: [number, number, number][];
  /** [timeSec, ampUv, durSec] opposite-polarity (horizontal eye movement); positive amp = AF7 up */
  saccades?: [number, number, number][];
  /** [timeSec, durSec, rmsUv] 20-45 Hz muscle burst on all four channels */
  jaw?: [number, number, number][];
  /** background rms scale (pink noise `scaleUv`) and alpha amplitude */
  noiseUv?: number;
  alphaUv?: number;
  dcUv?: number;
  driftUv?: number;
}

export type Sample = { AF7: number; AF8: number; TP9: number; TP10: number };

/** Four channels of plausible resting EEG with the requested artifacts mixed in. All seeded. */
export function synth(plan: Plan): Sample[] {
  const n = Math.round(plan.seconds * FS);
  const pow2 = 2 ** Math.ceil(Math.log2(n));
  const seed = plan.seed ?? 1;
  const bg = (k: number) => pinkNoise(pow2, FS, seed * 10 + k, plan.noiseUv ?? 6);
  const ch = { AF7: bg(1), AF8: bg(2), TP9: bg(3), TP10: bg(4) };
  const { u } = rng(seed + 77);
  const phase = u() * 6.28;
  const out: Sample[] = Array.from({ length: n }, (_, i) => {
    const t = i / FS;
    const alpha = (plan.alphaUv ?? 8) * Math.sin(2 * Math.PI * 10 * t + phase);
    const drift = (plan.driftUv ?? 0) * Math.sin(2 * Math.PI * 0.03 * t);
    const base = (plan.dcUv ?? 0) + drift;
    return { AF7: ch.AF7[i] + alpha + base, AF8: ch.AF8[i] + alpha * 0.9 + base, TP9: ch.TP9[i] + alpha * 0.5, TP10: ch.TP10[i] + alpha * 0.5 };
  });
  const bump = (t: number, t0: number, d: number) => (t >= t0 && t <= t0 + d ? Math.sin((Math.PI * (t - t0)) / d) ** 2 : 0);
  for (const [t0, amp, d] of plan.blinks ?? []) {
    for (let i = Math.floor(t0 * FS); i < Math.min(n, Math.ceil((t0 + d) * FS) + 1); i++) {
      const b = bump(i / FS, t0, d) * amp;
      out[i].AF7 += b * 0.95;
      out[i].AF8 += b * 1.05;
    }
  }
  for (const [t0, amp, d] of plan.saccades ?? []) {
    for (let i = Math.floor(t0 * FS); i < Math.min(n, Math.ceil((t0 + d) * FS) + 1); i++) {
      const b = bump(i / FS, t0, d) * amp;
      out[i].AF7 += b;
      out[i].AF8 -= b;
    }
  }
  const { u: ru } = rng(seed + 5);
  for (const [t0, d, rms] of plan.jaw ?? []) {
    // 24 random sinusoids 20-45 Hz per channel; Hann-ish envelope with fast attack
    const comps = (['AF7', 'AF8', 'TP9', 'TP10'] as const).map(() => Array.from({ length: 24 }, () => ({ f: 20 + ru() * 25, p: ru() * 6.28 })));
    const gain = rms * Math.SQRT2 / Math.sqrt(24);
    for (let i = Math.floor(t0 * FS); i < Math.min(n, Math.ceil((t0 + d) * FS)); i++) {
      const t = i / FS;
      const x = (t - t0) / d;
      const env = Math.min(1, x / 0.08, (1 - x) / 0.1);
      (['AF7', 'AF8', 'TP9', 'TP10'] as const).forEach((k, ci) => {
        let v = 0;
        for (const c of comps[ci]) v += Math.sin(2 * Math.PI * c.f * t + c.p);
        out[i][k] += gain * v * Math.max(0, env) * (k.startsWith('AF') ? 0.7 : 1);
      });
    }
  }
  return out;
}
