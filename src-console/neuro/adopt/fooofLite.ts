/**
 * fooofLite - an individual alpha peak (IAF) from a power spectrum, by separating the 1/f
 * background from the oscillatory peaks first.
 *
 * LANDS IN: src-console/neuro/calibration.ts (replace the plain argmax of 7-13 Hz that produces
 * `alphaPeak`) and the Rust twin later if calibration moves server-side. Phase: N3 (calibration step
 * of the live flow shows "Your alpha peak: 10.3 Hz"); also feeds Mindscape tuning in N6.
 *
 * Ported from fooof / specparam (https://github.com/fooof-tools/fooof, Apache-2.0; Donoghue et al.
 * 2020, Nature Neuroscience, doi:10.1038/s41593-020-00744-x), `specparam/algorithms/spectral_fit.py`
 * and `estimates.py` at commit d2cdf02. Only the "fixed" aperiodic mode and Gaussian peaks, which is
 * all an alpha peak needs. Changes from the original: the aperiodic fit is closed-form least squares
 * (in the fixed mode `log10 P = b - chi * log10 f` IS linear, so scipy's curve_fit finds the same
 * optimum), the joint Gaussian fit is a small bounded Levenberg-Marquardt instead of scipy's `trf`,
 * and the result is the alpha peak plus quality flags rather than the whole model object. Steps that
 * are kept as they are in the original: robust aperiodic fit on the points below an initial fit,
 * iterative peak guesses at `peakThreshold` standard deviations of the flattened spectrum, FWHM
 * from the short side of the peak, edge and overlap drops, and a final aperiodic refit on the
 * peak-removed spectrum. See src-tauri/resources/third-party/neuro/NOTICES.md.
 */

export interface FooofLiteOptions {
  /** Frequencies to fit, Hz. Default 2-40 (below 2 is drift, above 40 is EMG/line noise on a Muse). */
  freqRange: [number, number];
  /** Allowed peak width (full width, Hz). Default 1-8. */
  peakWidthLimits: [number, number];
  maxNPeaks: number;
  /** Absolute minimum peak height, log10 power. */
  minPeakHeight: number;
  /** Relative threshold, in standard deviations of the flattened spectrum. */
  peakThreshold: number;
  /** Where to look for the individual alpha peak, Hz. */
  alphaBand: [number, number];
  /** Smallest alpha peak (log10 height) reported at all; real fooof also finds ~0.05 noise "peaks". */
  minAlphaHeight: number;
  /** Smallest peak-height / model-error ratio reported at all (tentative); 5 is needed for "clear". */
  minAlphaSnr: number;
  /** fooof's private settings, same names and defaults. */
  apPercentileThresh: number;
  cfBound: number;
  bwStdEdge: number;
  gaussOverlapThresh: number;
}

export const DEFAULT_OPTIONS: FooofLiteOptions = {
  freqRange: [2, 40],
  peakWidthLimits: [1, 8],
  maxNPeaks: 6,
  minPeakHeight: 0,
  peakThreshold: 2,
  alphaBand: [7, 13],
  minAlphaHeight: 0.1,
  minAlphaSnr: 3,
  apPercentileThresh: 0.025,
  cfBound: 1.5,
  bwStdEdge: 1,
  gaussOverlapThresh: 0.75,
};

export interface Peak {
  /** Centre frequency, Hz. */
  cf: number;
  /** Height above the aperiodic fit, log10 power. */
  pw: number;
  /** Full width (2 x Gaussian std), Hz. fooof reports this as "bandwidth". */
  bw: number;
}

export type AlphaQuality = "clear" | "weak" | "none" | "failed";

export interface AlphaPeakResult {
  /**
   * Individual alpha frequency, Hz. Set ONLY when the peak is "clear" (quality), else null, so
   * calibration never personalises on a noise bump. Use `candidateHz` to show a tentative value.
   */
  iafHz: number | null;
  /** The alpha-band maximum of the fitted periodic curve even when it is only "weak". */
  candidateHz: number | null;
  /** Peak height over the model's mean absolute error: how far above the noise floor it stands. */
  snr: number | null;
  /** The alpha peak itself (same as above plus height and width). */
  alpha: Peak | null;
  /** clear: height >= 0.15 log10 (a 41% bump) and snr >= 5; weak: >= 0.1 high and snr >= 3 (tentative); none: no usable peak. */
  quality: AlphaQuality;
  aperiodic: { offset: number; exponent: number } | null;
  /** All peaks found in the fit range, ascending frequency. */
  peaks: Peak[];
  /** R^2 of the full model against the log10 spectrum. */
  rSquared: number | null;
  /** Mean absolute error of the model, log10 units. */
  error: number | null;
  /** Why it failed or found nothing, for the UI/log. */
  note?: string;
}

