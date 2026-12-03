import { describe, expect, it } from "vitest";
import { deltaReach, usualZoneHalf } from "./geometry";

describe("readiness geometry", () => {
  it("caps a bar at 2.5 sd; the usual zone is 1 sd", () => {
    expect(deltaReach(2.5, 100)).toBe(100); expect(deltaReach(-9, 100)).toBe(100); expect(deltaReach(1.25, 100)).toBe(50); expect(usualZoneHalf(100)).toBe(40);
  });
});
