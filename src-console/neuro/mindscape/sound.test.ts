// N6: the Mindscape sound mapping tests are the muse-adopt draft's, unchanged; the engine tests are new (Web Audio).
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_SOUND } from "../feedbackSound";
import { RAMP_S } from "../bio/soundscape";
import { createMindscapeAudio, defaultSmoother, mapToParams, MASTER_CEILING_DB, MASTER_FLOOR_DB, noteHz, SCALE, type MindscapeInput } from "./sound";

const base: MindscapeInput = { calm: 0.5, focus: 0.5, alpha: 0.3, theta: 0.2, beta: 0.2, breathBpm: null, hrBpm: null, artifact: { jaw: false, blink: false }, rewardEdge: false };
const inp = (o: Partial<MindscapeInput> = {}): MindscapeInput => ({ ...base, ...o, artifact: { ...base.artifact, ...o.artifact } });

describe("mapToParams", () => {
  it("calmer is darker and wetter; more focus/beta is brighter", () => {
    const calm = mapToParams(inp({ calm: 1, focus: 0.1, beta: 0.05 }));
    const tense = mapToParams(inp({ calm: 0, focus: 0.9, beta: 0.4 }));
    expect(calm.filterHz).toBeLessThan(tense.filterHz);
    expect(calm.reverbWet).toBeGreaterThan(tense.reverbWet);
  });

  it("alpha lifts the pad, theta lifts the drone", () => {
    expect(mapToParams(inp({ alpha: 0.5 })).padDb).toBeGreaterThan(mapToParams(inp({ alpha: 0.05 })).padDb);
    expect(mapToParams(inp({ theta: 0.45 })).droneDb).toBeGreaterThan(mapToParams(inp({ theta: 0.02 })).droneDb);
  });

  it("locks the breathing modulation to the user's breath, 6 breaths/min by default, ignores absurd rates", () => {
    expect(mapToParams(inp({ breathBpm: 9 })).breathLfoHz).toBeCloseTo(0.15, 6);
    expect(mapToParams(inp({ breathBpm: null })).breathLfoHz).toBeCloseTo(0.1, 6);
    expect(mapToParams(inp({ breathBpm: 90 })).breathLfoHz).toBeCloseTo(0.1, 6);
    expect(mapToParams(inp({ breathBpm: NaN })).breathLfoHz).toBeCloseTo(0.1, 6);
    expect(mapToParams(inp({ breathBpm: 9 })).breathDepth).toBeGreaterThan(mapToParams(inp()).breathDepth);
  });

  it("ducks hard on a jaw clench, gently on a blink, and never exceeds the ceiling", () => {
    const n = mapToParams(inp()).masterDb;
    expect(mapToParams(inp({ artifact: { jaw: true, blink: false } })).masterDb).toBeLessThanOrEqual(n - 12);
    const b = mapToParams(inp({ artifact: { jaw: false, blink: true } })).masterDb;
    expect(b).toBeLessThan(n);
    expect(b).toBeGreaterThan(n - 4);
    expect(n).toBeLessThanOrEqual(MASTER_CEILING_DB);
  });

  it("chimes only on a reward edge, never during a clench, higher notes for a better state", () => {
    expect(mapToParams(inp()).chimeDegree).toBeNull();
    expect(mapToParams(inp({ rewardEdge: true, artifact: { jaw: true, blink: false } })).chimeDegree).toBeNull();
    const lo = mapToParams(inp({ rewardEdge: true, calm: 0.1, focus: 0.1 }));
    const hi = mapToParams(inp({ rewardEdge: true, calm: 1, focus: 1 }));
    expect(lo.chimeDegree).toBe(1);
    expect(hi.chimeDegree).toBe(SCALE.length - 1);
    expect(hi.chimeVelocity).toBeGreaterThan(lo.chimeVelocity);
    expect(hi.chimeVelocity).toBeLessThanOrEqual(0.6);
  });

  it("is total: NaN, negative and huge inputs give finite, bounded parameters", () => {
    for (const v of [NaN, -5, 7, Infinity]) {
      const p = mapToParams(inp({ calm: v, focus: v, alpha: v, theta: v, beta: v, rewardEdge: true }));
      for (const x of [p.masterDb, p.padDb, p.droneDb, p.filterHz, p.reverbWet, p.breathLfoHz, p.breathDepth]) expect(Number.isFinite(x)).toBe(true);
      expect(p.filterHz).toBeGreaterThanOrEqual(380);
      expect(p.filterHz).toBeLessThanOrEqual(3200);
      expect(p.reverbWet).toBeGreaterThanOrEqual(0);
      expect(p.reverbWet).toBeLessThanOrEqual(1);
      expect(p.masterDb).toBeGreaterThanOrEqual(MASTER_FLOOR_DB);
      expect(p.masterDb).toBeLessThanOrEqual(MASTER_CEILING_DB);
      expect(p.chimeDegree === null || (p.chimeDegree >= 0 && p.chimeDegree < SCALE.length)).toBe(true);
    }
  });

  it("is deterministic", () => {
    expect(mapToParams(inp({ calm: 0.37, rewardEdge: true }))).toEqual(mapToParams(inp({ calm: 0.37, rewardEdge: true })));
  });
});