const FWHM_PER_STD = 2 * Math.sqrt(2 * Math.LN2);

// ---------------------------------------------------------------- small numeric helpers

/** numpy.percentile with linear interpolation; `q` in 0..100. */
export function percentile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const pos = (q / 100) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function std(values: number[]): number {
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / values.length);
}

/** Least-squares line y = b - chi * x with x = log10 f. Null for fewer than 3 points. */
export function fitAperiodicLine(logF: number[], y: number[]): { offset: number; exponent: number } | null {
  const n = logF.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) {
    sx += logF[i];
    sy += y[i];
    sxy += logF[i] * y[i];
    sxx += logF[i] * logF[i];
  }
  const d = n * sxx - sx * sx;
  if (Math.abs(d) < 1e-12) return null;
  const slope = (n * sxy - sx * sy) / d;
  return { offset: (sy - slope * sx) / n, exponent: -slope };
}

const gauss = (f: number, p: Peak): number => {
  const sd = p.bw; // internally `bw` holds the std
  return p.pw * Math.exp(-((f - p.cf) ** 2) / (2 * sd * sd));
};

/** Solve A x = b by Gaussian elimination with partial pivoting; null if singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let j = r + 1; j < n; j++) s -= M[r][j] * x[j];
    x[r] = s / M[r][r];
  }
  return x;
}

/** Bounded Levenberg-Marquardt over [cf, pw, std] triples; boxes enforced by clamping each step. */
function fitGaussians(freqs: number[], target: number[], guess: Peak[], lo: number[], hi: number[]): Peak[] {
  let p = guess.flatMap((g) => [g.cf, g.pw, g.bw]);
  const k = p.length;
  const model = (q: number[]) =>
    freqs.map((f) => {
      let s = 0;
      for (let g = 0; g < k; g += 3) s += gauss(f, { cf: q[g], pw: q[g + 1], bw: q[g + 2] });
      return s;
    });
  const cost = (q: number[]) => {
    const m = model(q);
    let c = 0;
    for (let i = 0; i < m.length; i++) c += (target[i] - m[i]) ** 2;
    return c;
  };
  let lambda = 1e-2;
  let best = cost(p);
  for (let iter = 0; iter < 200; iter++) {
    const m = model(p);
    const JtJ = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const Jtr = new Array<number>(k).fill(0);
    for (let i = 0; i < freqs.length; i++) {
      const r = target[i] - m[i];
      const row = new Array<number>(k).fill(0);
      for (let g = 0; g < k; g += 3) {
        const [cf, pw, sd] = [p[g], p[g + 1], p[g + 2]];
        const e = Math.exp(-((freqs[i] - cf) ** 2) / (2 * sd * sd));
        row[g] = (pw * e * (freqs[i] - cf)) / (sd * sd);
        row[g + 1] = e;
        row[g + 2] = (pw * e * (freqs[i] - cf) ** 2) / sd ** 3;
      }
      for (let a = 0; a < k; a++) {
        Jtr[a] += row[a] * r;
        for (let b = 0; b < k; b++) JtJ[a][b] += row[a] * row[b];
      }
    }
    let improved = false;
    for (let tries = 0; tries < 8 && !improved; tries++) {
      const A = JtJ.map((r, i) => r.map((v, j) => (i === j ? v * (1 + lambda) + 1e-12 : v)));
      const dx = solve(A, Jtr);
      if (!dx) {
        lambda *= 10;
        continue;
      }
      const q = p.map((v, i) => Math.min(hi[i], Math.max(lo[i], v + dx[i])));
      const c = cost(q);
      if (c < best) {
        const gain = best - c;
        p = q;
        best = c;
        lambda = Math.max(lambda / 3, 1e-7);
        improved = true;
        if (gain < 1e-12) return toPeaks(p);
      } else {
        lambda *= 4;
      }
    }
    if (!improved) break;
  }
  return toPeaks(p);
}

function toPeaks(p: number[]): Peak[] {
  const out: Peak[] = [];
  for (let g = 0; g < p.length; g += 3) out.push({ cf: p[g], pw: p[g + 1], bw: p[g + 2] });
  return out;
}

