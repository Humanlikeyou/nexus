// N3 fixes: every gain change in the soundscape is a ≥ 1.5 s glide (no clicks) and the master never passes −6 dB.
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEEDBACK_SOUND, masterGain } from "../feedbackSound";
import { createSoundscape, ramp, RAMP_S } from "./soundscape";

type Call = { name: string; args: number[]; at: number };
/** A fake AudioParam that records its automation calls against the context clock. */
function fakeParam(clock: { t: number }, log: Call[], initial = 0) {
  const p = {
    value: initial,
    setValueAtTime: (v: number, t: number) => { log.push({ name: "setValueAtTime", args: [v, t], at: clock.t }); p.value = v; return p; },
    linearRampToValueAtTime: (v: number, t: number) => { log.push({ name: "linearRamp", args: [v, t], at: clock.t }); return p; },
    exponentialRampToValueAtTime: (v: number, t: number) => { log.push({ name: "expRamp", args: [v, t], at: clock.t }); return p; },
    setTargetAtTime: (v: number, t: number, tau: number) => { log.push({ name: "setTarget", args: [v, t, tau], at: clock.t }); return p; },
    cancelScheduledValues: (t: number) => { log.push({ name: "cancel", args: [t], at: clock.t }); return p; },
    cancelAndHoldAtTime: (t: number) => { log.push({ name: "hold", args: [t], at: clock.t }); return p; },
  };
  return p;
}
function fakeAudio() {
  const clock = { t: 0 }, log: Call[] = [], masterLog: Call[] = [];
  let gains = 0;
  const node = () => ({ connect: (n: unknown) => n, start: () => undefined, stop: () => undefined, buffer: null, loop: false, type: "", frequency: fakeParam(clock, log, 0), Q: fakeParam(clock, log, 0), gain: fakeParam(clock, log, 0) });
  class Ctx {
    currentTime = 0; state = "running"; sampleRate = 8000; destination = {};
    constructor() { Object.defineProperty(this, "currentTime", { get: () => clock.t }); }
    resume() { return Promise.resolve(); }
    createGain() { gains += 1; const n = node(); if (gains === 1) n.gain = fakeParam(clock, masterLog, 0); return n; }
    createBiquadFilter() { return node(); }
    createOscillator() { return node(); }
    createBufferSource() { return node(); }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
  }
  return { Ctx, clock, log, masterLog };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("soundscape gain changes (N3 fixes)", () => {
  it("the master is capped at −6 dB or quieter", () => {
    expect(20 * Math.log10(FEEDBACK_SOUND.masterCap)).toBeLessThanOrEqual(-6);
    expect(masterGain(5, 5)).toBe(FEEDBACK_SOUND.masterCap);
  });

  it("ramp() holds the current value and glides linearly for at least 1.5 s, even when asked for less", () => {
    const clock = { t: 10 }, log: Call[] = [];
    const p = fakeParam(clock, log, 0.4);
    ramp(p as unknown as AudioParam, 0.1, { currentTime: 10 } as AudioContext, 0.05);
    expect(log.map((c) => c.name)).toEqual(["hold", "linearRamp"]);
    expect(log[1].args[1] - 10).toBeGreaterThanOrEqual(RAMP_S);
    expect(RAMP_S).toBeGreaterThanOrEqual(1.5);
  });

  it("start, volume, duck, level and stop only ever glide the master and voice gains (no jumps, no fast targets)", () => {
    vi.useFakeTimers();
    const a = fakeAudio();
    vi.stubGlobal("AudioContext", a.Ctx);
    const s = createSoundscape();
    s.start("rain");
    a.clock.t = 2; s.set(0.9, null); s.setVolume(1); s.setDuck(0.3);
    a.clock.t = 3; s.setDuck(1); s.set(0.1, null); s.setVolume(0.2);
    a.clock.t = 4; s.stop();
    const all = [...a.masterLog, ...a.log.filter((c) => c.name !== "expRamp")];
    expect(all.some((c) => c.name === "setTarget")).toBe(false);
    // Every set value that is not the hold-before-a-ramp is a ramp of at least RAMP_S.
    for (const c of all.filter((c) => c.name === "linearRamp")) expect(c.args[1] - c.at).toBeGreaterThanOrEqual(RAMP_S);
    expect(a.masterLog.filter((c) => c.name === "setValueAtTime")).toEqual([]);
    // The master never goes above the cap.
    for (const c of a.masterLog.filter((c) => c.name === "linearRamp")) expect(c.args[0]).toBeLessThanOrEqual(FEEDBACK_SOUND.masterCap);
    expect(a.masterLog.filter((c) => c.name === "linearRamp").length).toBeGreaterThanOrEqual(5);
  });
});
