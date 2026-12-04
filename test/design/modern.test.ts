import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Modern pass (decisions 0074, 0075). Read from disk: a .css?raw import is empty under vitest.
const css = fs.readFileSync(path.join(__dirname, "../../src-console/styles/modern.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("styles/modern.css", () => {
  it("is not empty and styles cards, tiles, Smart home devices and the to-do add bar", () => {
    expect(rules.length).toBeGreaterThan(1000);
    for (const sel of ["[data-modern] .ui-card", "[data-modern] .cc-tile", "[data-modern] .smart-home__device[data-on]", "[data-modern] .lists__add", ".crews__runrow", ".v-pair", ".body-today__bar"]) expect(rules).toContain(sel);
  });

  it("never styles Amara's take or Today's one thing, and uses tokens only (no hex colours)", () => {
    expect(rules).not.toMatch(/\.take\b|\.take__|\.t-rec\b|\.t-block\b/);
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("every rule is scoped to data-modern pages, apart from the three new layout classes", () => {
    const selectors = rules.split("}").map((r) => r.split("{")[0].trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(15);
    for (const sel of selectors) {
      if (/^(\.body-today__bar|\.v-pair|\.v-col|\.crews__runrow|\.home__cols|\.home__main|\.voice__pair|@media)/.test(sel)) continue;
      expect(sel).toMatch(/\[data-modern\]/);
    }
  });
});