/** fooof `estimate_fwhm`: half-height crossing on the shorter side, in Hz; NaN if neither side drops. */
function estimateFwhm(flat: number[], peakIdx: number, freqRes: number): number {
  const half = 0.5 * flat[peakIdx];
  let le: number | null = null;
  for (let v = peakIdx - 1; v > 0; v--) if (flat[v] <= half) { le = v; break; }
  let ri: number | null = null;
  for (let v = peakIdx + 1; v < flat.length; v++) if (flat[v] <= half) { ri = v; break; }
  const sides = [le, ri].filter((x): x is number => x !== null).map((i) => Math.abs(i - peakIdx));
  if (sides.length === 0) return NaN;
  return Math.min(...sides) * 2 * freqRes;
}

// ---------------------------------------------------------------- the fit

/**
 * @param freqs ascending, Hz, evenly spaced (a Welch/FFT PSD)
 * @param power LINEAR power (uV^2/Hz); zeros and negatives are rejected, not clamped
 */
export function fitAlphaPeak(freqs: number[], power: number[], options: Partial<FooofLiteOptions> = {}): AlphaPeakResult {
  const o: FooofLiteOptions = { ...DEFAULT_OPTIONS, ...options };
  const fail = (note: string): AlphaPeakResult => ({
    iafHz: null, candidateHz: null, snr: null, alpha: null, quality: "failed", aperiodic: null, peaks: [], rSquared: null, error: null, note,
  });
  if (freqs.length !== power.length) return fail("freqs and power differ in length");

  const f: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] >= o.freqRange[0] && freqs[i] <= o.freqRange[1]) {
      if (!(power[i] > 0) || !Number.isFinite(power[i])) return fail("power has zero, negative or non-finite values in the fit range");
      f.push(freqs[i]);
      y.push(Math.log10(power[i]));
    }
  }
  if (f.length < 12) return fail("fewer than 12 frequency bins in the fit range");
  const freqRes = (f[f.length - 1] - f[0]) / (f.length - 1);
  const logF = f.map(Math.log10);
  const line = (ap: { offset: number; exponent: number }) => logF.map((x) => ap.offset - ap.exponent * x);

  // 1. robust aperiodic fit: initial fit, flatten, keep the points that sit at/below it, refit
  const first = fitAperiodicLine(logF, y);
  if (!first) return fail("aperiodic fit is degenerate");
  const initial = line(first);
  const flat0 = y.map((v, i) => Math.max(0, v - initial[i]));
  const thresh = percentile(flat0, o.apPercentileThresh);
  const keep = flat0.map((v) => v <= thresh);
  const robust = fitAperiodicLine(logF.filter((_, i) => keep[i]), y.filter((_, i) => keep[i])) ?? first;

  // 2. flatten and find peak guesses, strongest first
  const apFit = line(robust);
  const flat = y.map((v, i) => v - apFit[i]);
  let iter = [...flat];
  let guess: Peak[] = []; // `bw` holds the std while fitting
  while (guess.length < o.maxNPeaks) {
    let mi = 0;
    for (let i = 1; i < iter.length; i++) if (iter[i] > iter[mi]) mi = i;
    const height = iter[mi];
    if (height <= o.peakThreshold * std(iter)) break;
    if (!(height > o.minPeakHeight)) break;
    const fwhm = estimateFwhm(iter, mi, freqRes);
    let sd = Number.isNaN(fwhm) ? (o.peakWidthLimits[0] + o.peakWidthLimits[1]) / 2 : fwhm / FWHM_PER_STD;
    if (sd < o.peakWidthLimits[0] / 2) sd = o.peakWidthLimits[0] / 2;
    // original quirk kept: a too-wide guess is reset to the LOWER limit
    if (sd > o.peakWidthLimits[1] / 2) sd = o.peakWidthLimits[0] / 2;
    const g: Peak = { cf: f[mi], pw: height, bw: sd };
    guess.push(g);
    iter = iter.map((v, i) => v - gauss(f[i], g));
  }
  // drop peaks too near the edge, then the lower of any overlapping pair
  guess = guess.filter(
    (g) => Math.abs(g.cf - f[0]) > g.bw * o.bwStdEdge && Math.abs(g.cf - f[f.length - 1]) > g.bw * o.bwStdEdge,
  );
  guess.sort((a, b) => a.cf - b.cf);
  const drop = new Set<number>();
  for (let i = 0; i < guess.length - 1; i++) {
    const upper = guess[i].cf + guess[i].bw * o.gaussOverlapThresh;
    const lower = guess[i + 1].cf - guess[i + 1].bw * o.gaussOverlapThresh;
    if (upper > lower) drop.add(guess[i].pw <= guess[i + 1].pw ? i : i + 1);
  }
  guess = guess.filter((_, i) => !drop.has(i));

  // 3. fit the peaks together
  let fitted: Peak[] = [];
  if (guess.length > 0) {
    const lo: number[] = [];
    const hi: number[] = [];
    for (const g of guess) {
      lo.push(Math.max(g.cf - 2 * o.cfBound * g.bw, f[0]), 0, o.peakWidthLimits[0] / 2);
      hi.push(Math.min(g.cf + 2 * o.cfBound * g.bw, f[f.length - 1]), Infinity, o.peakWidthLimits[1] / 2);
    }
    fitted = fitGaussians(f, flat, guess, lo, hi);
  }
  const peaksStd = [...fitted].sort((a, b) => a.cf - b.cf);
  const peaks: Peak[] = peaksStd.map((p) => ({ cf: p.cf, pw: p.pw, bw: p.bw * 2 }));

  // 4. final aperiodic refit on the peak-removed spectrum, then the full model's fit quality
  const peakFit = f.map((x) => peaksStd.reduce((s, p) => s + gauss(x, p), 0));
  const refit = fitAperiodicLine(logF, y.map((v, i) => v - peakFit[i])) ?? robust;
  const modelAp = line(refit);
  const model = modelAp.map((v, i) => v + peakFit[i]);
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  const ssTot = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const ssRes = y.reduce((s, v, i) => s + (v - model[i]) ** 2, 0);
  const rSquared = ssTot > 0 ? 1 - ssRes / ssTot : null;
  const error = y.reduce((s, v, i) => s + Math.abs(v - model[i]), 0) / y.length;

  // 5. the alpha peak. NOT simply "the tallest Gaussian": a broad alpha bump is routinely split into
  // two or three overlapping Gaussians (fooof does it too, and which split you get is an accident of
  // the optimiser), so the reported frequency is the maximum of the fitted periodic CURVE in the alpha
  // band. Same answer for a clean peak, steadier for a smeared one. This is our deviation from fooof.
  const inAlpha = peaksStd.filter((p) => p.cf >= o.alphaBand[0] - 2 && p.cf <= o.alphaBand[1] + 2);
  const curveAt = (x: number) => inAlpha.reduce((s, p) => s + gauss(x, p), 0);
  let alpha: Peak | null = null;
  let tallest: Peak | null = null;
  if (inAlpha.length > 0) {
    let bx = o.alphaBand[0];
    let bh = -Infinity;
    for (let x = o.alphaBand[0]; x <= o.alphaBand[1] + 1e-9; x += 0.01) {
      const h = curveAt(x);
      if (h > bh) { bh = h; bx = x; }
    }
    // full width at half height of the composite, walking out from the maximum
    let l = bx;
    while (l > f[0] && curveAt(l) > bh / 2) l -= 0.01;
    let r = bx;
    while (r < f[f.length - 1] && curveAt(r) > bh / 2) r += 0.01;
    tallest = { cf: bx, pw: bh, bw: r - l };
    // a maximum on the band edge is the slope of a peak outside the band, not an alpha peak
    const onEdge = bx <= o.alphaBand[0] + 0.02 || bx >= o.alphaBand[1] - 0.02;
    if (!onEdge && bh >= o.minAlphaHeight && bh / Math.max(error, 1e-9) >= o.minAlphaSnr) alpha = tallest;
  }
  let quality: AlphaQuality = "none";
  const snr = alpha ? alpha.pw / Math.max(error, 1e-9) : null;
  if (alpha) quality = alpha.pw >= 0.15 && (snr ?? 0) >= 5 ? "clear" : "weak";
  return {
    iafHz: alpha && quality === "clear" ? alpha.cf : null,
    candidateHz: alpha ? alpha.cf : null,
    snr,
    alpha,
    quality,
    aperiodic: refit,
    peaks,
    rSquared,
    error,
    note: alpha ? undefined : tallest ? "only a tiny bump in the alpha band, treated as noise" : "no peak above the 1/f background in the alpha band (common with eyes open)",
  };
}

/**
 * Combine several epochs' IAF into one calibration value: the median of the epochs that had a
 * peak, null if fewer than `minEpochs` did. A session-level IAF is steadier than any one epoch.
 */
export function combineIaf(results: AlphaPeakResult[], minEpochs = 3): { iafHz: number | null; epochs: number; spreadHz: number | null } {
  const v = results.filter((r) => r.iafHz !== null).map((r) => r.iafHz as number);
  if (v.length < minEpochs) return { iafHz: null, epochs: v.length, spreadHz: null };
  const med = percentile(v, 50);
  const mad = percentile(v.map((x) => Math.abs(x - med)), 50);
  return { iafHz: med, epochs: v.length, spreadHz: mad };
}
