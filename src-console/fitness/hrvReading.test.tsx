import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { SessionHrv_Serialize } from "../bindings.gen";
import { HrvReadingCard } from "./HrvReading";
import { countdown, isReading, LIVE_LEASE_SECONDS, liveBeatsDuring, newestWindow, NO_LIVE_RR, readingFigures } from "./hrvReadingModel";

const hrv = (over: Partial<SessionHrv_Serialize> = {}): SessionHrv_Serialize => ({ state: "available", rmssdMs: 41.6, meanRrMs: 1000, beats: 290, acceptedPairs: 280, rejectedPairs: 9, coveragePct: 100, newestRrAt: "2026-12-03T05:00:00+00:00", reason: null, source: "WHOOP strap RR intervals, read from NOOP", method: "x", ...over });
const recent = { beats: Array.from({ length: 300 }, (_, i) => ({ ts: 1_764_737_700 + i, rrMs: 1000 })), rmssdMs: 40, meanRrMs: 1000, newestRrAt: "2026-12-03T05:00:00Z", source: "amara" };

beforeEach(() => invoke.mockReset());
afterEach(() => vi.useRealTimers());

describe("HRV reading model", () => {
  it("windows the newest stored beats, or nothing under two beats", () => {
    expect(newestWindow(recent)).toEqual({ start: new Date(1_764_737_700_000).toISOString(), end: new Date(1_764_737_999_000).toISOString(), endTs: 1_764_737_999 });
    expect(newestWindow({ ...recent, beats: recent.beats.slice(0, 1) })).toBeNull();
    expect(newestWindow(null)).toBeNull();
  });

  it("figures: RMSSD, mean RR with heart rate, beats and coverage; dashes when missing", () => {
    expect(readingFigures(hrv())).toEqual([{ label: "RMSSD", value: "42 ms" }, { label: "Mean RR", value: "1000 ms · 60 bpm" }, { label: "Clean beats", value: "290" }, { label: "Coverage", value: "100%" }]);
    expect(readingFigures(hrv({ rmssdMs: null, meanRrMs: null })).slice(0, 2).map((f) => f.value)).toEqual(["—", "—"]);
    expect(isReading(hrv())).toBe(true);
    expect(isReading(hrv({ state: "not_available", rmssdMs: null }))).toBe(false);
  });

  it("the countdown runs a minute", () => {
    expect(countdown(0, 15_400)).toEqual({ left: 45, done: false, fraction: 15.4 / 60 });
    expect(countdown(0, 60_000).done).toBe(true);
  });
});

