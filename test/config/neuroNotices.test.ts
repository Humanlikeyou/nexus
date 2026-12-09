import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// N3: the neuro third-party notices and licence copies ship in the bundle (Resources/third-party/neuro/),
// and every ported file points at them. The NOOP notices are separate and untouched.
const root = resolve(__dirname, "../..");
const DIR = "src-tauri/resources/third-party/neuro";
const FILES = ["NOTICES.md", "LICENSE-muse-rs", "LICENSE-meditations", "LICENSE-fooof", "LICENSE-ruv-neural"] as const;
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("neuro third-party notices", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json")) as { bundle: { resources?: Record<string, string> } };

  it.each(FILES)("%s is committed and mapped into the bundle", (f) => {
    expect(existsSync(join(root, DIR, f))).toBe(true);
    expect(conf.bundle.resources?.[`resources/third-party/neuro/${f}`]).toBe(`third-party/neuro/${f}`);
  });

  it("the licence copies are the right licences and holders", () => {
    expect(read(`${DIR}/LICENSE-muse-rs`)).toMatch(/Copyright 2026, Eugene Hauptmann[\s\S]*Apache License/);
    expect(read(`${DIR}/LICENSE-fooof`)).toMatch(/Apache License[\s\S]*Copyright 2017 Voytek Lab/);
    expect(read(`${DIR}/LICENSE-meditations`)).toContain("Version 2.0, January 2004");
    expect(read(`${DIR}/LICENSE-ruv-neural`)).toMatch(/MIT License\s+Copyright \(c\) 2024 rUv/);
  });

  it("NOTICES names every source, the fooof citation, Tone.js as unused and the synthesised birds", () => {
    const n = read(`${DIR}/NOTICES.md`);
    for (const s of ["eugenehp/muse-rs", "36f4f75", "meditations", "508f729", "fooof", "d2cdf02", "ruv-neural", "1cd66b0", "doi:10.1038/s41593-020-00744-x", "Tone.js", "neuroscope", "synthesised chirps"]) expect(n, s).toContain(s);
  });

  it("each ported file keeps its attribution header", () => {
    expect(read("src-tauri/src/commands/muse_classic.rs")).toMatch(/muse-rs[\s\S]*Apache-2\.0[\s\S]*Eugene[\s/!]+Hauptmann/);
    expect(read("src-console/neuro/bio/biosense.ts")).toMatch(/ruv-neural[\s\S]*MIT[\s\S]*rUv/);
    expect(read("src-console/neuro/adopt/neuroProtocols.ts")).toMatch(/meditations[\s\S]*Apache/);
    expect(read("src-console/neuro/adopt/fooofLite.ts")).toMatch(/fooof[\s\S]*Apache/);
  });
});
