/**
 * N3: frequency-domain HRV, coherence and breathing-from-heart for Feedback (Follow: Heart / Breath).
 * A TypeScript port of muse-adopt `rust/src/biosense.rs` (pure functions, no I/O).
 *
 * Provenance: `bandPower` is derived from ruv-neural (https://github.com/ruvnet/ruv-neural, MIT,
 * Copyright (c) 2024 rUv), `ruv-neural-biosense/src/hrv.rs` at commit 1cd66b0, changed to a real PSD in
 * ms² (Hann window, one-sided). `tachogram`, `rsaBreathing`, `coherence`, `ppgIbis` and `rmssdEstimate`
 * are our own code (coherence follows the published HeartMath ratio). See third-party/neuro/NOTICES.md.
 *
 * Known limit: beats arrive about once a second, so HF above ~15 breaths/min is only relative.
 * Muse forehead PPG beats are an ESTIMATE (the strap is the HRV reference): label them so in the UI.
 */
export const LF_BAND_HZ: [number, number] = [0.04, 0.15];
export const HF_BAND_HZ: [number, number] = [0.15, 0.4];
const TACHO_HZ = 4;

/** Evenly resample beat-to-beat intervals (ms) to 4 Hz, linear detrend. null under 8 intervals or 30 s. */
export function tachogram(rrMs: number[]): number[] | null {
  if (rrMs.length < 8 || rrMs.some((r) => !Number.isFinite(r) || r <= 0)) return null;
  const t: number[] = [];
  let acc = 0;
  for (const r of rrMs) { acc += r / 1000; t.push(acc); }
  const span = t[t.length - 1] - t[0];
  if (span < 30) return null;
  const n = Math.floor(span * TACHO_HZ);
  const x: number[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const tk = t[0] + k / TACHO_HZ;
    while (j + 2 < t.length && t[j + 1] < tk) j++;
    const frac = Math.min(1, Math.max(0, (tk - t[j]) / (t[j + 1] - t[j])));
    x.push(rrMs[j] + (rrMs[j + 1] - rrMs[j]) * frac);
  }
  const m = x.length;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  x.forEach((v, i) => { sx += i; sy += v; sxy += i * v; sxx += i * i; });
  const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
  const icpt = (sy - slope * sx) / m;
  return x.map((v, i) => v - (icpt + slope * i));
}

/** One-sided PSD at `f` Hz (Hann-windowed DFT bin), unit²/Hz. */
function psdAt(x: number[], fs: number, f: number): number {
  const n = x.length, w = (2 * Math.PI * f) / fs;
  let re = 0, im = 0, winPow = 0;
  for (let i = 0; i < n; i++) {
    const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    winPow += h * h;
    re += x[i] * h * Math.cos(w * i);
    im -= x[i] * h * Math.sin(w * i);
  }
  return (2 * (re * re + im * im)) / (fs * winPow);
}

/** Power (unit²) in [lo, hi] Hz: the PSD integrated on a 0.0025 Hz grid. */
export function bandPower(x: number[], fs: number, lo: number, hi: number): number {
  const step = 0.0025, n = Math.max(1, Math.round((hi - lo) / step));
  let sum = 0;
  for (let k = 0; k < n; k++) sum += psdAt(x, fs, lo + (k + 0.5) * step) * step;
  return sum;
}

export type FreqHrv = { lfMs2: number; hfMs2: number; totalMs2: number; lfHf: number; hfShare: number };

/** LF/HF from clean NN intervals (ms). Needs ≥ 30 s. */
export function freqHrv(nnMs: number[]): FreqHrv | null {
  const x = tachogram(nnMs);
  if (!x) return null;
  const lf = bandPower(x, TACHO_HZ, ...LF_BAND_HZ), hf = bandPower(x, TACHO_HZ, ...HF_BAND_HZ);
  return { lfMs2: lf, hfMs2: hf, totalMs2: bandPower(x, TACHO_HZ, 0.0033, 0.4), lfHf: hf > 1e-9 ? lf / hf : Infinity, hfShare: lf + hf > 1e-9 ? hf / (lf + hf) : 0 };
}

