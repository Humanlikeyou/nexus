import { describe, expect, it } from "vitest";
import { PROTOCOLS } from "./adopt/neuroProtocols";
import type { NfFrame } from "./adopt/neuroProtocols";
import { BrainMetric, brainMetricFor, CalmComposite, DEFAULT_FEEDBACK_PREFS, FEEDBACK_PROTOCOLS, migrateFeedbackPrefs, protocolsFor } from "./feedbackProtocols";

describe("Feedback protocol pickers", () => {
  it("lists the 7 brain protocols and splits the 5 heart ones between Heart and Breath; optical and the gate are hidden", () => {
    expect(protocolsFor("brain").map((p) => p.id)).toEqual(["alpha_theta", "faa", "beta_suppression", "frontal_theta", "composite", "smr", "gamma_proxy"]);
    expect(protocolsFor("heart").map((p) => p.id)).toEqual(["hrv_coherence", "stress_index", "recovery_score"]);
    expect(protocolsFor("breath").map((p) => p.id)).toEqual(["resonance_pacer", "cardiac_coherence_ratio"]);
    const ids = FEEDBACK_PROTOCOLS.map((p) => p.id);
    for (const hidden of ["motion_gate", "frontal_oxygenation", "optical_asymmetry"]) expect(ids).not.toContain(hidden);
    // Every listed id is in the ported catalogue, on the matching tile, and experimental ones are tagged.
    for (const p of FEEDBACK_PROTOCOLS) {
      const def = PROTOCOLS.find((d) => d.id === p.id)!;
      expect(def.tile).toBe(p.follow === "brain" ? "neurofeedback" : "biofeedback");
      if (def.status === "experimental") expect(p.experimental).toBe(true);
    }
    expect(protocolsFor("brain").filter((p) => p.experimental).map((p) => p.id)).toEqual(["smr", "gamma_proxy"]);
  });
  it("migrates saved choices from the old two modes gracefully", () => {
    expect(migrateFeedbackPrefs(null)).toEqual(DEFAULT_FEEDBACK_PREFS);
    expect(migrateFeedbackPrefs("neuro").follow).toBe("brain");
    expect(migrateFeedbackPrefs(JSON.stringify("bio")).follow).toBe("heart");
    expect(migrateFeedbackPrefs({ follow: "body" }).follow).toBe("heart");
    expect(migrateFeedbackPrefs("{broken").follow).toBe("brain");
    const p = migrateFeedbackPrefs(JSON.stringify({ follow: "breath", brain: { deep: "faa", focus: "hrv_coherence" }, heart: "resonance_pacer", breath: "cardiac_coherence_ratio" }));
    expect(p).toEqual({ follow: "breath", brain: { deep: "faa" }, heart: "hrv_coherence", breath: "cardiac_coherence_ratio" });
    expect(brainMetricFor(p, "deep")).toBe("faa");
    expect(brainMetricFor(p, "settle")).toBe("composite");
  });
});

/** Relative band powers on every channel from absolute ones (what the headset pipeline hands the engine). */
type Abs = { delta: number; theta: number; alpha: number; beta: number; gamma: number; smr: number };
const BASE: Abs = { delta: 10, theta: 6, alpha: 8, beta: 5, gamma: 1, smr: 1.5 };
function frame(t: number, abs: Abs, jitter = 0): NfFrame {
  const bands: NfFrame["bands"] = {};
  (["TP9", "AF7", "AF8", "TP10"] as const).forEach((c, i) => {
    const a = { ...abs, alpha: abs.alpha * (1 + jitter * Math.sin(t * 1.7 + i)), beta: abs.beta * (1 + jitter * Math.cos(t * 1.3 + i)) };
    const total = a.delta + a.theta + a.alpha + a.beta + a.gamma; // smr is a slice of beta, not added twice
    bands[c] = { delta: a.delta / total, theta: a.theta / total, alpha: a.alpha / total, beta: a.beta / total, gamma: a.gamma / total, smr: a.smr / total };
  });
  return { tSec: t, bands, motionArtifact: false, artifact: { blink: false, jaw: false } };
}
/** A frozen baseline on BASE (with a little natural wobble), then a few seconds of `after`: the settled score. */
function overallCalm(after: Abs): { before: number; after: number } {
  const m = new BrainMetric("composite");
  let t = 0, s: number | null = null;
  for (; t < 60; t++) { s = m.update(frame(t / 2, BASE, 0.03)).score; m.addBaseline(s); }
  m.finishBaseline();
  const before = s!;
  for (let i = 0; i < 20; i++, t++) s = m.update(frame(t / 2, after)).score;
  return { before, after: s! };
}

describe("Overall calm (N3 fixes): each part against its own frozen baseline, then averaged", () => {
  it("a pure alpha increase raises the score (it used to fall: relative theta and SMR drop as alpha takes the spectrum)", () => {
    const r = overallCalm({ ...BASE, alpha: BASE.alpha * 1.6 });
    expect(r.after).toBeGreaterThan(r.before);
    expect(r.after).toBeGreaterThan(0.55);
  });
  it("a pure beta increase lowers it", () => {
    const r = overallCalm({ ...BASE, beta: BASE.beta * 1.6 });
    expect(r.after).toBeLessThan(r.before);
    expect(r.after).toBeLessThan(0.45);
  });
  it("a pure alpha change leaves theta, beta and SMR (shares of non-alpha power) exactly where they were", () => {
    const a = CalmComposite.components(frame(0, BASE)), b = CalmComposite.components(frame(0, { ...BASE, alpha: BASE.alpha * 2 }));
    for (const k of ["theta", "betaCalm", "smr", "faa"] as const) expect(b[k]).toBeCloseTo(a[k]!, 9);
    expect(b.relaxation!).toBeGreaterThan(a.relaxation!);
  });
  it("the baseline stays frozen: holding the new state does not drift back to the middle", () => {
    const m = new BrainMetric("composite");
    for (let t = 0; t < 60; t++) m.addBaseline(m.update(frame(t / 2, BASE, 0.03)).score);
    m.finishBaseline();
    const up = { ...BASE, alpha: BASE.alpha * 1.6 };
    let early = 0, late = 0;
    for (let i = 0; i < 400; i++) { const s = m.update(frame(30 + i / 2, up)).score!; if (i === 20) early = s; late = s; }
    expect(late).toBeCloseTo(early, 2);
  });
  it("gated ticks (jaw) neither move it nor teach the baseline", () => {
    const c = new CalmComposite();
    for (let t = 0; t < 40; t++) c.update(frame(t / 2, BASE, 0.03));
    const before = c.update(frame(20, BASE));
    const jaw = { ...frame(21, { ...BASE, beta: BASE.beta * 3 }), artifact: { blink: false, jaw: true } };
    expect(c.update(jaw)).toBeCloseTo(before!, 9);
  });
});
