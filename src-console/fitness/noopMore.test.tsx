import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { JournalPanel } from "./JournalPanel";
import { LucidNights, NapsCard, SleepNeedCard } from "./SleepNaps";
import { StrapPanel } from "./StrapPanel";
import { debtModel, journalHabits, scoreSummary, syncLabel, type WhoopSyncStatus } from "./noopMore";
import { importSummary } from "../settings/NoopTakeoverGroup";

const sync = (over: Partial<WhoopSyncStatus> = {}): WhoopSyncStatus => ({ state: "off", reason: "Amara's own strap sync is built but switched off until you approve the takeover from NOOP.", enabled: false, amaraOwns: false, noopRunning: "yes", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0, batteryPct: null, liveBpm: null, liveAt: null, strapName: null, firmware: null, liveUntil: null, liveRrMs: [], liveRrAt: null, liveRrBeats: 0, motionUntil: null, motionFrames: 0, ...over });
beforeEach(() => invoke.mockReset());

describe("NOOP integration models", () => {
  it("journal habits count yes-days, average numbers and keep the newest note", () => {
    const h = journalHabits([
      { day: "2026-12-02", question: "Caffeine", answeredYes: true, notes: "two cups", numericValue: 2 },
      { day: "2026-12-01", question: "Caffeine", answeredYes: false, notes: "old", numericValue: 0 },
      { day: "2026-12-02", question: "Alcohol", answeredYes: false, notes: null, numericValue: null },
    ]);
    expect(h[0]).toEqual({ question: "Caffeine", days: 2, yes: 1, avg: 1, lastNote: "two cups" });
    expect(h[1].avg).toBeNull();
  });
  it("sync labels are plain words", () => {
    expect(syncLabel(sync())).toBe("NOOP still syncs your strap");
    expect(syncLabel(sync({ state: "live" }))).toBe("Connected · live");
  });

  it("sleep debt model labels the ledger plainly", () => {
    const m = debtModel({ ok: true, needMin: 508, debtMin: 75.4, nights: [{ day: "2026-12-01", sleptMin: 480, deltaMin: -28 }, { day: "2026-12-02", sleptMin: 420, deltaMin: -88 }], debtSeries: [], consistency: 0.818, consistencyNights: 28, error: null });
    expect(m.debtLabel).toBe("1h 15m");
    expect(m.consistencyPct).toBe(82);
    expect(m.nights[0].day).toBe("2026-12-02");
    expect(m.summary).toMatch(/About 1h 15m behind over the last 2 nights/);
    expect(debtModel({ ok: true, needMin: 480, debtMin: 0, nights: [], debtSeries: [], consistency: null, consistencyNights: 1, error: null }).debtLabel).toBe("None");
  });

  it("score status reads plainly", () => {
    const last = { ok: true, version: "1", days: 21, computedRows: 21, recoveryRows: 20, prefs: 63, seconds: 90, error: null, at: 0 };
    expect(scoreSummary(null)).toBe("Unknown");
    expect(scoreSummary({ available: false, running: false, last: null })).toMatch(/isn't in this build/);
    expect(scoreSummary({ available: true, running: true, last: null })).toMatch(/Working/);
    expect(scoreSummary({ available: true, running: false, last })).toBe("Updated recently · 21 days scored · 20 with recovery");
    expect(scoreSummary({ available: true, running: false, last: { ...last, ok: false, error: "Refusing to score NOOP's own database." } })).toMatch(/Refusing/);
  });
  it("import summary says whether every count matched", () => {
    const t = (missing: number) => ({ name: "hrSample", sourceRows: 10, amaraRows: 10, missing });
    expect(importSummary({ mode: "copy", ok: true, finishedAt: 1, sourceBytes: 1, tables: [t(0)] })).toMatch(/every count matches/);
    expect(importSummary({ mode: "merge", ok: false, finishedAt: 1, sourceBytes: 1, tables: [t(3)] })).toMatch(/3 rows didn't match/);
  });
});

describe("NOOP tabs", () => {
  it("Journal lists questions with a yes bar", async () => {
    invoke.mockResolvedValue([{ day: "2026-12-02", question: "Meditated", answeredYes: true, notes: null, numericValue: null }]);
    render(<JournalPanel />);
    expect(await screen.findByRole("heading", { name: "Meditated" })).toBeInTheDocument();
    expect(screen.getByText("1 of 1 days")).toBeInTheDocument();
  });
  it("Lucid shows nights and cues", async () => {
    invoke.mockResolvedValue({ events: 3, cuesSent: 2, testsSent: 1, nights: [{ sessionId: "1", sleepOnset: 1795101022, cues: 2, remEpisodes: 3, arousals: 4, lastStopReason: "strap not worn" }] });
    render(<LucidNights />);
    expect(await screen.findByText("3 REM episodes · 4 probable wake-ups · stopped: strap not worn")).toBeInTheDocument();
    expect(screen.getByText("1 night · 2 cues · 1 cue tests")).toBeInTheDocument();
  });
  it("Lucid with no log stays hidden until there's a lucid night (Taisun's pick 6a)", async () => {
    invoke.mockResolvedValue({ events: 0, cuesSent: 0, testsSent: 0, nights: [] });
    const { container } = render(<div data-testid="lucid"><LucidNights /></div>);
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector("[data-testid=lucid]")?.children.length).toBe(0);
  });
  it("Naps is one line when there are none, and Add a nap opens a sheet that saves in JST", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "whoop_sleep_extras" ? { naps: [], hoursVsNeeded: [] } : cmd === "noop_nap_add" ? true : null));
    render(<NapsCard />);
    expect(await screen.findByText("No naps in your recent nights.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add a nap" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a nap" });
    fireEvent.change(within(sheet).getByLabelText("Nap day"), { target: { value: "2026-12-02" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add nap" }));
    const from = Date.parse("2026-12-02T13:00:00+09:00") / 1000;
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_nap_add", { startTs: from, endTs: from + 1800 }, undefined));
  });
  it("Strap shows who syncs and why Amara is paused", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_battery_history" ? [{ ts: 1, soc: 50, charging: false }, { ts: 2, soc: 40, charging: false }] : sync()));
    render(<StrapPanel />);
    expect(await screen.findByText("NOOP still syncs your strap")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.getByText(/switched off until you approve/)).toBeInTheDocument();
  });

  it("sleep vs need shows the nights against NOOP's need and the debt ledger once", async () => {
    const debt = { ok: true, needMin: 480, debtMin: 30, nights: [{ day: "2026-12-02", sleptMin: 450, deltaMin: -30 }], debtSeries: [{ day: "2026-12-01", value: 10 }, { day: "2026-12-02", value: 30 }], consistency: 0.9, consistencyNights: 5, error: null };
    const extras = { naps: [], hoursVsNeeded: [{ day: "2026-12-01", sleptMin: 470, napMin: 0, pct: 98 }, { day: "2026-12-02", sleptMin: 450, napMin: 20, pct: 98 }] };
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "whoop_sleep_debt" ? debt : cmd === "whoop_sleep_extras" ? extras : null));
    render(<SleepNeedCard />);
    expect(await screen.findByText(/Last night 7h 30m \+ 20m nap, 98% of need\./)).toBeInTheDocument();
    expect(screen.getByText("Debt · 30m")).toBeInTheDocument();
    expect(screen.getByText("Need 8h 0m")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Sleep per night, last 2 nights, against a need of 8h 0m/ })).toBeInTheDocument();
  });
});
