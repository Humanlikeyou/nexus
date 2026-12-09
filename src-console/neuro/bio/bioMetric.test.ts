import { describe, expect, it } from "vitest";
import { BeatCollector, BioMetric, isBioMetric, SessionPpgEstimates } from "./bioMetric";

const rsa = (hz: number, amp: number, secs: number) => { const out: number[] = []; let t = 0; while (t < secs) { const rr = 1000 + amp * Math.sin(2 * Math.PI * hz * t); out.push(rr); t += rr / 1000; } return out; };

describe("Feedback · Heart and Breath metrics", () => {
  it("coherence is high for a slow steady rhythm", () => {
    const m = new BioMetric("hrv_coherence");
    let r = m.update(rsa(0.1, 50, 120), 0);
    for (let i = 0; i < 40; i++) r = m.update(rsa(0.1, 50, 120), i);
    expect(r.calm).toBeGreaterThan(0.7);
  });
  it("LF/HF is inverted so higher calm is always better; vagal share follows HF", () => {
    const slow = new BioMetric("stress_index").update(rsa(0.1, 50, 120), 0).calm!;
    const fast = new BioMetric("stress_index").update(rsa(0.25, 40, 120), 0).calm!;
    expect(fast).toBeGreaterThan(slow);
    expect(new BioMetric("cardiac_coherence_ratio").update(rsa(0.25, 40, 120), 0).calm!).toBeGreaterThan(0.5);
  });
  it("too few beats gives no reading", () => {
    expect(new BioMetric("cardiac_coherence_ratio").update([1000, 1000], 0).calm).toBeNull();
    expect(new SessionPpgEstimates().summary()).toBeNull();
  });
  it("N4: a session's PPG estimates are the medians of its readings (RMSSD ms, coherence 0–1)", () => {
    const e = new SessionPpgEstimates();
    for (let i = 0; i < 5; i++) e.add(rsa(0.1, 50, 120));
    const s = e.summary()!;
    expect(s.rmssdMs).toBeGreaterThan(5);
    expect(s.coherence).toBeGreaterThan(0.5);
    expect(s.coherence).toBeLessThanOrEqual(1);
  });
  it("collects beats across overlapping 30 s PPG snapshots without duplicates", () => {
    const fs = 64, ppg = (n: number, off: number) => Array.from({ length: n }, (_, i) => Math.max(0, Math.sin((2 * Math.PI * (i + off)) / fs)) ** 3 * 100);
    const c = new BeatCollector();
    c.add(ppg(fs * 30, 0), 30_000, fs);
    const first = c.nn().length;
    c.add(ppg(fs * 30, fs * 10), 40_000, fs);
    expect(c.nn().length).toBeGreaterThan(first);
    expect(c.nn().length).toBeLessThan(first + 12);
    expect(isBioMetric("hrv_coherence")).toBe(true);
    expect(isBioMetric("resonance_pacer")).toBe(false);
  });
});
