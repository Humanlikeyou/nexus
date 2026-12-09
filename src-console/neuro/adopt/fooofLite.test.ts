import { describe, expect, it } from "vitest";
import { FOOOF_REF } from "./testkit/fooofRef";
import { combineIaf, fitAlphaPeak, fitAperiodicLine, percentile } from "./fooofLite";
import { pinkNoise, rng, welch } from "./testkit/welch";

const ref = FOOOF_REF as unknown as {
  freqs: number[];
  cases: Record<string, { power: number[]; fooof: { offset: number; exponent: number; peaks: number[][]; alpha: number[] | null; r_squared: number }; naive_argmax_7_13: number; composite_alpha: number[] | null }>;
};

describe("fooofLite vs real fooof 1.1.0 on the same spectra", () => {
  for (const [name, c] of Object.entries(ref.cases)) {
    it(`${name}: aperiodic and alpha peak agree`, () => {
      const r = fitAlphaPeak(ref.freqs, c.power);
      expect(r.quality).not.toBe("failed");
      expect(Math.abs(r.aperiodic!.exponent - c.fooof.exponent)).toBeLessThan(0.06);
      expect(Math.abs(r.aperiodic!.offset - c.fooof.offset)).toBeLessThan(0.08);
      expect(Math.abs(r.rSquared! - c.fooof.r_squared)).toBeLessThan(0.02);
      // fooof's own answer: the max of its summed Gaussians in 7-13 Hz (robust to how a broad peak was split)
      const comp = c.composite_alpha;
      if (comp && comp[1] >= 0.1) {
        expect(r.candidateHz).not.toBeNull();
        expect(Math.abs(r.candidateHz! - comp[0])).toBeLessThan(name === "slow_broad_alpha_8p2" ? 0.5 : 0.12);
        expect(Math.abs(r.alpha!.pw - comp[1])).toBeLessThan(name === "slow_broad_alpha_8p2" ? 0.2 : 0.08);
        expect(r.quality).toBe("clear"); // every real peak in these spectra is far above the noise
        expect(r.iafHz).toBe(r.candidateHz);
      } else {
        expect(r.iafHz).toBeNull();
      }
      // and where fooof's single tallest Gaussian is a clean peak, the two readings agree
      const a = c.fooof.alpha;
      if (a && a[1] >= 0.1 && name !== "slow_broad_alpha_8p2") {
        expect(Math.abs(r.iafHz! - a[0])).toBeLessThan(0.15);
      }
    });
  }

  it("peak lists match for the three-peak spectrum", () => {
    const c = ref.cases["theta_alpha_beta"];
    const r = fitAlphaPeak(ref.freqs, c.power);
    expect(r.peaks.length).toBe(c.fooof.peaks.length);
    r.peaks.forEach((p, i) => expect(Math.abs(p.cf - c.fooof.peaks[i][0])).toBeLessThan(0.15));
  });

  it("beats the plain argmax where it matters: steep 1/f with a weak 12 Hz peak", () => {
    const c = ref.cases["steep_weak_alpha_12p2"];
    expect(c.naive_argmax_7_13).toBe(7); // the naive answer is the band edge
    const r = fitAlphaPeak(ref.freqs, c.power);
    expect(Math.abs(r.iafHz! - 12.2)).toBeLessThan(0.15);
    // and the slow-alpha case, where the naive pick is biased low by the slope
    const s = ref.cases["slow_broad_alpha_8p2"];
    const rs = fitAlphaPeak(ref.freqs, s.power);
    // honest limit: a 4 Hz wide, flat-topped peak is only pinned to about +-0.5 Hz at this noise level
    // (fooof's own split of it is just as loose), so we assert the band, not an improvement.
    expect(Math.abs(rs.iafHz! - 8.2)).toBeLessThan(0.5);
  });

  it("says 'none' for a pure 1/f spectrum rather than inventing an alpha peak", () => {
    const r = fitAlphaPeak(ref.freqs, ref.cases["no_peak"].power);
    expect(r.iafHz).toBeNull();
    expect(["none", "failed"]).toContain(r.quality);
  });
});

