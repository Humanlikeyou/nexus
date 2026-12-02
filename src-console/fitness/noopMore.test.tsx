import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { JournalPanel } from "./JournalPanel";
import { LucidPanel } from "./LucidPanel";
import { StrapPanel } from "./StrapPanel";
import { SleepDebtCard } from "./SleepDebtCard";
import { debtModel, journalHabits, scoreSummary, syncLabel, type WhoopSyncStatus } from "./noopMore";
import { importSummary } from "../settings/NoopTakeoverGroup";

const sync = (over: Partial<WhoopSyncStatus> = {}): WhoopSyncStatus => ({ state: "off", reason: "Amara's own strap sync is built but switched off until you approve the takeover from NOOP.", enabled: false, amaraOwns: false, noopRunning: "yes", lastSyncAt: null, lastChunkRows: null, chunksThisSession: 0, batteryPct: null, liveBpm: null, liveAt: null, ...over });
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
    render(<LucidPanel />);
    expect(await screen.findByText("3 REM episodes · 4 probable wake-ups")).toBeInTheDocument();
    expect(screen.getByText("Stopped: strap not worn")).toBeInTheDocument();
  });
  it("Lucid with no log is an honest empty state", async () => {
    invoke.mockResolvedValue({ events: 0, cuesSent: 0, testsSent: 0, nights: [] });
    render(<LucidPanel />);
    expect(await screen.findByText("No Lucid dream nights yet.")).toBeInTheDocument();
  });
  it("Strap shows who syncs and why Amara is paused", async () => {
    invoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "noop_battery_history" ? [{ ts: 1, soc: 50, charging: false }, { ts: 2, soc: 40, charging: false }] : sync()));
    render(<StrapPanel />);
    expect(await screen.findByText("NOOP still syncs your strap")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.getByText(/switched off until you approve/)).toBeInTheDocument();
  });

  it("sleep debt card shows NOOP's ledger and hides when there's no store", async () => {
    invoke.mockResolvedValue({ ok: true, needMin: 480, debtMin: 30, nights: [{ day: "2026-12-02", sleptMin: 450, deltaMin: -30 }], debtSeries: [], consistency: 0.9, consistencyNights: 5, error: null });
    render(<SleepDebtCard />);
    expect(await screen.findByText("Sleep debt and consistency")).toBeTruthy();
    expect(screen.getByText("30m")).toBeTruthy();
    invoke.mockReset();
    invoke.mockResolvedValue({ ok: false, needMin: 0, debtMin: 0, nights: [], debtSeries: [], consistency: null, consistencyNights: 0, error: "none" });
    const { container } = render(<div data-testid="empty"><SleepDebtCard /></div>);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector("[data-testid=empty]")?.children.length).toBe(0);
  });
});
