import { describe, expect, it } from "vitest";
import { ArtifactDetector, type ArtifactEvent } from "./artifactDetect";
import { FS, synth, type Plan } from "./testkit/synthEeg";

function run(plan: Plan, det = new ArtifactDetector()): { events: ArtifactEvent[]; det: ArtifactDetector; flagsAt: (t: number) => { blink: boolean; jaw: boolean; eyeMove: boolean } } {
  const x = synth(plan);
  const events: ArtifactEvent[] = [];
  const flagLog: { blink: boolean; jaw: boolean; eyeMove: boolean }[] = [];
  for (const s of x) {
    events.push(...det.push(s));
    flagLog.push(det.flags);
  }
  return { events, det, flagsAt: (t) => flagLog[Math.round(t * FS)] };
}
const of = <T extends ArtifactEvent["type"]>(ev: ArtifactEvent[], type: T) => ev.filter((e) => e.type === type) as Extract<ArtifactEvent, { type: T }>[];

describe("clean signal produces no artifacts", () => {
  it("60 s of resting EEG with alpha: no blink, eye move, jaw or gesture - across 5 seeds", () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { events, det } = run({ seconds: 60, seed });
      expect(events, `seed ${seed}`).toEqual([]);
      expect(det.stats.noisyFraction).toBe(0);
    }
  });

  it("a big slow DC offset and drift do not read as blinks", () => {
    const { events } = run({ seconds: 40, seed: 3, dcUv: 450, driftUv: 120 });
    expect(of(events, "blink")).toEqual([]);
    expect(of(events, "eyeMove")).toEqual([]);
  });
});

describe("blinks", () => {
  const times = [6, 11.5, 17, 23, 28.5, 34, 40.5, 46, 52, 57];
  it("finds every one of 10 blinks (120 uV, 250 ms) within 60 ms of its peak, amplitude within 30 %", () => {
    const { events } = run({ seconds: 62, seed: 2, blinks: times.map((t) => [t, 120, 0.25]) });
    const blinks = of(events, "blink");
    expect(blinks.length).toBe(10);
    blinks.forEach((b, i) => {
      expect(Math.abs(b.peakSec - (times[i] + 0.125))).toBeLessThan(0.06);
      expect(Math.abs(b.ampUv / (120 * 0.8) - 1)).toBeLessThan(0.3); // 0.5-8 Hz band trims the peak a little
      expect(b.durMs).toBeGreaterThan(80);
      expect(b.durMs).toBeLessThan(600);
    });
    expect(of(events, "jaw")).toEqual([]);
    expect(of(events, "eyeMove")).toEqual([]);
  });

  it("reports a blink within 400 ms of its peak (latency for gating)", () => {
    const { events } = run({ seconds: 20, seed: 4, blinks: [[8, 130, 0.25]] });
    const b = of(events, "blink")[0];
    expect(b.detectedSec - b.peakSec).toBeLessThan(0.4);
  });

  it("ignores small deflections (30 uV) that are ordinary EEG, not blinks", () => {
    const { events } = run({ seconds: 40, seed: 5, blinks: times.slice(0, 5).map((t) => [t, 30, 0.25] as [number, number, number]) });
    expect(of(events, "blink")).toEqual([]);
  });

  it("works for soft blinks down to about 80 uV", () => {
    const { events } = run({ seconds: 40, seed: 6, blinks: [[8, 85, 0.25], [18, 85, 0.25], [28, 85, 0.25]] });
    expect(of(events, "blink").length).toBe(3);
  });

  it("raises the blink flag for half a second and then drops it", () => {
    const { flagsAt } = run({ seconds: 20, seed: 7, blinks: [[8, 120, 0.25]] });
    expect(flagsAt(7).blink).toBe(false);
    expect(flagsAt(8.4).blink).toBe(true);
    expect(flagsAt(9.5).blink).toBe(false);
  });

  it("a double blink 400 ms apart is one 'double-blink' gesture; blinks 3 s apart are not", () => {
    const double = run({ seconds: 20, seed: 8, blinks: [[8, 120, 0.2], [8.45, 120, 0.2]] });
    expect(of(double.events, "blink").length).toBe(2);
    expect(of(double.events, "gesture").map((g) => g.name)).toEqual(["double-blink"]);
    const apart = run({ seconds: 25, seed: 8, blinks: [[8, 120, 0.2], [11.5, 120, 0.2]] });
    expect(of(apart.events, "gesture")).toEqual([]);
  });
});

