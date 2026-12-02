/** design-1202 round 2: NOOP › Insights › Rhythm, beat by beat. Pure model for the R-R tachogram. */
export type Beat = { ts: number; rrMs: number };

export type Tachogram = {
  /** SVG polyline points on a 0..100 × 0..height box, oldest beat on the left. */
  points: string;
  lo: number;
  hi: number;
  /** Beats per minute from the mean interval. */
  bpm: number;
  n: number;
  minutes: number;
};

/** Needs at least two beats; the y range pads the observed range by 20 ms so a calm series isn't a flat line. */
export function tachogram(beats: Beat[], height = 55): Tachogram | null {
  if (beats.length < 2) return null;
  const t0 = beats[0].ts, t1 = beats[beats.length - 1].ts;
  const span = Math.max(1, t1 - t0);
  const rr = beats.map((b) => b.rrMs);
  const lo = Math.min(...rr), hi = Math.max(...rr);
  const yLo = lo - 20, yHi = hi + 20;
  const points = beats
    .map((b) => `${(((b.ts - t0) / span) * 100).toFixed(2)},${(height - ((b.rrMs - yLo) / (yHi - yLo)) * height).toFixed(2)}`)
    .join(" ");
  const mean = rr.reduce((a, v) => a + v, 0) / rr.length;
  return { points, lo, hi, bpm: Math.round(60000 / mean), n: beats.length, minutes: Math.max(1, Math.round(span / 60)) };
}