describe("fooofLite helpers and guards", () => {
  it("aperiodic line recovers offset and exponent exactly", () => {
    const f = Array.from({ length: 50 }, (_, i) => 2 + i);
    const logF = f.map(Math.log10);
    const fit = fitAperiodicLine(logF, logF.map((x) => 0.9 - 1.7 * x))!;
    expect(fit.offset).toBeCloseTo(0.9, 9);
    expect(fit.exponent).toBeCloseTo(1.7, 9);
    expect(fitAperiodicLine([1, 2], [1, 2])).toBeNull();
  });

  it("percentile matches numpy.percentile (linear)", () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 0.025)).toBeCloseTo(1.00075, 6);
    expect(percentile([5], 90)).toBe(5);
  });

  it("fails cleanly on bad input", () => {
    const f = ref.freqs;
    expect(fitAlphaPeak(f, f.slice(1)).quality).toBe("failed");
    expect(fitAlphaPeak(f, f.map(() => 0)).quality).toBe("failed");
    expect(fitAlphaPeak([1, 2, 3], [1, 1, 1]).quality).toBe("failed");
    const withNaN = ref.cases["clean_alpha_10p3"].power.slice();
    withNaN[20] = NaN;
    expect(fitAlphaPeak(f, withNaN).quality).toBe("failed");
  });

  it("combineIaf takes the median of epochs that had a peak, and needs enough of them", () => {
    const mk = (iaf: number | null) => ({ iafHz: iaf, candidateHz: iaf, snr: iaf ? 9 : null, alpha: null, quality: (iaf ? "clear" : "none") as "clear" | "none", aperiodic: null, peaks: [], rSquared: 1, error: 0 });
    const c = combineIaf([mk(10.2), mk(10.4), mk(10.3), mk(null), mk(13)]);
    expect(c.iafHz).toBeCloseTo(10.35, 2);
    expect(c.epochs).toBe(4);
    expect(combineIaf([mk(10), mk(null), mk(null)]).iafHz).toBeNull();
  });
});

describe("end to end: simulated 256 Hz EEG -> Welch -> IAF", () => {
  /** stationary 1/f background + a 10.4 Hz alpha rhythm with a slowly wandering amplitude. */
  function eeg(iaf: number, alphaUv: number, seconds: number, seed: number): number[] {
    const fs = 256;
    const n = 2 ** Math.ceil(Math.log2(seconds * fs));
    const bg = pinkNoise(n, fs, seed, 10);
    const { u } = rng(seed + 1);
    const ph = u() * 2 * Math.PI;
    return bg.slice(0, seconds * fs).map((v, i) => {
      const t = i / fs;
      return v + alphaUv * (1 + 0.4 * Math.sin(2 * Math.PI * 0.07 * t)) * Math.sin(2 * Math.PI * iaf * t + ph);
    });
  }

  it("finds a 10.4 Hz rhythm in 60 s of simulated signal within 0.3 Hz", () => {
    const x = eeg(10.4, 3, 60, 11);
    const { freqs, power } = welch(x, 256, 1024);
    const r = fitAlphaPeak(freqs, power.map((p) => Math.max(p, 1e-12)));
    expect(r.iafHz).not.toBeNull();
    expect(Math.abs(r.iafHz! - 10.4)).toBeLessThan(0.3);
    expect(r.quality).toBe("clear");
  });

  it("does not personalise on noise: no 'clear' alpha peak in at most 2 of 30 pure-noise recordings", () => {
    let clear = 0;
    for (let seed = 100; seed < 130; seed++) {
      const { freqs, power } = welch(eeg(10.4, 0, 60, seed), 256, 1024);
      if (fitAlphaPeak(freqs, power.map((p) => Math.max(p, 1e-12))).iafHz !== null) clear++;
    }
    expect(clear).toBeLessThanOrEqual(2);
  });

  it("finds the rhythm in every one of 30 recordings that have one", () => {
    let found = 0;
    for (let seed = 100; seed < 130; seed++) {
      const { freqs, power } = welch(eeg(10.4, 3, 60, seed), 256, 1024);
      const r = fitAlphaPeak(freqs, power.map((p) => Math.max(p, 1e-12)));
      if (r.iafHz !== null && Math.abs(r.iafHz - 10.4) < 0.3) found++;
    }
    expect(found).toBe(30);
  });
});