describe("horizontal eye movements are not blinks", () => {
  it("opposite-polarity deflections are 'eyeMove', never 'blink'", () => {
    const { events } = run({ seconds: 40, seed: 9, saccades: [[8, 120, 0.3], [16, -120, 0.3], [24, 120, 0.3]] });
    expect(of(events, "blink")).toEqual([]);
    expect(of(events, "eyeMove").length).toBe(3);
    expect(of(events, "eyeMove").map((e) => e.dominant)).toEqual(["AF7", "AF8", "AF7"]);
  });
});

describe("jaw clenches", () => {
  const starts = [6, 12, 18, 24, 30, 36];
  it("finds all 6 clenches (0.6 s, 25 uV rms of 20-45 Hz), starts within 150 ms, duration within 250 ms", () => {
    const { events } = run({ seconds: 44, seed: 10, jaw: starts.map((t) => [t, 0.6, 25] as [number, number, number]) });
    const jaw = of(events, "jaw");
    expect(jaw.length).toBe(6);
    jaw.forEach((j, i) => {
      expect(Math.abs(j.startSec - starts[i])).toBeLessThan(0.15);
      expect(Math.abs(j.durMs - 600)).toBeLessThan(250);
      expect(j.peakRatio).toBeGreaterThan(3);
    });
    // a clench is not a blink, even though muscle leaks into the slow band
    expect(of(events, "blink")).toEqual([]);
  });

  it("raises the jaw flag during a clench and holds it a moment after", () => {
    const { flagsAt } = run({ seconds: 20, seed: 11, jaw: [[8, 0.8, 25]] });
    expect(flagsAt(7).jaw).toBe(false);
    expect(flagsAt(8.5).jaw).toBe(true);
    expect(flagsAt(10.5).jaw).toBe(false);
  });

  it("a gentle 6 uV rms of muscle (a tense jaw, not a clench) stays below the floor", () => {
    const { events } = run({ seconds: 30, seed: 12, jaw: [[8, 1, 4], [16, 1, 4]] });
    expect(of(events, "jaw")).toEqual([]);
  });

  it("a single clench becomes a 'clench' gesture only after a double could no longer follow", () => {
    const { events, det } = run({ seconds: 20, seed: 13, jaw: [[6, 0.6, 25]] });
    const g = of(events, "gesture");
    expect(g.map((x) => x.name)).toEqual(["clench"]);
    expect(det.tSec).toBeGreaterThan(g[0].atSec + 1.5);
  });

  it("two clenches 1 s apart are one 'double-clench' and no 'clench'", () => {
    const { events } = run({ seconds: 20, seed: 14, jaw: [[6, 0.5, 25], [7.0, 0.5, 25]] });
    expect(of(events, "jaw").length).toBe(2);
    expect(of(events, "gesture").map((g) => g.name)).toEqual(["double-clench"]);
  });
});

describe("mixed and degenerate input", () => {
  it("blinks and clenches in one recording are each counted once and not confused", () => {
    const { events, det } = run({
      seconds: 60, seed: 15,
      blinks: [[6, 120, 0.25], [20, 120, 0.25], [34, 120, 0.25], [48, 120, 0.25]],
      jaw: [[12, 0.6, 25], [27, 0.6, 25], [41, 0.6, 25]],
    });
    expect(of(events, "blink").length).toBe(4);
    expect(of(events, "jaw").length).toBe(3);
    expect(of(events, "eyeMove")).toEqual([]);
    expect(det.stats).toMatchObject({ blinks: 4, jawBursts: 3 });
    expect(det.stats.noisyFraction).toBeGreaterThan(0);
    expect(det.stats.noisyFraction).toBeLessThan(0.15);
  });

  it("works without the temporal channels (frontal only)", () => {
    const x = synth({ seconds: 40, seed: 16, blinks: [[8, 120, 0.25]], jaw: [[20, 0.7, 30]] });
    const det = new ArtifactDetector();
    const ev: ArtifactEvent[] = [];
    for (const s of x) ev.push(...det.push({ AF7: s.AF7, AF8: s.AF8 }));
    expect(of(ev, "blink").length).toBe(1);
    expect(of(ev, "jaw").length).toBe(1);
  });

  it("skips non-finite samples and stays quiet on a flat line", () => {
    const det = new ArtifactDetector();
    for (let i = 0; i < FS * 20; i++) {
      expect(det.push({ AF7: i % 50 === 0 ? NaN : 0, AF8: 0 })).toEqual([]);
    }
    expect(det.stats.blinks + det.stats.jawBursts).toBe(0);
  });
});
