import { describe, expect, it } from "vitest";
import { PROTOCOLS } from "./adopt/neuroProtocols";
import { brainMetricFor, DEFAULT_FEEDBACK_PREFS, FEEDBACK_PROTOCOLS, migrateFeedbackPrefs, protocolsFor } from "./feedbackProtocols";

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
