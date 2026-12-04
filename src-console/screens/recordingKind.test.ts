import { describe, expect, it } from "vitest";
import { kindOf } from "./RecordingsPanels";

describe("Neuro history kind of session (mock-up 17)", () => {
  const hemi = new Set(["h1"]);
  it("Hemi-Sync when linked to a track, Training when a protocol ran, else a plain recording", () => {
    expect(kindOf({ id: "h1", protocol: "Calm & Relax" }, hemi)).toBe("hemisync");
    expect(kindOf({ id: "t1", protocol: "Calm & Relax" }, hemi)).toBe("training");
    expect(kindOf({ id: "r1", protocol: null }, hemi)).toBe("recording");
  });
});
