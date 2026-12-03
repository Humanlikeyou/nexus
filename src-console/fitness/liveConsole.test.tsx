import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { LiveConsole } from "./LiveConsole";
import { ago, heartSource, LIVE_LEASE_S, liveView, OWNER_SENTENCE, signalTrust } from "./liveConsoleModel";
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
    expect(tabHeadline("body", "live", { day: "2026-12-03", days: [], today: null, sleepMin: null, hrv: null, rhr: null })).toEqual({ statement: "Live Body Console", detail: "Heart rate, beat to beat and the strap." });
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

describe("Live Body Console, interactive half (decision 0070)", () => {
  const owned = (over: Partial<WhoopSyncStatus> = {}) => sync({ state: "live", enabled: true, amaraOwns: true, reason: null, ...over });
  const streaming = (over: Partial<WhoopSyncStatus> = {}) => owned({ liveUntil: NOW + 100, liveAt: NOW - 1, liveBpm: 60, liveRrMs: [1000, 990, 1010, 1005, 995], liveRrAt: NOW - 1, ...over });

  it("signal trust: steady, heart rate only, noisy, no signal, not streaming", () => {
    expect(signalTrust(streaming(), NOW)).toMatchObject({ level: "good", label: "Steady" });
    expect(signalTrust(streaming({ liveRrMs: [], liveRrAt: null }), NOW)).toMatchObject({ level: "fair", label: "Heart rate only" });
    expect(signalTrust(streaming({ liveRrAt: NOW - 30 }), NOW).label).toBe("Heart rate only");
    expect(signalTrust(streaming({ liveRrMs: [1000, 600, 1200, 500, 1400] }), NOW)).toMatchObject({ level: "poor", label: "Noisy" });
    expect(signalTrust(streaming({ liveBpm: 90 }), NOW)).toMatchObject({ level: "poor" }); // 60 000 / 1000 ms = 60, not 90
    expect(signalTrust(streaming({ liveBpm: 75 }), NOW)).toMatchObject({ level: "fair", label: "Some noise" }); // 20% apart
    expect(signalTrust(streaming({ liveAt: NOW - 20 }), NOW)).toMatchObject({ level: "poor", label: "No signal" });
    expect(signalTrust(owned(), NOW)).toMatchObject({ level: "none", label: "Not streaming" });
    expect(signalTrust(null, NOW).level).toBe("none");
  });

  it("the heart trace says where it comes from", () => {
    expect(heartSource(sync())).toMatch(/through NOOP/);
    expect(heartSource(owned())).toBe("The last 89 seconds, from your strap.");
  });

  it("owned but not connected: Connect now starts the sync loop", async () => {
    answer(null, owned({ state: "waiting", reason: "The strap wasn't found nearby (is it charged and on your wrist?)." }));
    render(<LiveConsole now={() => NOW} />);
    expect(await screen.findByText("Live controls")).toBeInTheDocument();
    expect(screen.getByText(/wasn't found nearby/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect now" }));
    await act(async () => { await Promise.resolve(); });
    expect(invoke).toHaveBeenCalledWith("whoop_sync_start", undefined, undefined);
    expect(screen.queryByRole("button", { name: /live stream/i })).toBeNull();
  });

  it("connected: the stream starts only on the button, links to the HRV reading, and stops when you leave", async () => {
    let s = owned();
    invoke.mockImplementation((cmd?: string, a?: { action?: { kind: string } }) => {
      if (cmd === "whoop_strap") { s = a?.action?.kind === "liveStream" ? streaming() : owned(); return Promise.resolve({ message: "ok", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null }); }
      return Promise.resolve(cmd === "whoop_sync_status" ? s : cmd === "noop_rr_status" ? rrStatus : cmd === "noop_rr_recent" ? rrRecent : null);
    });
    const onHrv = vi.fn();
    const { unmount } = render(<LiveConsole now={() => NOW} onHrv={onHrv} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start live stream" }));
    expect(invoke.mock.calls.filter((c) => c[0] === "whoop_strap")).toHaveLength(1);
    expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "liveStream", seconds: LIVE_LEASE_S } }, undefined);
    expect(await screen.findByRole("button", { name: "Stop live stream" })).toBeInTheDocument();
    expect(screen.getByText("Steady")).toBeInTheDocument();
    expect(screen.getByText("995 ms")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take a seated HRV reading" }));
    expect(onHrv).toHaveBeenCalled();
    unmount();
    expect(invoke).toHaveBeenLastCalledWith("whoop_strap", { action: { kind: "stopLiveStream" } }, undefined);
  });
});
