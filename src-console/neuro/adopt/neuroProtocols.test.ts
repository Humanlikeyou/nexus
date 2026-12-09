import { describe, expect, it } from "vitest";
import {
  AdaptiveThreshold, AlphaThetaScorer, BASELINE_SECS, BaselineTracker, FaaScorer, PROTOCOLS, PROTOCOL_BY_ID,
  ProtocolEngine, RecoveryScorer, ResonancePacer, SPEED_PRESETS, StressScorer, VagalShareScorer, HrvCoherenceScorer,
  compositeScore, gate, makeBetaSuppression, makeFrontalTheta, makeSmr, norm, ema, type NfFrame, type Channel, type BandPowers,
} from "./neuroProtocols";
import { rng } from "./testkit/welch";

const frame = (bands: Partial<Record<Channel, BandPowers>>, extra: Partial<NfFrame> = {}): NfFrame => ({ tSec: 0, bands, ...extra });
const all4 = (b: BandPowers): Partial<Record<Channel, BandPowers>> => ({ TP9: b, AF7: b, AF8: b, TP10: b });

describe("catalog", () => {
  it("has the repo's fifteen protocols, numbered 1-15, unique ids, all Apache-sourced", () => {
    expect(PROTOCOLS.map((p) => p.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(new Set(PROTOCOLS.map((p) => p.id)).size).toBe(15);
    expect(PROTOCOLS.every((p) => p.source.license === "Apache-2.0")).toBe(true);
    expect(Object.keys(PROTOCOL_BY_ID).length).toBe(15);
  });

  it("splits into neurofeedback (1-7), biofeedback (8-12), gating (13) and optical (14-15)", () => {
    const fam = (a: number, b: number) => new Set(PROTOCOLS.filter((p) => p.n >= a && p.n <= b).map((p) => p.family));
    expect([...fam(1, 7)]).toEqual(["neurofeedback"]);
    expect([...fam(8, 12)]).toEqual(["biofeedback"]);
    expect([...fam(13, 13)]).toEqual(["gating"]);
    expect([...fam(14, 15)]).toEqual(["optical"]);
  });

  it("marks what should not ship: optical blocked, SMR/gamma/stress/recovery experimental", () => {
    expect(PROTOCOLS.filter((p) => p.status === "blocked").map((p) => p.id)).toEqual(["frontal_oxygenation", "optical_asymmetry"]);
    expect(PROTOCOLS.filter((p) => p.status === "experimental").map((p) => p.id)).toEqual(["smr", "gamma_proxy", "stress_index", "recovery_score"]);
    for (const p of PROTOCOLS.filter((p) => p.status !== "ready")) expect(p.caveat, p.id).toBeTruthy();
  });

  it("copies none of the repo's clinical-claim task text", () => {
    const text = PROTOCOLS.map((p) => `${p.task} ${p.summary}`).join(" ").toLowerCase();
    for (const w of ["parkinson", "depression", "anxiety", "cure", "treat", "therapy", "diagnos"]) expect(text).not.toContain(w);
  });

  it("every trainable protocol with a threshold has a default inside its own range", () => {
    for (const p of PROTOCOLS.filter((x) => x.threshold)) {
      const t = p.threshold!;
      expect(t.default).toBeGreaterThanOrEqual(t.min);
      expect(t.default).toBeLessThanOrEqual(t.max);
      expect(t.step).toBeGreaterThan(0);
    }
  });
});

describe("helpers", () => {
  it("norm clamps and ema tolerates gaps", () => {
    expect(norm(5, 0, 10)).toBe(0.5);
    expect(norm(-1, 0, 10)).toBe(0);
    expect(norm(11, 0, 10)).toBe(1);
    expect(norm(1, 2, 2)).toBe(0);
    expect(ema(null, 4, 0.5)).toBe(4);
    expect(ema(4, 8, 0.5)).toBe(6);
    expect(ema(4, NaN, 0.5)).toBe(4);
    expect(ema(4, undefined, 0.5)).toBe(4);
  });

  it("baseline tracker matches a hand-computed mean/std", () => {
    const b = new BaselineTracker(3);
    [2, 4, 6].forEach((x) => b.update(x));
    expect(b.ready).toBe(true);
    // population std of 2,4,6 is sqrt(8/3); z of 6 = (6-4)/sqrt(8/3)
    expect(b.z(6)).toBeCloseTo(2 / Math.sqrt(8 / 3), 9);
    b.update(NaN);
    expect(b.count).toBe(3);
  });
});

describe("protocol 1: alpha/theta state machine (the repo's version got stuck in 'transition')", () => {
  it("walks alpha -> transition -> theta -> transition -> alpha and never sticks", () => {
    const s = new AlphaThetaScorer();
    const run = (ratio: number, ticks = 60) => {
      let r = s.update(frame(all4({ theta: ratio, alpha: 1 })));
      for (let i = 0; i < ticks; i++) r = s.update(frame(all4({ theta: ratio, alpha: 1 })));
      return r.state;
    };
    expect(run(0.5)).toBe("alpha");
    expect(run(1.0)).toBe("transition");
    expect(run(2.0)).toBe("theta");
    expect(run(1.0)).toBe("transition");
    expect(run(0.4)).toBe("alpha"); // the original stays "transition" forever from here
  });

  it("is unknown without data and reports the normalised ratio", () => {
    const s = new AlphaThetaScorer();
    expect(s.update(frame({})).state).toBe("unknown");
    const r = s.update(frame(all4({ theta: 3, alpha: 1 })));
    expect(r.value).toBeCloseTo(3, 9);
    expect(r.score).toBe(1);
  });
});

describe("protocols 2, 4, 6: baseline-z scorers", () => {
  const noisy = (mean: number, sd: number, n: number, seed: number) => {
    const { n: g } = rng(seed);
    return Array.from({ length: n }, () => mean + sd * g());
  };

  it("beta calm rises when frontal beta drops after the baseline", () => {
    const s = makeBetaSuppression();
    let last = null as number | null;
    for (const b of noisy(10, 1, 80, 1)) last = s.update(frame({ AF7: { beta: b }, AF8: { beta: b } })).score;
    const baselineScore = last!;
    s.freeze!(); // end of calibration
    for (let i = 0; i < 40; i++) last = s.update(frame({ AF7: { beta: 6 }, AF8: { beta: 6 } })).score;
    expect(baselineScore).toBeGreaterThan(0.3);
    expect(baselineScore).toBeLessThan(0.7);
    expect(last!).toBeGreaterThan(0.95);
    // and without freezing, the baseline keeps learning the new level, so the same drop reads smaller
    const drift = makeBetaSuppression();
    for (const b of noisy(10, 1, 80, 1)) drift.update(frame({ AF7: { beta: b }, AF8: { beta: b } }));
    let d = null as number | null;
    for (let i = 0; i < 400; i++) d = drift.update(frame({ AF7: { beta: 6 }, AF8: { beta: 6 } })).score;
    expect(d!).toBeLessThan(0.9);
  });

  it("frontal theta rises when theta rises; emits nothing before the warm-up", () => {
    const s = makeFrontalTheta();
    expect(s.update(frame({ AF7: { theta: 5 }, AF8: { theta: 5 } })).score).toBeNull();
    for (const t of noisy(5, 0.5, 60, 2)) s.update(frame({ AF7: { theta: t }, AF8: { theta: t } }));
    s.freeze!();
    let r = s.update(frame({ AF7: { theta: 9 }, AF8: { theta: 9 } }));
    for (let i = 0; i < 20; i++) r = s.update(frame({ AF7: { theta: 9 }, AF8: { theta: 9 } }));
    expect(r.score).toBeGreaterThan(0.95);
  });

  it("SMR is flagged approximate and falls back to beta when there is no SMR band", () => {
    const s = makeSmr();
    const r = s.update(frame({ TP9: { beta: 4 }, TP10: { beta: 4 }, AUX: { beta: 4 } }));
    expect(r.approximate).toBe(true);
    expect(r.value).toBe(4);
    const direct = makeSmr().update(frame({ AUX: { smr: 2, beta: 99 } }));
    expect(direct.value).toBe(2);
  });

  it("gated ticks do not teach the baseline (a jaw clench cannot define 'calm')", () => {
    const clean = makeBetaSuppression();
    const dirty = makeBetaSuppression();
    const vals = noisy(10, 1, 60, 3);
    for (const b of vals) clean.update(frame({ AF7: { beta: b }, AF8: { beta: b } }));
    for (const b of vals) {
      dirty.update(frame({ AF7: { beta: b }, AF8: { beta: b } }));
      dirty.update(frame({ AF7: { beta: 80 }, AF8: { beta: 80 } }, { artifact: { jaw: true } }));
    }
    const probe = frame({ AF7: { beta: 10 }, AF8: { beta: 10 } });
    // same input afterwards, near-identical score: the clenches were ignored by the baseline
    expect(Math.abs(clean.update(probe).score! - dirty.update(probe).score!)).toBeLessThan(0.05);
  });
});

describe("protocol 3: FAA", () => {
  it("is ln(AF8 alpha) - ln(AF7 alpha) and names the valence", () => {
    const s = new FaaScorer();
    let r = s.update(frame({ AF7: { alpha: 1 }, AF8: { alpha: Math.E } }));
    for (let i = 0; i < 80; i++) r = s.update(frame({ AF7: { alpha: 1 }, AF8: { alpha: Math.E } }));
    expect(r.value).toBeCloseTo(1, 2);
    expect(r.state).toBe("positive");
    const n = new FaaScorer();
    let q = n.update(frame({ AF7: { alpha: Math.E }, AF8: { alpha: 1 } }));
    for (let i = 0; i < 80; i++) q = n.update(frame({ AF7: { alpha: Math.E }, AF8: { alpha: 1 } }));
    expect(q.state).toBe("negative");
    expect(new FaaScorer().update(frame({ AF7: { alpha: 0 }, AF8: { alpha: 1 } })).value).toBeNull();
  });
});

describe("protocol 7: composite", () => {
  it("is the weighted mean, renormalised over what exists, in 0-100", () => {
    expect(compositeScore({ relaxation: 1, theta: 1, faa: 1, betaCalm: 1, smr: 1 })).toBe(100);
    expect(compositeScore({ relaxation: 0, theta: 0, faa: 0, betaCalm: 0, smr: 0 })).toBe(0);
    // only relaxation (0.3) and theta (0.2) present: (0.3*1 + 0.2*0) / 0.5 = 60
    expect(compositeScore({ relaxation: 1, theta: 0, faa: null, betaCalm: null, smr: null })).toBe(60);
    expect(compositeScore({ relaxation: null, theta: null, faa: null, betaCalm: null, smr: null })).toBeNull();
  });
});

describe("biofeedback 8-12", () => {
  it("coherence uses LF share, falls back to RMSSD, and names the level", () => {
    const s = new HrvCoherenceScorer();
    let r = s.update(frame({}, { hrv: { lfMs2: 900, hfMs2: 100 } }));
    for (let i = 0; i < 60; i++) r = s.update(frame({}, { hrv: { lfMs2: 900, hfMs2: 100 } }));
    expect(r.state).toBe("high");
    const f = new HrvCoherenceScorer();
    let q = f.update(frame({}, { hrv: { rmssdMs: 10 } }));
    for (let i = 0; i < 60; i++) q = f.update(frame({}, { hrv: { rmssdMs: 10 } }));
    expect(q.state).toBe("low");
    expect(new HrvCoherenceScorer().update(frame({})).state).toBe("unknown");
  });

  it("pacer completes one cycle per 60/bpm seconds, inhale on the positive half", () => {
    const p = new ResonancePacer(6);
    expect(p.phase(0).cycleSec).toBe(10);
    expect(p.phase(2.5).label).toBe("inhale");
    expect(p.phase(2.5).value).toBeCloseTo(1, 9);
    expect(p.phase(7.5).label).toBe("exhale");
    expect(p.phase(10).value).toBeCloseTo(0, 9);
  });

  it("stress maps LF/HF 0.5-4 to 0-1 and falls back to the EEG ratio", () => {
    const s = new StressScorer();
    let r = s.update(frame({}, { hrv: { lfMs2: 400, hfMs2: 100 } }));
    for (let i = 0; i < 100; i++) r = s.update(frame({}, { hrv: { lfMs2: 400, hfMs2: 100 } }));
    expect(r.value).toBeCloseTo(1, 2);
    expect(r.state).toBe("high");
    const e = new StressScorer();
    expect(e.update(frame({}, { eeg: { stress: 0.5 } })).value).toBe(0);
  });

  it("recovery needs three readings and then scores against the recent range", () => {
    const s = new RecoveryScorer();
    expect(s.update(frame({}, { hrv: { rmssdMs: 30 } })).value).toBeNull();
    s.update(frame({}, { hrv: { rmssdMs: 50 } }));
    s.update(frame({}, { hrv: { rmssdMs: 40 } }));
    const hi = s.update(frame({}, { hrv: { rmssdMs: 60 } }));
    expect(hi.value).toBeGreaterThan(40);
    expect(hi.score).toBeLessThanOrEqual(1);
  });

  it("vagal share is HF over LF+HF", () => {
    const s = new VagalShareScorer();
    let r = s.update(frame({}, { hrv: { lfMs2: 100, hfMs2: 300 } }));
    for (let i = 0; i < 80; i++) r = s.update(frame({}, { hrv: { lfMs2: 100, hfMs2: 300 } }));
    expect(r.value).toBeCloseTo(0.75, 2);
  });
});

describe("protocol 13: gate", () => {
  it("closes on motion, jaw or blink", () => {
    expect(gate(frame({}))).toBe(false);
    expect(gate(frame({}, { motionArtifact: true }))).toBe(true);
    expect(gate(frame({}, { artifact: { jaw: true } }))).toBe(true);
    expect(gate(frame({}, { artifact: { blink: true } }))).toBe(true);
  });
});

describe("ProtocolEngine", () => {
  it("runs requested scorers, computes the composite from the others, and rejects unknown ids", () => {
    const eng = new ProtocolEngine(["alpha_theta", "composite", "hrv_coherence", "resonance_pacer", "motion_gate"]);
    let out = eng.update(frame(all4({ theta: 2, alpha: 1, beta: 3 }), { eeg: { relaxation: 1 }, hrv: { lfMs2: 3, hfMs2: 1 } }));
    for (let i = 0; i < 100; i++) out = eng.update(frame(all4({ theta: 2, alpha: 1, beta: 3 }), { eeg: { relaxation: 1 }, hrv: { lfMs2: 3, hfMs2: 1 } }));
    expect(Object.keys(out.readings).sort()).toEqual(["alpha_theta", "hrv_coherence"]);
    expect(out.composite).not.toBeNull();
    expect(out.readings.alpha_theta.state).toBe("theta");
    expect(() => new ProtocolEngine(["nope"])).toThrow(/unknown protocol/);
  });

  it("a gated frame is reported as gated on the output", () => {
    const eng = new ProtocolEngine(["alpha_theta"]);
    expect(eng.update(frame(all4({ theta: 1, alpha: 1 }), { artifact: { jaw: true } })).gated).toBe(true);
  });
});

describe("adaptive threshold (at.js loop)", () => {
  const spec = PROTOCOL_BY_ID.beta_suppression.threshold!; // 0..1, default 0.5
  const T = 4;

  it("sets the start threshold from the baseline mean, 5% on the hard side", () => {
    const up = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[1], T);
    let done = false;
    for (let i = 0; i < BASELINE_SECS * T; i++) done = up.addBaseline(0.6);
    expect(done).toBe(true);
    expect(up.threshold).toBeCloseTo(0.57, 9);
    const down = new AdaptiveThreshold(spec, "down", SPEED_PRESETS[1], T);
    for (let i = 0; i < BASELINE_SECS * T; i++) down.addBaseline(0.4);
    expect(down.threshold).toBeCloseTo(0.42, 9);
    expect(up.baselineProgress).toBe(1);
  });

  it("ignores gated baseline ticks, so an artifact minute is not a baseline", () => {
    const a = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[1], T);
    for (let i = 0; i < 10 * T; i++) a.addBaseline(0.9, true);
    expect(a.baselineProgress).toBe(0);
  });

  it("raises the threshold after a block above it and lowers it after a block below", () => {
    const a = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[1], T); // 10 s blocks, up at > 75 %
    for (let i = 0; i < 10 * T; i++) a.tick(0.9);
    expect(a.threshold).toBeCloseTo(0.55, 9); // 0.5 + 0.05 * range 1
    for (let i = 0; i < 10 * T; i++) a.tick(0.1);
    expect(a.threshold).toBeCloseTo(0.5, 9);
    // 60 % above: inside the dead band for Standard (40 %..75 %), unchanged
    for (let i = 0; i < 10 * T; i++) a.tick(i % 10 < 6 ? 0.9 : 0.1);
    expect(a.threshold).toBeCloseTo(0.5, 9);
  });

  it("direction 'down' rewards below the threshold and makes it harder by lowering it", () => {
    const a = new AdaptiveThreshold(spec, "down", SPEED_PRESETS[2], T); // 5 s, up at > 90 %
    for (let i = 0; i < 5 * T; i++) expect(a.tick(0.1).reward).toBe(true);
    expect(a.threshold).toBeCloseTo(0.45, 9);
  });

  it("gated ticks do not count toward a block and are never rewarded", () => {
    const a = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[2], T);
    for (let i = 0; i < 100; i++) expect(a.tick(0.99, true)).toEqual({ reward: false, counted: false });
    expect(a.threshold).toBe(0.5);
    expect(a.tick(null)).toEqual({ reward: false, counted: false });
  });

  it("never leaves the protocol's range", () => {
    const a = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[3], T);
    for (let i = 0; i < 2000; i++) a.tick(2);
    expect(a.threshold).toBeLessThanOrEqual(spec.max);
    const b = new AdaptiveThreshold(spec, "up", SPEED_PRESETS[3], T);
    for (let i = 0; i < 2000; i++) b.tick(-2);
    expect(b.threshold).toBeGreaterThanOrEqual(spec.min);
  });
});
