import { describe, expect, it } from "vitest";
import { alpha, arcStrip, buildBuffers, dashSegments, extrudedBar, mix } from "./prims";
import { parseCssColor } from "./theme";
import { buildReadinessPrims } from "./ReadinessGfx";
import type { Theme } from "./theme";

const T: Theme = { accent: [0, 1, 0, 1], copper: [1, 0.5, 0, 1], label: [0, 0, 0, 1], label2: [0.3, 0.3, 0.3, 1], label3: [0.6, 0.6, 0.6, 1], sep: [0, 0, 0, 0.1], bg: [1, 1, 1, 1], deep: [0, 1, 0, 1], rem: [0, 1, 0, 0.5], light: [0, 1, 0, 0.25], dark: false };

describe("primitives", () => {
  it("a rect is two triangles with rgba per vertex", () => {
    const b = buildBuffers([{ k: "rect", x: 0, y: 0, w: 10, h: 5, c: [1, 0, 0, 1], c1: [0, 0, 1, 1] }]);
    expect(b.vertices).toBe(6); expect(b.col).toHaveLength(24); expect(b.pos).toHaveLength(18);
    expect(Array.from(b.col.slice(4, 8))).toEqual([0, 0, 1, 1]);
  });
  it("skips empty rects", () => expect(buildBuffers([{ k: "rect", x: 0, y: 0, w: 0, h: 5, c: [1, 1, 1, 1] }]).vertices).toBe(0));
  it("dash pattern splits a line into on pieces", () => {
    const segs = dashSegments([[0, 0], [20, 0]], 5, 5);
    expect(segs.map((s) => [s[0][0], s[s.length - 1][0]])).toEqual([[0, 5], [10, 15]]);
  });
  it("arc strips cover the sweep", () => expect(arcStrip(0, 0, 8, 10, 0, Math.PI, 10)).toHaveLength(10 * 12));
  it("an extruded bar is side, top, front", () => expect(extrudedBar(0, 10, 5, 50, 3, [1, 1, 1, 1], [1, 1, 1, 1], [0, 0, 0, 1]).map((p) => p.k)).toEqual(["poly", "poly", "rect"]));
  it("alpha and mix", () => { expect(alpha([1, 1, 1, 0.5], 0.5)[3]).toBe(0.25); expect(mix([0, 0, 0, 1], [1, 1, 1, 1], 0.5)).toEqual([0.5, 0.5, 0.5, 1]); });
  it("parses the colour formats the browser returns", () => {
    expect(parseCssColor("#0e7a5f")).toEqual([14 / 255, 122 / 255, 95 / 255, 1]);
    expect(parseCssColor("rgba(60, 60, 67, 0.18)")?.[3]).toBeCloseTo(0.18);
    expect(parseCssColor("color(srgb 0.1 0.2 0.3 / 0.5)")).toEqual([0.1, 0.2, 0.3, 0.5]);
    expect(parseCssColor("rgb(255 0 0 / 50%)")).toEqual([1, 0, 0, 0.5]);
    expect(parseCssColor("nonsense")).toBeNull();
  });
});

describe("chart primitives", () => {
  it("readiness: a bar per driver with a reading, none without", () => {
    const tracks = [{ left: 0, width: 100, cy: 10 }, { left: 0, width: 100, cy: 50 }];
    const none = buildReadinessPrims(tracks, [{ z: null, lean: "flat" }, { z: null, lean: "flat" }], null, T).filter((p) => p.k === "dot");
    const some = buildReadinessPrims(tracks, [{ z: 1.3, lean: "up" }, { z: -2, lean: "down" }], 1, T).filter((p) => p.k === "dot");
    expect(none).toHaveLength(0); expect(some).toHaveLength(2);
    expect((some[1] as { x: number }).x).toBeLessThan(50); expect((some[0] as { x: number }).x).toBeGreaterThan(50);
  });
});
