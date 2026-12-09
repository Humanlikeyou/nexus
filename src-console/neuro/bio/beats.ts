/**
 * Decision 0082 (Round 5 biofeedback): beat-to-beat heart rate from the Muse forehead PPG (infrared, about 64 Hz).
 *
 * Checked on Taisun's own recordings (2026-11-13 and 2026-11-19, 36 min each): after a 0.7–3.5 Hz band-pass,
 * 35 of 36 minutes had more than 85 % of beat intervals within 20 % of the minute's median, and the heart
 * rate rose and fell with each slow breath by 10–21 bpm. It is a forehead estimate, not a medical reading,
 * and never a source of HRV (that stays with the strap, decision 0061).
 */

export const PPG_HZ = 64;
const LOW_HZ = 0.7;
const HIGH_HZ = 3.5;
/** A beat is at least 0.33 s after the one before (180 bpm). */
const MIN_GAP_S = 0.33;
/** An interval counts when it is within this share of the window's median interval. */
const CLEAN_SHARE = 0.25;
/**
 * The share of kept intervals a window needs before it gives a heart rate. 0.75 (was 0.7), measured 2026-12-09:
 * on 3000 windows of white noise 27 passed at 0.7 and 4 at 0.75 (none reached 0.8); on the 467 30-second windows
 * of forehead PPG in Taisun's saved replays (read-only) 0.75 kept 432 of the 434 that 0.7 kept (the 2 lost were in
 * the two poor-signal recordings), while 0.8 would lose 21 good windows in one recording.
 */
export const CLEAN_MIN = 0.75;

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** RBJ cookbook 2nd-order Butterworth sections (Q = 1/√2). */
function biquad(kind: "low" | "high", hz: number, rate: number): Biquad {
  const w = (2 * Math.PI * hz) / rate, cos = Math.cos(w), alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b = kind === "low" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function run(f: Biquad, x: number[]): number[] {
  const y = new Array<number>(x.length);
  let x1 = x[0] ?? 0, x2 = x1, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = f.b0 * x[i] + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Zero-phase band-pass (forward, then backward) so the beat peaks are not shifted in time. */
export function bandPass(samples: number[], rate = PPG_HZ): number[] {
  if (samples.length < 8) return samples.map(() => 0);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  let y = samples.map((v) => v - mean);
  for (const f of [biquad("high", LOW_HZ, rate), biquad("low", HIGH_HZ, rate)]) {
    y = run(f, y);
    y = run(f, y.reverse()).reverse();
  }
  return y;
}

const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

export type Beats = {
  /** Beat times in seconds, measured back from the newest sample (0 = now, so they are ≤ 0). */
  times: number[];
  /** Heart rate at each kept interval, bpm, with the time of the beat that closed it. */
  rates: Array<{ t: number; bpm: number }>;
  /** Share of intervals that were kept (0–1). Under CLEAN_MIN the signal isn't usable. */
  clean: number;
};

/** Beats in a window of raw PPG counts (oldest first). Returns null when there isn't enough signal. */
export function findBeats(samples: number[], rate = PPG_HZ): Beats | null {
  if (samples.length < rate * 6 || samples.some((v) => !Number.isFinite(v))) return null;
  const y = bandPass(samples, rate);
  const sd = Math.sqrt(y.reduce((a, v) => a + v * v, 0) / y.length);
  if (!(sd > 0)) return null;
  const gap = Math.round(rate * MIN_GAP_S);
  const peaks: number[] = [];
  for (let i = 1; i < y.length - 1; i++) {
    if (!(y[i] > y[i - 1] && y[i] >= y[i + 1] && y[i] > 0.3 * sd)) continue;
    const last = peaks[peaks.length - 1];
    if (last != null && i - last < gap) { if (y[i] > y[last]) peaks[peaks.length - 1] = i; continue; }
    peaks.push(i);
  }
  if (peaks.length < 4) return null;
  const end = (y.length - 1) / rate;
  const times = peaks.map((p) => p / rate - end);
  const ibis = times.slice(1).map((t, i) => t - times[i]);
  const mid = median(ibis);
  const rates: Beats["rates"] = [];
  ibis.forEach((ibi, i) => { if (Math.abs(ibi - mid) <= CLEAN_SHARE * mid) rates.push({ t: times[i + 1], bpm: 60 / ibi }); });
  return { times, rates, clean: rates.length / ibis.length };
}

/** Heart rate now: the median of the last few clean beats, or null when the signal isn't usable. */
export function heartNow(beats: Beats | null, lastBeats = 6): number | null {
  if (!beats || beats.clean < CLEAN_MIN || beats.rates.length < 3) return null;
  return median(beats.rates.slice(-lastBeats).map((r) => r.bpm));
}
