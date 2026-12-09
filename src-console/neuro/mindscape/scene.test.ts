import { describe, expect, it } from "vitest";
import { DEFAULT_SWAY_HZ, DoubleBlink, mapScene, SceneSmoother, type SceneInput } from "./scene";

const base: SceneInput = { score: 0.5, inTarget: false, held: false, jaw: false, follow: "brain", breathBpm: null, heartBpm: null, coherence: null, paused: false, reducedMotion: false };
const at = (o: Partial<SceneInput>) => mapScene({ ...base, ...o });

describe("Mindscape: score → scene (N6)", () => {
  it("calm is smooth, clear and bright with the aurora up; busy is turbulent and foggy", () => {
    const calm = at({ score: 0.9, inTarget: true }), busy = at({ score: 0.1 });
    expect(calm.aurora).toBeGreaterThan(0.8);
    expect(busy.aurora).toBeLessThan(0.1);
    expect(calm.clarity).toBeGreaterThan(busy.clarity);
    expect(calm.light).toBeGreaterThan(busy.light);
    expect(calm.wind).toBeLessThan(busy.wind);
    expect(busy.wind).toBeCloseTo(0.9, 6);
  });
  it("the reward stays honest: out of the target the aurora is held back; no score is a neutral middle", () => {
    expect(at({ score: 0.8, inTarget: true }).aurora).toBeGreaterThan(at({ score: 0.8, inTarget: false }).aurora);
    const none = at({ score: null });
    expect(none.wind).toBeCloseTo(0.5, 6);
    expect(at({ score: NaN }).clarity).toBe(none.clarity);
    for (const v of [-3, 7, Infinity]) { const p = at({ score: v }); for (const k of ["aurora", "clarity", "wind", "light"] as const) { expect(p[k]).toBeGreaterThanOrEqual(0); expect(p[k]).toBeLessThanOrEqual(1); } }
  });
  it("following Heart / Breath, breath rate sets the slow sway and coherence how even it is (smoother water)", () => {
    const b = at({ follow: "breath", breathBpm: 6, coherence: 0.9, score: 0.4 });
    expect(b.swayHz).toBeCloseTo(0.1, 6);
    expect(at({ follow: "breath", breathBpm: 9 }).swayHz).toBeCloseTo(0.15, 6);
    expect(at({ follow: "breath", breathBpm: 60 }).swayHz).toBe(DEFAULT_SWAY_HZ);
    expect(b.swayDepth).toBeGreaterThan(at({ follow: "breath", breathBpm: 6, coherence: 0.1, score: 0.4 }).swayDepth);
    expect(b.wind).toBeLessThan(at({ follow: "breath", breathBpm: 6, coherence: 0.1, score: 0.4 }).wind);
    // Following Brain the sway is a fixed slow drift; the heart sets the tide when known.
    expect(at({ breathBpm: 9 }).swayHz).toBe(0.06);
    expect(at({ heartBpm: 60 }).tideHz).toBeCloseTo(1, 6);
    expect(at({ heartBpm: 300 }).tideHz).toBe(1);
  });
  it("a jaw clench dims and ripples; a hold only dims; reduced motion never ripples and runs slower; paused stands still", () => {
    expect(at({ jaw: true })).toMatchObject({ dim: 0.45, ripple: 1 });
    expect(at({ held: true })).toMatchObject({ dim: 0.25, ripple: 0 });
    expect(at({ jaw: true, reducedMotion: true })).toMatchObject({ ripple: 0, timeScale: 0.35 });
    expect(at({ paused: true }).timeScale).toBe(0);
  });
  it("glides: big changes take seconds (no flicker); a clench dims within half a second, slower with reduced motion", () => {
    const s = new SceneSmoother();
    s.step(at({ score: 0.1 }), 0.016);
    const one = s.step(at({ score: 0.9, inTarget: true }), 0.5);
    expect(one.aurora).toBeLessThan(0.3);
    let p = one; for (let i = 0; i < 30; i++) p = s.step(at({ score: 0.9, inTarget: true }), 0.5);
    expect(p.aurora).toBeGreaterThan(0.8);
    const s2 = new SceneSmoother(); s2.step(at({}), 0.016);
    expect(s2.step(at({ jaw: true }), 0.5).dim).toBeGreaterThan(0.3);
    const s3 = new SceneSmoother(); s3.step(at({}), 0.016);
    expect(s3.step(at({ jaw: true }), 0.5, true).dim).toBeLessThan(0.15);
  });
});

describe("double blink pauses", () => {
  it("two blink onsets 120–700 ms apart count once; then a 2 s quiet; slow or bouncing blinks don't", () => {
    const d = new DoubleBlink();
    expect(d.blink(1000)).toBe(false);
    expect(d.blink(1400)).toBe(true);
    expect(d.blink(1700)).toBe(false); // inside the quiet
    expect(d.blink(2200)).toBe(false);
    expect(d.blink(4000)).toBe(false);
    expect(d.blink(4900)).toBe(false); // 900 ms: too slow
    expect(d.blink(4950)).toBe(false); // 50 ms: one blink seen twice
  });
});
