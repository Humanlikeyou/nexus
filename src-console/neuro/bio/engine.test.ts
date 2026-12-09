import { describe, expect, it } from "vitest";
import { bandPass, findBeats, heartNow, PPG_HZ } from "./beats";
import {
  bioRecord, initBio, pacer, resonanceResult, stepBio, swingBetween, RESONANCE_RATES, RESONANCE_STAGE_S,
  type BioConfig, type BioInput, type BioState,
} from "./engine";

/** A PPG-like wave: a sharp systolic peak at each beat, slow drift and a little noise. */
function ppg(seconds: number, bpmAt: (t: number) => number, noise = 0.05): number[] {
  const out: number[] = [];
  let phase = 0;
  for (let i = 0; i < seconds * PPG_HZ; i++) {
    const t = i / PPG_HZ;
    phase += bpmAt(t) / 60 / PPG_HZ;
    const k = phase % 1;
    out.push(100000 + 400 * Math.exp(-((k - 0.15) ** 2) / 0.004) - 120 * k + 300 * Math.sin(t / 7) + noise * 400 * (Math.random() - 0.5));
  }
  return out;
}

const base: BioConfig = { mode: "heart", scape: "rain", minutes: 10, restingHr: 56, rate: 6, swingGoal: 6 };

function run(config: BioConfig, seconds: number, input: (t: number) => Omit<BioInput, "now">) {
  let s: BioState = initBio(config, 0), birds = 0;
  for (let t = 0.25; t <= seconds + 1e-9; t += 0.25) {
    const r = stepBio(s, { now: t * 1000, ...input(t) });
    s = r.state; if (r.bird) birds++;
  }
  return { s, birds };
}

describe("beats (forehead PPG)", () => {
  it("reads a steady 72 bpm", () => {
    const b = findBeats(ppg(30, () => 72));
    expect(b).not.toBeNull();
    expect(b!.clean).toBeGreaterThan(0.9);
    expect(heartNow(b)).toBeGreaterThan(70);
    expect(heartNow(b)).toBeLessThan(74);
  });
  it("follows a heart rate that swings with the breath", () => {
    const b = findBeats(ppg(30, (t) => 70 + 8 * Math.sin((2 * Math.PI * t) / 10)), PPG_HZ)!;
    const bpms = b.rates.map((r) => r.bpm);
    expect(Math.max(...bpms) - Math.min(...bpms)).toBeGreaterThan(10);
  });
  it("gives nothing on flat or noise-only input", () => {
    expect(findBeats(new Array(PPG_HZ * 30).fill(1000))).toBeNull();
    // White noise sometimes looks like a pulse. It used to be one Math.random() window, so the test flaked (about 1
    // window in 100 read as a heart rate: a real false positive). Now: 1000 seeded windows, the same every run, and
    // at most 2 (0.2 %) may pass. At the old 0.7 bar 8 did; CLEAN_MIN 0.75 (beats.ts) cuts that without losing beats.
    let seed = 0x9e3779b9;
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    let fooled = 0;
    for (let w = 0; w < 1000; w++) if (heartNow(findBeats(Array.from({ length: PPG_HZ * 30 }, () => rnd() * 10))) != null) fooled++;
    expect(fooled).toBeLessThanOrEqual(2);
    expect(findBeats([1, 2, 3])).toBeNull();
  });
  it("band-pass keeps the length and removes the offset", () => {
    const y = bandPass(ppg(10, () => 60));
    expect(y).toHaveLength(10 * PPG_HZ);
    expect(Math.abs(y.reduce((a, b) => a + b, 0) / y.length)).toBeLessThan(5);
  });
});