/** Breathing rate from the heart (respiratory sinus arrhythmia peak, 6–30 breaths/min). */
export function rsaBreathing(nnMs: number[]): { rateBpm: number; peakRatio: number } | null {
  const x = tachogram(nnMs);
  if (!x) return null;
  const grid = Array.from({ length: 161 }, (_, k) => 0.1 + k * 0.0025);
  const p = grid.map((f) => psdAt(x, TACHO_HZ, f));
  let best = 0;
  p.forEach((v, i) => { if (v > p[best]) best = i; });
  const sorted = [...p].sort((a, b) => a - b);
  return { rateBpm: grid[best] * 60, peakRatio: p[best] / Math.max(1e-12, sorted[Math.floor(sorted.length / 2)]) };
}

/** HeartMath-style coherence: share of HRV power in one narrow peak in 0.04–0.26 Hz. score = ratio/(1+ratio). */
export function coherence(nnMs: number[]): { peakHz: number; ratio: number; score: number } | null {
  const x = tachogram(nnMs);
  if (!x) return null;
  let bestF = 0.04, bestP = 0;
  for (let k = 0; k <= 88; k++) {
    const f = 0.04 + k * 0.0025, p = psdAt(x, TACHO_HZ, f);
    if (p > bestP) { bestP = p; bestF = f; }
  }
  const peak = bandPower(x, TACHO_HZ, bestF - 0.015, bestF + 0.015);
  const total = bandPower(x, TACHO_HZ, 0.0033, 0.4);
  const ratio = peak / Math.max(1e-9, total - peak);
  return { peakHz: bestF, ratio, score: ratio / (1 + ratio) };
}

const movingAverage = (x: number[], w: number) => {
  const half = Math.floor(w / 2), pre = [0];
  x.forEach((v, i) => pre.push(pre[i] + v));
  return x.map((_, i) => { const a = Math.max(0, i - half), b = Math.min(x.length, i + half + 1); return (pre[b] - pre[a]) / (b - a); });
};

/** Beat-to-beat intervals from a PPG trace at `fs` Hz with sub-sample (parabolic) peak timing: [time_s, ibi_ms]. */
export function ppgIbis(ppg: number[], fs: number): Array<[number, number]> {
  if (ppg.length < fs * 4) return [];
  const base = movingAverage(ppg, Math.floor(fs * 1.5) | 1);
  const s = movingAverage(ppg.map((v, i) => v - base[i]), Math.max(1, Math.floor(fs * 0.1)) | 1);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const sd = Math.sqrt(s.reduce((a, v) => a + (v - mean) ** 2, 0) / s.length);
  if (!(sd > 0)) return [];
  const minGap = Math.floor(fs * 0.33), peaks: number[] = [];
  for (let i = 1; i < s.length - 1; i++) {
    if (s[i] > mean + 0.5 * sd && s[i] >= s[i - 1] && s[i] > s[i + 1]) {
      const last = peaks[peaks.length - 1];
      if (last != null && i - last < minGap) { if (s[i] > s[last]) peaks[peaks.length - 1] = i; } else peaks.push(i);
    }
  }
  const times = peaks.map((i) => { const a = s[i - 1], b = s[i], c = s[i + 1], d = a - 2 * b + c; const off = Math.abs(d) > 1e-12 ? (0.5 * (a - c)) / d : 0; return (i + Math.min(1, Math.max(-1, off))) / fs; });
  return times.slice(1).map((t, k) => [t, (t - times[k]) * 1000]);
}

/** Clean NN: 300–2000 ms, and within 20 % of the previous kept beat (Malik). */
export function cleanNn(ibiMs: number[]): number[] {
  const out: number[] = [];
  for (const v of ibiMs) {
    if (v < 300 || v > 2000) continue;
    const prev = out[out.length - 1];
    if (prev != null && Math.abs(v - prev) > 0.2 * prev) continue;
    out.push(v);
  }
  return out;
}

/** RMSSD (ms) of clean NN intervals; null under 10. From Muse PPG this is an ESTIMATE. */
export function rmssdEstimate(nnMs: number[]): number | null {
  if (nnMs.length < 10) return null;
  let s = 0;
  for (let i = 1; i < nnMs.length; i++) s += (nnMs[i] - nnMs[i - 1]) ** 2;
  return Math.sqrt(s / (nnMs.length - 1));
}
