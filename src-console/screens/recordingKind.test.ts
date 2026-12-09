import { describe, expect, it } from "vitest";
import { bioLine, kindOf } from "./RecordingsPanels";

describe("Neuro history kind of session (mock-up 17)", () => {
  const hemi = new Set(["h1"]);
  it("Hemi-Sync when linked to a track, Training when a protocol ran, else a plain recording", () => {
    expect(kindOf({ id: "h1", protocol: "Calm & Relax" }, hemi)).toBe("hemisync");
    expect(kindOf({ id: "t1", protocol: "Calm & Relax" }, hemi)).toBe("training");
    expect(kindOf({ id: "r1", protocol: null }, hemi)).toBe("recording");
    // A replay recording is listed by file name; its Muse session id is what Hemi-Sync linked.
    expect(kindOf({ id: "eeg_20261119_080139", protocol: null, sessionId: "h1" }, hemi)).toBe("hemisync");
    // A biofeedback session (no EEG protocol) is training.
    expect(kindOf({ id: "eeg_x", protocol: null, sessionId: "b1" }, hemi, new Map([["b1", {}]]))).toBe("training");
  });
  it("a biofeedback record reads as one line of what was measured", () => {
    expect(bioLine({ id: "b", mode: "heart", scape: "rain", at: "", minutes: 10, seconds: 600, hrStart: 83, hrEnd: 70, goalHr: 78, goodPct: 84, birds: 4, breaths: 0, note: "", sessionId: "s" }))
      .toBe("Heart · Rain · heart 83 → 70 bpm · goal 78 bpm · 84% at or under the goal · 4 birds");
  });
  it("N3: a Feedback record names its protocol and calm time; the old line still reads for old records", () => {
    expect(bioLine({ id: "b", mode: "heart", scape: "forest", at: "", minutes: 10, seconds: 600, hrStart: 70, hrEnd: 66, goalHr: null, goodPct: 40, birds: 3, breaths: 0, note: "", sessionId: "s", protocol: "hrv_coherence", calmSeconds: 135 }))
      .toBe("Heart · HRV coherence · Forest · 2 min 15 s calm · heart 70 → 66 bpm · 3 birds");
  });
});