describe("Heart session", () => {
  it("sets the goal once after the first minute, 5 under the start, and never moves it", () => {
    const { s } = run(base, 180, (t) => ({ hr: t < 60 ? 84 : 76, beats: [], moved: null }));
    expect(s.startHr).toBe(84);
    expect(s.goalHr).toBe(79);
  });
  it("never sets the goal under the night resting rate", () => {
    const { s } = run({ ...base, restingHr: 82 }, 90, () => ({ hr: 84, beats: [], moved: null }));
    expect(s.goalHr).toBe(82);
  });
  it("one bird per 10 s held at or under the goal; none while settling above it", () => {
    const calm = run(base, 120, (t) => ({ hr: t < 60 ? 84 : 70, beats: [], moved: null }));
    expect(calm.birds).toBe(6);
    expect(calm.s.birds).toBe(6);
    const busy = run(base, 120, () => ({ hr: 84, beats: [], moved: null }));
    expect(busy.birds).toBe(0);
    expect(busy.s.level).toBeGreaterThan(0.3);
  });
  it("holds and counts nothing while the heart sensor is out", () => {
    const { s } = run(base, 120, (t) => ({ hr: t < 70 ? 84 : null, beats: [], moved: null }));
    expect(s.status).toBe("held");
    expect(s.countedS).toBeLessThan(11);
    expect(s.heldS).toBeGreaterThan(49);
  });
  it("ends at the planned length and the record is what was measured", () => {
    const { s } = run({ ...base, minutes: 5 }, 400, (t) => ({ hr: t < 60 ? 80 : 72, beats: [], moved: null }));
    expect(s.done).toBe(true);
    expect(s.elapsed).toBe(300);
    const rec = bioRecord(s, "x", "muse-1");
    expect(rec).toMatchObject({ mode: "heart", hrStart: 80, hrEnd: 72, goalHr: 75, sessionId: "muse-1", seconds: 300 });
    expect(rec.goodPct).toBe(100);
  });
  it("pause stops the clock and the counting", () => {
    let s = initBio(base, 0);
    s = stepBio(s, { now: 1000, hr: 80, beats: [], moved: null }).state;
    s = { ...s, paused: true };
    s = stepBio(s, { now: 60_000, hr: 80, beats: [], moved: null }).state;
    expect(s.elapsed).toBe(1);
    expect(s.status).toBe("paused");
  });
});

describe("Breath session", () => {
  it("paces 40 % in, 60 % out", () => {
    const p = pacer(5.5, 0);
    expect(p.inS).toBeCloseTo(4.36, 2);
    expect(p.outS).toBeCloseTo(6.55, 2);
    expect(pacer(6, 2).phase).toBe("in");
    expect(pacer(6, 6).phase).toBe("out");
    expect(pacer(6, 4).size).toBeCloseTo(1, 5);
  });
  it("counts a breath in rhythm when the heart swing reaches the goal; a bird per 3", () => {
    // Beats every 0.8 s, the rate swinging ±6 bpm with a 10 s breath (12 bpm swing).
    const beatsUpTo = (t: number) => Array.from({ length: Math.floor(t / 0.8) }, (_, i) => ({ at: (i + 1) * 800, bpm: 72 + 6 * Math.sin((2 * Math.PI * (i + 1) * 0.8) / 10) })).filter((b) => b.at > t * 1000 - 20_000);
    const { s, birds } = run({ ...base, mode: "breath", scape: "forest" }, 61, (t) => ({ hr: 72, beats: beatsUpTo(t), moved: null }));
    expect(s.breaths).toBe(6);
    expect(s.breathsInRhythm).toBe(6);
    expect(birds).toBe(2);
    expect(s.status).toBe("in rhythm");
  });
  it("a flat heart rate is not in rhythm", () => {
    const flat = (t: number) => Array.from({ length: Math.floor(t / 0.8) }, (_, i) => ({ at: (i + 1) * 800, bpm: 72 })).filter((b) => b.at > t * 1000 - 20_000);
    const { s, birds } = run({ ...base, mode: "breath" }, 61, (t) => ({ hr: 72, beats: flat(t), moved: null }));
    expect(s.breathsInRhythm).toBe(0);
    expect(birds).toBe(0);
  });
  it("swing needs at least three beats", () => {
    expect(swingBetween([{ at: 0, bpm: 60 }, { at: 1, bpm: 70 }], 0, 10)).toBeNull();
    expect(swingBetween([{ at: 0, bpm: 60 }, { at: 1, bpm: 70 }, { at: 2, bpm: 65 }], 0, 10)).toBe(10);
  });
});

