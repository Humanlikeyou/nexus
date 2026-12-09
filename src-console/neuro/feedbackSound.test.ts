import { describe, expect, it } from "vitest";
import { FEEDBACK_SOUND, initFeedbackSound, levelFor, masterGain, stepFeedbackSound, type FeedbackSoundState } from "./feedbackSound";

const run = (s: FeedbackSoundState, secs: number, input: { calm: number | null; inTarget: boolean; held: boolean }) => {
  let st = s, birds = 0;
  const trace: number[] = [];
  for (let t = 0; t < secs; t += 0.5) { const r = stepFeedbackSound(st, { ...input, dtS: 0.5 }); st = r.state; if (r.bird) birds++; trace.push(st.level); }
  return { st, birds, trace };
};

describe("feedback soundscape mapping (levels are guesses)", () => {
  it("an active mind raises the rain; a calm one lowers it", () => {
    expect(levelFor(0)).toBe(FEEDBACK_SOUND.maxLevel);
    expect(levelFor(1)).toBe(FEEDBACK_SOUND.minLevel);
    expect(levelFor(0.3)).toBeGreaterThan(levelFor(0.7));
  });
  it("calming fades smoothly: no step bigger than a small slice, and slower than rising", () => {
    const calm = run({ ...initFeedbackSound(), level: 0.9 }, 10, { calm: 1, inTarget: false, held: false });
    const steps = calm.trace.map((v, i) => Math.abs(v - (i ? calm.trace[i - 1] : 0.9)));
    expect(Math.max(...steps)).toBeLessThan(0.1);
    expect(calm.trace[calm.trace.length - 1]).toBeLessThan(0.3);
    const rise = run({ ...initFeedbackSound(), level: 0.1 }, 2, { calm: 0, inTarget: false, held: false });
    const fall = run({ ...initFeedbackSound(), level: 0.95 }, 2, { calm: 1, inTarget: false, held: false });
    expect(rise.st.level - 0.1).toBeGreaterThan(0.95 - fall.st.level);
  });
  it("a bird comes after a few seconds in the target, then not more often than the gap", () => {
    const r = run(initFeedbackSound(), 30, { calm: 0.8, inTarget: true, held: false });
    expect(r.birds).toBe(Math.floor((30 - FEEDBACK_SOUND.calmSustainS) / FEEDBACK_SOUND.birdGapS) + 1);
    expect(r.st.calmS).toBe(30);
    const short = run(initFeedbackSound(), FEEDBACK_SOUND.calmSustainS - 1, { calm: 0.8, inTarget: true, held: false });
    expect(short.birds).toBe(0);
  });
  it("a jaw clench ducks, holds the level and counts nothing", () => {
    const s0 = { ...initFeedbackSound(), level: 0.4, calmRun: 3.5 };
    const r = run(s0, 2, { calm: 0, inTarget: true, held: true });
    expect(r.st.level).toBe(0.4);
    expect(r.st.duck).toBeLessThan(0.4);
    expect(r.birds).toBe(0);
    expect(r.st.calmS).toBe(0);
    expect(r.st.calmRun).toBe(0);
  });
  it("no score holds the level", () => {
    expect(run({ ...initFeedbackSound(), level: 0.5 }, 3, { calm: null, inTarget: false, held: false }).st.level).toBe(0.5);
  });
  it("the master never passes the cap, and off is silent", () => {
    expect(masterGain(1)).toBe(FEEDBACK_SOUND.masterCap);
    expect(masterGain(2)).toBe(FEEDBACK_SOUND.masterCap);
    expect(masterGain(0.5, 0.5)).toBeCloseTo(FEEDBACK_SOUND.masterCap * 0.25);
    expect(masterGain(1, 1, false)).toBe(0);
  });
});
