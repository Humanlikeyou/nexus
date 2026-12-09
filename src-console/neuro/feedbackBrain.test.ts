import { beforeEach, describe, expect, it } from "vitest";
import { PROTOCOLS } from "../legacy-core/lib/neurofeedback/protocols";
import type { MuseTelemetry } from "./telemetryStore";
import { BASELINE_TICKS, TrainingSession } from "./training";

const calm = PROTOCOLS.find((p) => p.id === "calm")!;
const CHANNELS = ["TP9", "AF7", "AF8", "TP10"];
const TICK = 500;

/** One second of clean-looking EEG: alpha at the given size over a little beta and noise. */
function wave(alpha: number, phase: number, n = 256) {
  let seed = phase * 7 + 3;
  const noise = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280 - .5; };
  return Array.from({ length: n }, (_, i) => {
    const t = (i + phase * 128) / 256;
    return alpha * Math.sin(2 * Math.PI * 10 * t) + 4 * Math.sin(2 * Math.PI * 22 * t) + 3 * Math.sin(2 * Math.PI * 6 * t) + noise() * 3;
  });
}

let packet = 0;
function telemetry(now: number, alpha: number, patch: Partial<MuseTelemetry> & { only?: Record<string, number[]> } = {}): MuseTelemetry {
  packet += 1;
  const channels = Object.fromEntries(CHANNELS.map((c) => [c, patch.only?.[c] ?? wave(alpha, packet)]));
  return { channels, bands: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 }, packetCount: packet, sampleCount: packet * 12, lastPacketAt: now, channelLastPacketAt: Object.fromEntries(CHANNELS.map((c) => [c, now])), aux: null, source: "live", ...patch };
}

/** Runs a session to the given point and returns it with the clock. */
function run(protocol = calm, options: { aux?: boolean; metric?: string | null } = {}) {
  const session = new TrainingSession(protocol, { guided: true, ...options });
  let now = 1_000_000;
  const tick = (alpha: number, patch?: Parameters<typeof telemetry>[2]) => { now += TICK; return session.tick(telemetry(now, alpha, patch), now); };
  const fit = () => { for (let i = 0; i < 6; i++) tick(20); session.advance(); };
  const baseline = (open = 12, closed = 24) => { for (let i = 0; i < BASELINE_TICKS; i++) tick(open); for (let i = 0; i < BASELINE_TICKS; i++) tick(closed); };
  return { session, tick, fit, baseline, at: () => now };
}

beforeEach(() => { packet = 0; });

const QUIET = { blink: false, jaw: false, eyeMove: false, blinks: 0, jawEvents: 0, eyeMoves: 0, jawTotal: 0, seconds: 0 };

describe("N3 Feedback · Brain: a followed protocol decides reward", () => {
  it("scores the protocol, freezes its baseline and sets a threshold from it", () => {
    const item = run(calm, { metric: "beta_suppression" });
    item.fit(); item.baseline();
    expect(item.session.state.stage).toBe("training");
    const s = item.tick(20);
    expect(s.metric).toMatchObject({ id: "beta_suppression", name: "Beta calm" });
    expect(s.metric!.threshold).not.toBeNull();
    expect(item.session.summary().progress_record!.threshold_log[0].reason).toMatch(/Beta calm/);
  });
  it("an unknown or non-brain id falls back to the legacy band thresholds", () => {
    const item = run(calm, { metric: "hrv_coherence" });
    item.fit(); item.baseline();
    expect(item.tick(20).metric ?? null).toBeNull();
  });
  it("stores birds and calm time with the session summary", () => {
    const item = run(calm, { metric: "composite" });
    item.fit(); item.baseline(12, 12);
    for (let i = 0; i < 80; i++) item.tick(30);
    const fb = item.session.summary().feedback!;
    expect(fb).toMatchObject({ follow: "brain", protocol_id: "composite", protocol_name: "Overall calm" });
    expect(fb.birds).toBeGreaterThanOrEqual(0);
    expect(fb.calm_seconds).toBeGreaterThanOrEqual(0);
    expect(item.session.state.sound).toBeDefined();
  });
  it("a jaw clench from the streaming detector holds feedback and ducks the sound", () => {
    const item = run(calm, { metric: "composite" });
    item.fit(); item.baseline();
    item.tick(20, { quality: QUIET });
    const held = item.tick(20, { quality: { ...QUIET, jaw: true } });
    expect(held.phase).toBe("held");
    expect(held.hold).toBe("jaw");
    expect(held.sound!.duck).toBeLessThan(1);
    expect(item.tick(20, { quality: { ...QUIET, blink: true } }).hold).toBe("blink");
  });
});
