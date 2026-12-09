import { describe, expect, it } from "vitest";
import { ARTIFACT_CONFIG, createArtifactMonitor, qualityChip, QUIET_QUALITY } from "./signalQuality";
import { synth } from "./adopt/testkit/synthEeg";

describe("signal quality monitor", () => {
  it("aligns separately arriving channel packets and counts a jaw clench", () => {
    const m = createArtifactMonitor();
    const eeg = synth({ seconds: 10, jaw: [[5, 0.8, 40]] });
    const col = (c: "TP9" | "AF7" | "AF8" | "TP10") => eeg.map((s) => s[c]);
    const chans = { TP9: col("TP9"), AF7: col("AF7"), AF8: col("AF8"), TP10: col("TP10") };
    for (let i = 0; i < eeg.length; i += 12) for (const c of ["TP9", "AF7", "AF8", "TP10"] as const) m.push(c, chans[c].slice(i, i + 12));
    const q = m.read();
    expect(q.seconds).toBeCloseTo(10, 0);
    expect(q.jawEvents).toBe(1);
    expect(q.jawTotal).toBe(1);
  });
  it("one stopped channel never makes the queues grow without limit", () => {
    const m = createArtifactMonitor();
    for (let i = 0; i < 100; i++) m.push("AF7", new Array(12).fill(0));
    expect(m.read().seconds).toBe(0);
  });
  it("the chip only warns when feedback is paused", () => {
    expect(qualityChip(QUIET_QUALITY, false).text).toBe("Signal clean");
    expect(qualityChip({ ...QUIET_QUALITY, jaw: true }, false)).toMatchObject({ tone: "warn", text: "Jaw clench detected · feedback paused" });
    expect(qualityChip(QUIET_QUALITY, true).tone).toBe("warn");
    expect(qualityChip({ ...QUIET_QUALITY, blink: true }, false).tone).toBe("good");
  });
  it("keeps the synthetic-tuned thresholds in one config", () => {
    expect(ARTIFACT_CONFIG.fs).toBe(256);
    expect(ARTIFACT_CONFIG.jaw.holdMs).toBeGreaterThan(0);
  });
});