describe("HRV reading card (Body › Health monitor)", () => {
  it("scores the newest stored five minutes with session HRV", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? recent : cmd === "noop_session_hrv" ? hrv() : null));
    render(<HrvReadingCard />);
    expect(await screen.findByText("42 ms")).toBeInTheDocument();
    expect(screen.getByText(/The newest five minutes the strap synced, ending \d\d:\d\d JST\./)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("noop_session_hrv", { start: new Date(1_764_737_700_000).toISOString(), end: new Date(1_764_737_999_000).toISOString() }, undefined);
  });

  it("shows the existing not-available reason", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? recent : cmd === "noop_session_hrv" ? hrv({ state: "not_available", rmssdMs: null, reason: "Fewer than 100 clean beat-to-beat pairs." }) : null));
    render(<HrvReadingCard />);
    expect(await screen.findByText("Fewer than 100 clean beat-to-beat pairs.")).toBeInTheDocument();
  });

  it("a 60-second reading with no new beats says so and shows no number", async () => {
    vi.useFakeTimers();
    let t = Date.parse("2026-12-03T06:00:00Z");
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? { ...recent, beats: [] } : cmd === "noop_spot_hrv" ? hrv({ state: "not_available", rmssdMs: null, meanRrMs: null, beats: 0, reason: "No new beats reached Amara during that time. NOOP still owns the strap and syncs beats in batches, so no reading was taken." }) : null));
    render(<HrvReadingCard now={() => t} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(/No stored beats yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take a 60-second reading" }));
    t += 15_000;
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText(/Sit still and breathe normally · 45 s left/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    t += 46_000;
    await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); await Promise.resolve(); });
    expect(invoke).toHaveBeenCalledWith("noop_spot_hrv", { start: "2026-12-03T06:00:00.000Z", end: "2026-12-03T06:01:00.000Z" }, undefined);
    expect(screen.getByText(/no reading was taken/)).toBeInTheDocument();
    expect(screen.queryByText("Seated reading")).toBeNull();
    // Nothing in this card starts a stream, pairs or syncs.
    expect(invoke.mock.calls.map((c) => String(c[0])).filter((c) => /pair|scan|sync_now|take_over|stream|realtime|buzz/.test(c))).toEqual([]);
  });

  it("a minute that did sync gives a seated reading", async () => {
    vi.useFakeTimers();
    let t = Date.parse("2026-12-03T06:00:00Z");
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? recent : cmd === "noop_session_hrv" ? hrv() : cmd === "noop_spot_hrv" ? hrv({ rmssdMs: 52.4, beats: 58, coveragePct: 100 }) : null));
    render(<HrvReadingCard now={() => t} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Take a 60-second reading" }));
    t += 61_000;
    await act(async () => { vi.advanceTimersByTime(1000); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText("Seated reading")).toBeInTheDocument();
    expect(screen.getByText("52 ms")).toBeInTheDocument();
  });

  describe("live, once Amara owns the strap (decision 0070)", () => {
    const status = { state: "live", amaraOwns: true, enabled: true, liveRrBeats: 10 };
    const reply = { message: "ok", name: null, firmware: null, flags: [], flagsComplete: false, rawHex: null };
    const setup = (beatsAfter: number) => {
      let beats = status.liveRrBeats;
      invoke.mockImplementation((cmd?: string, a?: { action?: { kind: string } }) => {
        if (cmd === "noop_rr_recent") return Promise.resolve(recent);
        if (cmd === "noop_session_hrv") return Promise.resolve(hrv());
        if (cmd === "whoop_sync_status") return Promise.resolve({ ...status, liveRrBeats: beats });
        if (cmd === "whoop_strap") { if (a?.action?.kind === "liveStream") beats = beatsAfter; return Promise.resolve(reply); }
        if (cmd === "noop_spot_hrv") return Promise.resolve(hrv({ rmssdMs: 61.2, beats: 57 }));
        return Promise.resolve(null);
      });
    };
    const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

    it("holds the live stream for the minute, stops it, then scores the beats with the spot rules", async () => {
      vi.useFakeTimers();
      let t = Date.parse("2026-12-03T06:00:00Z");
      setup(72);
      render(<HrvReadingCard now={() => t} />);
      await act(flush);
      expect(screen.getByText("Live from your strap")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Take a 60-second reading" }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "liveStream", seconds: LIVE_LEASE_SECONDS } }, undefined);
      t += 61_000;
      await act(async () => { vi.advanceTimersByTime(1000); await flush(); });
      expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "stopLiveStream" } }, undefined);
      expect(invoke).toHaveBeenCalledWith("noop_spot_hrv", { start: "2026-12-03T06:00:00.000Z", end: "2026-12-03T06:01:00.000Z" }, undefined);
      expect(screen.getByText("Seated reading")).toBeInTheDocument();
      expect(screen.getByText("61 ms")).toBeInTheDocument();
    });

    it("a stream with heart rate but no R-R says so and scores nothing", async () => {
      vi.useFakeTimers();
      let t = Date.parse("2026-12-03T06:00:00Z");
      setup(10);
      render(<HrvReadingCard now={() => t} />);
      await act(flush);
      fireEvent.click(screen.getByRole("button", { name: "Take a 60-second reading" }));
      await act(flush);
      t += 61_000;
      await act(async () => { vi.advanceTimersByTime(1000); await flush(); });
      expect(screen.getByText(NO_LIVE_RR)).toBeInTheDocument();
      expect(invoke.mock.calls.map((c) => c[0])).not.toContain("noop_spot_hrv");
      expect(screen.queryByText("Seated reading")).toBeNull();
    });

    it("cancel stops the live stream", async () => {
      vi.useFakeTimers();
      const t = Date.parse("2026-12-03T06:00:00Z");
      setup(20);
      render(<HrvReadingCard now={() => t} />);
      await act(flush);
      fireEvent.click(screen.getByRole("button", { name: "Take a 60-second reading" }));
      await act(flush);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await act(flush);
      expect(invoke).toHaveBeenCalledWith("whoop_strap", { action: { kind: "stopLiveStream" } }, undefined);
    });
  });
});

describe("live beat counting", () => {
  it("counts the beats between two readings of the counter, and survives a reconnect", () => {
    expect(liveBeatsDuring(10, 72)).toBe(62);
    expect(liveBeatsDuring(10, 10)).toBe(0);
    expect(liveBeatsDuring(500, 30)).toBe(30);
    expect(liveBeatsDuring(null, undefined)).toBe(0);
  });
});
