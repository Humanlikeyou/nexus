import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { LiveConsole } from "./LiveConsole";
import { ago, liveView, OWNER_SENTENCE } from "./liveConsoleModel";
import type { WhoopSyncStatus } from "./noopMore";
import { tabHeadline } from "./tabHeadline";

const NOW = Date.parse("2026-12-03T06:00:00Z") / 1000; // 15:00 JST
const sync = (over: Partial<WhoopSyncStatus> = {}): WhoopSyncStatus => ({ state: "off", reason: "Amara's own strap sync is switched off until you approve the takeover from NOOP.", enabled: false, amaraOwns: false, noopRunning: "yes", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0, batteryPct: null, liveBpm: null, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0, ...over });
const rrStatus = { available: true, newestRrAt: "2026-12-03T05:58:00Z", beatsLast24h: 41_250, source: "amara" };
const rrRecent = { beats: Array.from({ length: 300 }, (_, i) => ({ ts: NOW - 400 + i, rrMs: i % 2 ? 1020 : 980 })), rmssdMs: 40.4, meanRrMs: 1000, newestRrAt: "2026-12-03T05:58:00Z", source: "amara" };
const trace = (bpm: number, at: number) => ({ bpm, at, trace: Array.from({ length: 60 }, (_, i) => ({ bpm: bpm + (i % 3), at: at - 59 + i })) });

function answer(heart: unknown, s: WhoopSyncStatus = sync()) {
  invoke.mockImplementation((cmd?: string) => Promise.resolve(
    cmd === "live_heart_rate" ? heart : cmd === "whoop_sync_status" ? s : cmd === "noop_rr_status" ? rrStatus : cmd === "noop_rr_recent" ? rrRecent : null));
}

beforeEach(() => invoke.mockReset());

describe("Live Body Console model", () => {
  it("live: bpm, how fresh, strap status, beats and RMSSD", () => {
    const v = liveView({ heart: { bpm: 61.6, at: NOW - 12, samples: [] }, sync: sync({ state: "live", amaraOwns: true, batteryPct: 82.4, lastSyncAt: NOW - 600 }), rrStatus, rrRecent, now: NOW });
    expect(v).toMatchObject({ live: true, bpm: 62, heartLine: "Live · 12 s ago", connection: "Connected · live", battery: "82%", lastSync: "14:50 · 10 min ago", owner: null, beats24h: "41,250", newestBeat: "2 min ago", rmssd: "40 ms" });
    expect(v.tacho?.n).toBe(300);
  });

  it("empty or stale: no live reading, dashes, and the NOOP-owns-the-strap sentence", () => {
    const v = liveView({ heart: null, sync: sync(), rrStatus: null, rrRecent: null, now: NOW });
    expect(v).toMatchObject({ live: false, bpm: null, heartLine: "No live reading", connection: "NOOP still syncs your strap", battery: "—", lastSync: "—", owner: OWNER_SENTENCE, beats24h: "—", newestBeat: "—", rmssd: "—", tacho: null });
    expect(liveView({ heart: null, sync: null, rrStatus: null, rrRecent: null, now: NOW }).connection).toBe("Unknown");
    expect(liveView({ heart: null, sync: sync({ state: "error" }), rrStatus: null, rrRecent: null, now: NOW }).connection).toBe("Strap sync hit an error");
  });

  it("ago reads in seconds, minutes, hours, then a JST stamp", () => {
    expect([ago(NOW - 5, NOW), ago(NOW - 300, NOW), ago(NOW - 7200, NOW)]).toEqual(["5 s ago", "5 min ago", "2 h ago"]);
    expect(ago(NOW - 3 * 86_400, NOW)).toMatch(/JST$/);
  });

  it("has its own 40px headline", () => {
    expect(tabHeadline("body", "live", { day: "2026-12-03", days: [], today: null, sleepMin: null, hrv: null, rhr: null })).toEqual({ statement: "Live Body Console", detail: "Heart rate, beat to beat and the strap, read-only." });
  });
});

describe("Live Body Console", () => {
  it("live state: large bpm, the trace, strap figures and the beat-to-beat card", async () => {
    answer(trace(64, Math.floor(Date.now() / 1000) - 3), sync({ state: "live", amaraOwns: true, batteryPct: 77, lastSyncAt: Math.floor(Date.now() / 1000) - 120 }));
    render(<LiveConsole />);
    expect(await screen.findByLabelText(/beats per minute, live/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Heart rate over the last \d+ seconds/ })).toBeInTheDocument();
    expect(await screen.findByText("Connected · live")).toBeInTheDocument();
    expect(screen.getByText("77%")).toBeInTheDocument();
    expect(await screen.findByText("41,250")).toBeInTheDocument();
    expect(screen.getByText("40 ms")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Beat-to-beat intervals, 300 beats/ })).toBeInTheDocument();
    expect(screen.queryByText(OWNER_SENTENCE)).toBeNull();
  });

  it("empty/stale state: no live reading, the ownership sentence, and no strap or session controls", async () => {
    answer(null);
    render(<LiveConsole />);
    expect(await screen.findByText(/No live reading\. Live heart rate shows here/)).toBeInTheDocument();
    expect(await screen.findByText(OWNER_SENTENCE)).toBeInTheDocument();
    expect(await screen.findByText("NOOP still syncs your strap")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const called = invoke.mock.calls.map((c) => c[0]);
    expect(called).toEqual(expect.arrayContaining(["live_heart_rate", "whoop_sync_status", "noop_rr_status", "noop_rr_recent"]));
    expect(called.filter((c) => /pair|scan|take_over|sync_now|buzz|start/.test(String(c)))).toEqual([]);
  });
});
