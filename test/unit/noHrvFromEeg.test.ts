// @vitest-environment node
// Decision 0059/0061: HRV needs beat-to-beat (RR) intervals from a heart sensor. The reference source is the WHOOP
// strap's RR intervals in NOOP, read in Rust (noop_rr.rs). Nothing in the console's neuro code may compute HRV from
// EEG, ever: brainwaves carry no heartbeat timing, so any "HRV" from them would be invented.
// ONE approved exception (Taisun, 2026-12-09, N3, mock-picker 03): the Muse 2's forehead PPG is a real heart sensor,
// its beats give real (noisier) intervals, and Feedback · Heart / Breath need HRV from it while the strap is elsewhere.
// So bio/biosense.ts and bio/bioMetric.ts, and only those two, may compute HRV, only from PPG beats, and every value
// they produce is labelled "estimate" in the UI. The second test below pins that: both files must say "estimate" and
// "PPG", and may import nothing that reads EEG. Everything else under src-console/neuro is scanned for an HRV
// statistic or an hrv value assigned from a calculation.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const NEURO = join(__dirname, "../../src-console/neuro");
// Decision 0061: session HRV is computed in Rust (noop_rr.rs) from the WHOOP strap's RR intervals only; the
// console may show it (a field named rmssdMs) but never compute any HRV statistic.
// Blocked: any assignment to an hrv/rmssd/sdnn/pnn50 name (with or without a type annotation, arrow functions
// included), a function of that name, or an object property set from a calculation. Allowed: a typed field
// such as `rmssdMs: number | null`, and words in strings such as "(RMSSD)".
export const HRV_CALCULATION = new RegExp([
  "successive differences",
  "\\b(?:rmssd|sdnn|pnn50|hrv)\\w*\\s*(?::[^=;{,)]*)?=(?![=>])",
  "function\\s+(?:rmssd|sdnn|pnn50|hrv)",
  "\\b(?:rmssd|sdnn|pnn50|hrv)\\w*\\s*:\\s*(?:-?\\d|Math\\.|[A-Za-z_][\\w.]*\\()",
].join("|"), "i");

/** Taisun 2026-12-09 (N3, mock-picker 03, approved): Muse forehead PPG is the default heart source in Feedback and its
 *  HRV is shown labelled "estimate". These two files, and only these, may compute it, and only from PPG beats: each must
 *  call itself an estimate and import nothing but each other and the adopted protocol scorers (no EEG module).
 *  The strap's RR intervals in Rust (noop_rr.rs) stay the HRV reference; EEG-derived HRV stays blocked everywhere. */
const PPG_ESTIMATE = new Map([
  ["bio/biosense.ts", new Set<string>()],
  ["bio/bioMetric.ts", new Set(["./biosense", "../adopt/neuroProtocols"])],
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

describe("decision 0059: no HRV from EEG or heart-rate estimates", () => {
  it("no neuro module computes HRV", () => {
    const files = sources(NEURO);
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const rel = relative(NEURO, f).split(sep).join("/");
      if (PPG_ESTIMATE.has(rel)) continue;
      expect(readFileSync(f, "utf8"), f).not.toMatch(HRV_CALCULATION);
    }
  });

  it("the PPG HRV estimate (N3) stays in its two files, says it is an estimate and reads no EEG", () => {
    for (const [rel, allowed] of PPG_ESTIMATE) {
      const text = readFileSync(join(NEURO, rel), "utf8");
      expect(text, rel).toMatch(/estimate/i);
      expect(text, rel).toMatch(/PPG/);
      const imports = [...text.matchAll(/^import[^;]*from\s+"([^"]+)"/gm)].map((m) => m[1]);
      for (const i of imports) expect(allowed.has(i), `${rel} imports ${i}`).toBe(true);
      expect(text, rel).not.toMatch(/\b(?:eeg|bandFeatures|TP9|AF7|AF8|TP10)\b/i);
    }
  });

  it("the check catches a real calculation (fail-before proof)", () => {
    expect("export const hrv = Math.sqrt(mean(diffs));").toMatch(HRV_CALCULATION);
    expect("const rmssd = 42;").toMatch(HRV_CALCULATION);
    expect('hrv: { state: "not_available", detail: NO_HRV }').not.toMatch(HRV_CALCULATION);
    expect("rmssdMs: number | null").not.toMatch(HRV_CALCULATION);
    expect('detail: "Per session, from the beat-to-beat intervals (RMSSD)."').not.toMatch(HRV_CALCULATION);
    expect("hrv: haveRr ? { state: \"available\" } : null").not.toMatch(HRV_CALCULATION);
    // The cases the 0061 security review showed the first narrowed pattern missed.
    for (const bad of ["const rmssdMs = sqrt(mean(d2));", "const rmssd: number = Math.sqrt(x);", "const rmssdOf = (rr) => Math.sqrt(1);", "function rmssd(rr){ return 1; }", "const hrv = rr.reduce((a, b) => a + b) / n;", "const sdnn = std(x)", "let rmssdMs = Math.sqrt(m)", "out.hrv = compute(rr)"]) {
      expect(bad, bad).toMatch(HRV_CALCULATION);
    }
  });
});
