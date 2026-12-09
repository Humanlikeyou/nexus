import { describe, expect, it } from "vitest";
import type { CalibrationReport, SessionDetail } from "../bindings.gen";
import type { RecordedSession } from "../types";
import type { BioRecord } from "./bio/engine";
import { alphaPeakSeries, calmBirdsSeries, cleanSeries, inWindow, ppgHeartSeries, trend } from "./progressSeries";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const report = (at: string, closed: { hz: number | null; clear?: boolean }, open: { hz: number | null; clear?: boolean } = { hz: null }): CalibrationReport => ({
  id: at, createdAt: at, kind: "pre_meditation", source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [
    { condition: "eyes_open", plannedSecs: 60, recordedSecs: 60, epochsTotal: 1, epochsAccepted: 1, rejected: {}, channelQuality: {}, features: { relBands: {}, alphaPeakHz: open.hz, alphaPeakEpochs: 1, variability: null, ...(open.clear == null ? {} : { alphaPeakClear: open.clear }) } },
    { condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 1, epochsAccepted: 1, rejected: {}, channelQuality: {}, features: { relBands: {}, alphaPeakHz: closed.hz, alphaPeakEpochs: 1, variability: null, ...(closed.clear == null ? {} : { alphaPeakClear: closed.clear }) } },
  ],
});
const detail = (o: Partial<SessionDetail>): SessionDetail => ({ protocol_name: null, follow: "brain", birds: null, calm_seconds: null, clean_pct: null, trained_seconds: null, held_seconds: {}, artifact_events: {}, relaxation_baseline: null, alpha_eyes_closed_ratio: null, score_kind: "calm", score: [], in_target: [], timeline_secs: 0, ...o });
const session = (start: string, d: Partial<SessionDetail> | null): RecordedSession => ({ id: start, device_type: "muse", start, end: start, duration_secs: 600, data_points: 1, summary: {}, detail: d ? detail(d) : null });
const bio = (at: string, o: Partial<BioRecord>): BioRecord => ({ id: at, mode: "heart", scape: "rain", at, minutes: 10, seconds: 600, hrStart: null, hrEnd: null, goalHr: null, goodPct: null, birds: 0, breaths: 0, note: "", sessionId: null, ...o });

describe("Progress aggregations (N5)", () => {
  it("the window is the last 7, 30 or 90 days, inclusive, never the future", () => {
    expect(inWindow(Date.parse(daysAgo(7)), NOW, 7)).toBe(true);
    expect(inWindow(Date.parse(daysAgo(7.01)), NOW, 7)).toBe(false);
    expect(inWindow(NOW + 1, NOW, 90)).toBe(false);
  });
  it("alpha peak: clear fits only, eyes closed first, oldest to newest, inside the window", () => {
    const pts = alphaPeakSeries([
      report(daysAgo(2), { hz: 10.4, clear: true }),
      report(daysAgo(5), { hz: 9.8, clear: false }, { hz: 10.1, clear: true }), // closed not clear: eyes open's clear peak
      report(daysAgo(6), { hz: 11, clear: false }),                              // nothing clear: left out
      report(daysAgo(8), { hz: 10.0 }),                                          // pre-N4: no flag, left out
      report(daysAgo(40), { hz: 9.5, clear: true }),                             // outside 30 days
    ], NOW, 30);
    expect(pts.map((p) => p.value)).toEqual([10.1, 10.4]);
    expect(alphaPeakSeries([report(daysAgo(40), { hz: 9.5, clear: true })], NOW, 90)).toHaveLength(1);
  });
  it("calm time and birds per session from Brain summaries and Heart / Breath records; older records keep their birds", () => {
    const pts = calmBirdsSeries(
      [session(daysAgo(1), { calm_seconds: 312, birds: 4 }), session(daysAgo(3), null), session(daysAgo(4), { calm_seconds: null, birds: null })],
      [bio(daysAgo(2), { calmSeconds: 120, birds: 2 }), bio(daysAgo(6), { birds: 3 }), bio(daysAgo(20), { calmSeconds: 60, birds: 1 })],
      NOW, 7);
    expect(pts.map((p) => [p.calmMin, p.birds])).toEqual([[null, 3], [2, 2], [5.2, 4]]);
  });
  it("clean-time % only where a session saved it", () => {
    const pts = cleanSeries([session(daysAgo(1), { clean_pct: 93.4 }), session(daysAgo(2), { clean_pct: null }), session(daysAgo(3), null), session(daysAgo(29), { clean_pct: 80 })], NOW, 30);
    expect(pts.map((p) => p.value)).toEqual([80, 93.4]);
  });
  it("HRV RMSSD and coherence come only from saved PPG estimates (Heart / Breath), each on its own", () => {
    const s = ppgHeartSeries([bio(daysAgo(1), { ppgEstimate: { rmssdMs: 48, coherence: 0.62 } }), bio(daysAgo(2), { ppgEstimate: { rmssdMs: null, coherence: 0.4 } }), bio(daysAgo(3), {})], NOW, 7);
    expect(s.rmssdMs.map((p) => p.value)).toEqual([48]);
    expect(s.coherence.map((p) => p.value)).toEqual([0.4, 0.62]);
  });
  it("trend: latest value and change since the first; no change from one point; nothing from none", () => {
    expect(trend([{ at: 1, value: 10 }, { at: 2, value: 10.4 }])).toEqual({ latest: 10.4, change: expect.closeTo(0.4, 9), n: 2 });
    expect(trend([{ at: 1, value: 10 }])).toEqual({ latest: 10, change: null, n: 1 });
    expect(trend([])).toEqual({ latest: null, change: null, n: 0 });
  });
});