describe("Body session", () => {
  it("one call per 20 s still; moving resets the stretch", () => {
    const still = run({ ...base, mode: "body", scape: "ocean" }, 60, () => ({ hr: null, beats: [], moved: false }));
    expect(still.birds).toBe(3);
    const fidget = run({ ...base, mode: "body" }, 60, (t) => ({ hr: null, beats: [], moved: Math.floor(t) % 15 === 0 }));
    expect(fidget.birds).toBe(0);
  });
  it("no motion data: held, nothing counted", () => {
    const { s, birds } = run({ ...base, mode: "body" }, 30, () => ({ hr: null, beats: [], moved: null }));
    expect(birds).toBe(0);
    expect(s.countedS).toBe(0);
    expect(s.status).toBe("held");
  });
});

describe("Resonance test", () => {
  it("steps through six rates and picks the one with the biggest swing", () => {
    const amp = (rate: number) => (rate === 5.5 ? 9 : 4);
    const total = RESONANCE_RATES.length * RESONANCE_STAGE_S;
    const beats = (t: number) => {
      const stage = Math.min(5, Math.floor(t / RESONANCE_STAGE_S)), rate = RESONANCE_RATES[stage];
      return Array.from({ length: 25 }, (_, i) => { const at = t * 1000 - i * 800; return { at, bpm: 72 + amp(rate) * Math.sin((2 * Math.PI * at) / 1000 / (60 / rate)) }; }).filter((b) => b.at > stage * RESONANCE_STAGE_S * 1000);
    };
    const { s } = run({ ...base, mode: "resonance", scape: "quiet" }, total, (t) => ({ hr: 72, beats: beats(t), moved: null }));
    expect(s.done).toBe(true);
    const r = resonanceResult(s, new Date("2026-12-04T10:00:00Z"));
    expect(r?.rate).toBe(5.5);
    expect(r?.swings).toHaveLength(6);
  });
  it("no clean breaths: no result", () => {
    expect(resonanceResult(initBio({ ...base, mode: "resonance" }, 0), new Date())).toBeNull();
  });
});

describe("N3 Feedback: a scored Heart / Breath protocol", () => {
  const scored: BioConfig = { ...base, protocol: "hrv_coherence", metric: "hrv_coherence" };
  it("calm at or above the goal brings a bird every 10 s and counts calm time", () => {
    const { s, birds } = run(scored, 30, () => ({ hr: 70, beats: [], moved: false, metric: 0.8 }));
    expect(birds).toBe(3);
    expect(s.status).toBe("calm");
    expect(Math.round(s.goodS)).toBe(30);
    const rec = bioRecord(s, "x", null);
    expect(rec).toMatchObject({ protocol: "hrv_coherence", calmSeconds: 30, birds: 3 });
  });
  it("a low score raises the sound and gives no birds; no score holds", () => {
    const low = run(scored, 30, () => ({ hr: 70, beats: [], moved: false, metric: 0.1 }));
    expect(low.birds).toBe(0);
    expect(low.s.level).toBeGreaterThan(0.7);
    expect(run(scored, 10, () => ({ hr: 70, beats: [], moved: false, metric: null })).s.status).toBe("settling");
  });
  it("older records without a protocol still read", () => {
    const { s } = run(base, 5, () => ({ hr: 70, beats: [], moved: false }));
    expect(bioRecord(s, "y", null).protocol).toBeUndefined();
  });
});
