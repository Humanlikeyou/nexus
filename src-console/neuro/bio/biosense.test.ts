import { describe, expect, it } from "vitest";
import { cleanNn, coherence, freqHrv, ppgIbis, rmssdEstimate, rsaBreathing } from "./biosense";

// Ported from muse-adopt rust/src/biosense.rs tests.
const lcg = (() => { let s = 7n; return () => { s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn; return Number(s >> 33n) / 2 ** 31 - 0.5; }; });
function rsaSeries(hz: number, amp: number, secs: number, noise: number) {
  const r = lcg(); const out: number[] = []; let t = 0;
  while (t < secs) { const rr = 1000 + amp * Math.sin(2 * Math.PI * hz * t) + noise * r(); out.push(rr); t += rr / 1000; }
  return out;
}

describe("biosense (TS port)", () => {
  it("LF power of a pure 0.1 Hz tone is its variance in ms²", () => {
    const f = freqHrv(rsaSeries(0.1, 50, 120, 0))!;
    expect(Math.abs(f.lfMs2 / 1250 - 1)).toBeLessThan(0.15);
    expect(f.hfMs2).toBeLessThan(0.05 * f.lfMs2);
    expect(f.lfHf).toBeGreaterThan(10);
  });
  it("a fast breathing tone lands in HF", () => {
    const f = freqHrv(rsaSeries(0.25, 30, 120, 0))!;
    expect(f.hfMs2 / 450).toBeGreaterThan(0.55);
    expect(f.hfShare).toBeGreaterThan(0.9);
  });
  it("power does not depend on how long you listened", () => {
    const a = freqHrv(rsaSeries(0.1, 50, 60, 0))!.lfMs2, b = freqHrv(rsaSeries(0.1, 50, 240, 0))!.lfMs2;
    expect(Math.abs(a / b - 1)).toBeLessThan(0.2);
  });
  it("too little data gives null", () => {
    expect(freqHrv(rsaSeries(0.1, 50, 20, 0))).toBeNull();
    expect(freqHrv([1000, 1000, 1000, 1000, 1000])).toBeNull();
    expect(freqHrv([1000, NaN, 1000, 1000, 1000, 1000, 1000, 1000])).toBeNull();
  });
  it("breathing rate from the heart follows the pacer", () => {
    for (const bpm of [6, 9, 15, 20]) {
      const r = rsaBreathing(rsaSeries(bpm / 60, 40, 120, 10))!;
      expect(Math.abs(r.rateBpm - bpm)).toBeLessThan(0.7);
      expect(r.peakRatio).toBeGreaterThan(4);
    }
  });
  it("coherence is high for a clean 10 s rhythm and low for noise", () => {
    const clean = coherence(rsaSeries(0.1, 50, 120, 5))!;
    expect(Math.abs(clean.peakHz - 0.1)).toBeLessThan(0.01);
    expect(clean.score).toBeGreaterThan(0.8);
    const r = lcg();
    const noisy = Array.from({ length: 140 }, () => 1000 + 120 * r());
    expect(coherence(noisy)!.score).toBeLessThan(0.35);
  });
  it("PPG beats come back at the right interval; RMSSD is an estimate from clean beats", () => {
    const fs = 64, bpm = 60;
    const ppg = Array.from({ length: fs * 30 }, (_, i) => Math.max(0, Math.sin((2 * Math.PI * bpm * i) / (60 * fs))) ** 3 * 100 + 1000);
    const ibis = ppgIbis(ppg, fs).map(([, v]) => v);
    expect(ibis.length).toBeGreaterThan(20);
    for (const v of ibis) expect(Math.abs(v - 1000)).toBeLessThan(20);
    expect(cleanNn([1000, 150, 1010, 2500, 1500, 990])).toEqual([1000, 1010, 990]);
    expect(rmssdEstimate([1000, 1000])).toBeNull();
    expect(rmssdEstimate(Array.from({ length: 12 }, (_, i) => (i % 2 ? 1040 : 1000)))).toBeCloseTo(40, 5);
  });
});
