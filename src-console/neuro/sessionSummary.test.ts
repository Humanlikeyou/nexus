import { describe, expect, it } from "vitest";
import type { CalibrationReport, SessionDetail } from "../bindings.gen";
import type { BioRecord } from "./bio/engine";
import type { RecordingListItem } from "./recordings";
import { calibrationFor, calmZones, cardFacts, MODE_LABEL, sessionCard, sparkPath } from "./sessionSummary";

const item = (o: Partial<RecordingListItem> = {}): RecordingListItem => ({
  id: "s1", sessionId: "s1", replayFile: "eeg_x.ndjson", startedAt: "2026-12-08T12:40:00.000Z", durationSecs: 1140, protocol: null,
  channels: ["TP9", "AF7", "AF8", "TP10"], aux: null, hasHeart: false, hasMotion: false, avgFocus: 58, avgCalm: 71, timeInTarget: 64, calmPct: null,
  raw: "available", retention: "kept", ...o,
});
const detail = (o: Partial<SessionDetail> = {}): SessionDetail => ({
  protocol_name: "Overall calm", follow: "brain", birds: 3, calm_seconds: 135, clean_pct: 91.5, trained_seconds: 900,
  held_seconds: { blink: 4.5, jaw: 1, movement: 0 }, artifact_events: { jaw: 2, blink: 7, movement: 1 },
  relaxation_baseline: 48.5, alpha_eyes_closed_ratio: 1.9, score_kind: "protocol", score: [40, 50, null, 70], in_target: [0, 0.6, null, 1], timeline_secs: 900, ...o,
});
const bio = (o: Partial<BioRecord>): BioRecord => ({ id: "b", mode: "heart", scape: "rain", at: "", minutes: 10, seconds: 600, hrStart: null, hrEnd: null, goalHr: null, goodPct: null, birds: 0, breaths: 0, note: "", sessionId: "s1", ...o });

describe("Sessions rail card mapping (N4)", () => {
  it("a Feedback · Brain session: protocol, birds, calm time, clean %, score and artifact events", () => {
    const c = sessionCard(item(), { detail: detail() }, null, null);
    expect(c).toMatchObject({ mode: "brain", modeLabel: "Feedback · Brain", protocolName: "Overall calm", birds: 3, calmSeconds: 135, cleanPct: 91.5, scoreKind: "protocol", avgScore: 53 });
    expect(c.artifacts).toEqual({ jaw: 2, blink: 7, motion: 1, unit: "events" });
    expect(cardFacts(c)).toEqual(["3 birds", "2 min 15 s calm", "92% clean"]);
  });
  it("an N3 session without event counts falls back to seconds held", () => {
    expect(sessionCard(item(), { detail: detail({ artifact_events: {} }) }, null, null).artifacts).toEqual({ jaw: 1, blink: 4.5, motion: 0, unit: "seconds held" });
  });
  it("Heart / Breath: protocol, birds, calm time and the PPG HRV estimate; no clean % or score timeline", () => {
    const c = sessionCard(item(), null, bio({ mode: "breath", protocol: "resonance_pacer", birds: 2, calmSeconds: 300, ppgEstimate: { rmssdMs: 48, coherence: 0.62 } }), null);
    expect(c).toMatchObject({ mode: "breath", modeLabel: "Feedback · Breath", protocolName: "Resonance pacer", birds: 2, calmSeconds: 300, cleanPct: null, scoreKind: null });
    expect(c.ppg).toEqual({ rmssdMs: 48, coherence: 0.62 });
    expect(cardFacts(c)).toEqual(["2 birds", "5 min 0 s calm"]);
  });
  it("older records map with only what they have: Body / stillness, a heart-rate goal, resonance", () => {
    const body = sessionCard(item(), null, bio({ mode: "body", birds: 2, goodPct: 72 }), null);
    expect(body).toMatchObject({ mode: "body", modeLabel: "Feedback · Body (older)", protocolName: "Stillness", calmSeconds: null, ppg: null, goodPct: 72 });
    const goal = sessionCard(item(), null, bio({ mode: "heart", goalHr: 78, hrStart: 84, hrEnd: 71, birds: 3 }), null);
    expect(goal).toMatchObject({ mode: "heart", protocolName: "Heart-rate goal", goalHr: 78, hrStart: 84, hrEnd: 71, calmSeconds: null, ppg: null });
    const res = sessionCard(item(), null, bio({ mode: "resonance" as BioRecord["mode"], birds: 0 }), null);
    expect(res.modeLabel).toBe(MODE_LABEL.resonance);
    expect(cardFacts(res)).toEqual(["0 birds"]);
  });
  it("an old training session (protocol, no saved detail) is Brain; a plain recording is Just record; Hemi-Sync wins", () => {
    expect(sessionCard(item({ protocol: "Calm & Relax" }), { detail: null }, null, null)).toMatchObject({ mode: "brain", protocolName: "Calm & Relax", avgScore: 71, birds: null, score: [] });
    const raw = sessionCard(item({ avgCalm: null }), {}, null, null);
    expect(raw).toMatchObject({ mode: "record", modeLabel: "Just record", protocolName: null, avgScore: null, artifacts: null });
    expect(cardFacts(raw)).toEqual([]);
    expect(sessionCard(item(), { detail: detail() }, null, { title: "Freedom" })).toMatchObject({ mode: "hemisync", protocolName: "Freedom" });
  });
  it("the sparkline breaks at gaps and needs two points; calm zones are runs at least half in target", () => {
    expect(sparkPath([40, 50, null, 70, 80], 40, 10)).toBe("M0.0 6.0L10.0 5.0M30.0 3.0L40.0 2.0");
    expect(sparkPath([40], 40, 10)).toBe("");
    expect(sparkPath([], 40, 10)).toBe("");
    expect(calmZones([0, 0.6, 0.7, null, 1, 0.2, 0.9])).toEqual([[1, 2], [4, 4], [6, 6]]);
  });
});

describe("the calibration that belongs to a session", () => {
  const report = (createdAt: string, clear: boolean | null, kind = "pre_meditation"): CalibrationReport => ({
    id: createdAt, createdAt, kind, source: "live", method: { version: "calibration-v1", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
    conditions: [
      { condition: "eyes_open", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 28, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 21 }, alphaPeakHz: null, alphaPeakEpochs: 0, variability: null } },
      { condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 27, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 41 }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, variability: null, ...(clear == null ? {} : { alphaPeakClear: clear }) } },
    ],
  });
  const start = "2026-12-08T12:40:00.000Z";
  it("picks the newest pre-session recording within 30 minutes before the start", () => {
    const c = calibrationFor(start, [report("2026-12-08T11:00:00.000Z", true), report("2026-12-08T12:36:00.000Z", true), report("2026-12-08T12:38:00.000Z", true, "post_session")]);
    expect(c).toMatchObject({ at: "2026-12-08T12:36:00.000Z", alphaOpen: 21, alphaClosed: 41, alphaPeakHz: 10.2, epochs: 55 });
  });
  it("shows the alpha peak only when it is a clear fit (older reports have no flag)", () => {
    expect(calibrationFor(start, [report("2026-12-08T12:36:00.000Z", false)])!.alphaPeakHz).toBeNull();
    expect(calibrationFor(start, [report("2026-12-08T12:36:00.000Z", null)])!.alphaPeakHz).toBeNull();
  });
  it("none when nothing was recorded close before", () => {
    expect(calibrationFor(start, [report("2026-12-08T11:00:00.000Z", true)])).toBeNull();
    expect(calibrationFor("not a date", [])).toBeNull();
  });
});