describe("ParamSmoother", () => {
  it("glides: a step in filter target moves partway in 1 s, nearly all the way in 10 s", () => {
    const s = defaultSmoother();
    s.step(mapToParams(inp({ calm: 1, focus: 0, beta: 0 })), 1);
    const target = mapToParams(inp({ calm: 0, focus: 1, beta: 0.5 }));
    const start = s.step(mapToParams(inp({ calm: 1, focus: 0, beta: 0 })), 0.01).filterHz;
    const t1 = s.step(target, 1).filterHz;
    expect(t1).toBeGreaterThan(start);
    expect(t1).toBeLessThan(target.filterHz - 0.3 * (target.filterHz - start));
    let t = t1;
    for (let i = 0; i < 9; i++) t = s.step(target, 1).filterHz;
    expect(t).toBeGreaterThan(target.filterHz - 0.1 * (target.filterHz - start));
  });

  it("ducks fast but recovers slowly", () => {
    const s = defaultSmoother();
    const quiet = mapToParams(inp());
    const duck = mapToParams(inp({ artifact: { jaw: true, blink: false } }));
    s.step(quiet, 1);
    const afterDuck = s.step(duck, 0.5).masterDb; // half a second into the clench
    expect(afterDuck).toBeLessThan(quiet.masterDb - 10);
    const back = s.step(quiet, 0.5).masterDb; // half a second after: release tau is 6 s
    expect(back).toBeGreaterThan(afterDuck);
    expect(back).toBeLessThan(quiet.masterDb - 8); // still mostly ducked
  });
});


describe("the Web Audio engine (no Tone.js)", () => {
  type Call = { name: string; v: number; at: number; end?: number };
  function fake() {
    const clock = { t: 0 }, log: Record<string, Call[]> = {}, stops: number[] = [];
    let n = 0;
    const param = (tag: string, v = 0) => ({
      value: v,
      cancelAndHoldAtTime: () => undefined,
      linearRampToValueAtTime: (x: number, end: number) => { (log[tag] ??= []).push({ name: "ramp", v: x, at: clock.t, end }); },
      setValueAtTime: (x: number) => { (log[tag] ??= []).push({ name: "set", v: x, at: clock.t }); },
      exponentialRampToValueAtTime: () => undefined,
    });
    const node = (tag: string) => ({ connect: (x: unknown) => x, start: () => undefined, stop: (t: number) => { stops.push(t); }, type: "", buffer: null as unknown,
      gain: param(`${tag}.gain`), frequency: param(`${tag}.frequency`) });
    class Ctx {
      state = "running"; sampleRate = 8000; destination = {};
      get currentTime() { return clock.t; }
      resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
      createGain() { return node(`gain${++n}`); } createBiquadFilter() { return node("filter"); } createOscillator() { return node(`osc${++n}`); } createConvolver() { return node("verb"); }
      createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    }
    return { Ctor: Ctx as unknown as typeof AudioContext, clock, log, stops };
  }
  const last = <T,>(xs: T[]) => xs[xs.length - 1];
  afterEach(() => { vi.useRealTimers(); });

  it("every level change is a glide of at least 1.5 s, and the master never passes the -6 dB cap", () => {
    vi.useFakeTimers();
    const f = fake(), a = createMindscapeAudio(f.Ctor);
    a.start();
    for (let i = 0; i < 20; i++) { f.clock.t = i * 0.25; a.update(inp({ calm: (i % 5) / 4, alpha: 0.4, theta: 0.3, artifact: { jaw: i === 7, blink: false }, rewardEdge: i === 3 }), i * 0.25, 1); }
    const ramps = Object.values(f.log).flat().filter((c) => c.name === "ramp");
    expect(ramps.length).toBeGreaterThan(50);
    for (const r of ramps) expect(r.end! - r.at).toBeGreaterThanOrEqual(RAMP_S - 1e-9);
    const master = f.log["gain1.gain"].filter((c) => c.name === "ramp");
    expect(master.length).toBe(20);
    for (const m of master) expect(m.v).toBeLessThanOrEqual(FEEDBACK_SOUND.masterCap + 1e-9);
    expect(20 * Math.log10(FEEDBACK_SOUND.masterCap)).toBeLessThanOrEqual(-6);
  });
  it("the saved volume scales the master; stop fades it out first and stops every source after the fade", () => {
    vi.useFakeTimers();
    const f = fake(), a = createMindscapeAudio(f.Ctor);
    a.start();
    a.update(inp(), 1, 0.5);
    const half = last(f.log["gain1.gain"]).v;
    a.update(inp(), 2, 1);
    expect(last(f.log["gain1.gain"]).v).toBeCloseTo(half * 2, 6);
    f.clock.t = 3; a.stop();
    expect(last(f.log["gain1.gain"])).toMatchObject({ name: "ramp", v: 0 });
    expect(f.stops.length).toBe(6); // four pad notes, the drone, the breathing LFO
    for (const t of f.stops) expect(t).toBeGreaterThanOrEqual(3 + RAMP_S);
    a.stop();
    expect(a.update(inp(), 4, 1)).toBeNull();
  });
  it("without Web Audio every call is a no-op; notes map to the right pitches", () => {
    const a = createMindscapeAudio(null);
    a.start(); expect(a.update(inp(), 1, 1)).toBeNull(); a.stop();
    expect(noteHz("A4")).toBeCloseTo(440, 6);
    expect(noteHz("D3")).toBeCloseTo(146.83, 1);
  });
});
