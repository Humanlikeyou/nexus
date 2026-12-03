import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { RhythmNight_Serialize } from "../bindings.gen";
import { ComparePanel } from "./ComparePanel";
import { RhythmCard } from "./RhythmCard";
import { confidenceText, emptyCopy, pct, poincareXY, REGULARITY_DETAIL, REGULARITY_WORD, regularityOf, rhythmCsv } from "./rhythmModel";

const N0 = Date.parse("2026-12-02T23:00:00+09:00") / 1000;
const win = (i: number, label: string) => ({ start: N0 + i * 300, end: N0 + (i + 1) * 300, label, sd1: 20, sd2: 60, sd1sd2: 0.333, normRmssd: 0.028, turningPointRate: 0.6, ectopicFraction: 0.01, nBeats: 280, confidence: "solid" });
const night = (over: Partial<RhythmNight_Serialize> = {}): RhythmNight_Serialize => ({
  state: "ready", nightStart: N0, nightEnd: N0 + 7 * 3600, overall: "steady", readableWindows: 2, steadyWindows: 2, occasionalWindows: 0, variedWindows: 0, variationRecurred: false,
  headline: win(0, "steady"), windows: [win(0, "steady"), win(1, "steady"), { ...win(2, "unreadable"), sd1: null, sd2: null, sd1sd2: null, normRmssd: null, turningPointRate: null, ectopicFraction: null, confidence: "calibrating" }],
  poincare: [{ x: 1000, y: 1010 }, { x: 1010, y: 990 }], poincareTotal: 4000, rmssdMs: 41.2, coveragePct: 96.4, beats: 25000, truncated: false, emptyReason: null,
  source: "WHOOP strap RR intervals, read from NOOP", method: "rhythm-v1", ...over,
});
const status = { available: true, newestRrAt: "2026-12-03T05:00:00Z", beatsLast24h: 41000, source: "amara" };
const recent = { beats: Array.from({ length: 300 }, (_, i) => ({ ts: 1_000 + i, rrMs: i % 2 ? 1020 : 980 })), rmssdMs: 40, meanRrMs: 1000, newestRrAt: "2026-12-03T05:00:00Z", source: "amara" };
const answer = (n: unknown) => (cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? recent : cmd === "noop_rhythm_night" ? n : cmd === "noop_rr_status" ? status : null);

beforeEach(() => invoke.mockReset());

describe("Rhythm model", () => {
  it("uses NOOP's neutral words, never a condition or an alarm", () => {
    expect(Object.values(REGULARITY_WORD)).toEqual(["Steady", "Some variation", "More varied", "No clear reading"]);
    for (const text of [...Object.values(REGULARITY_DETAIL), ...Object.values(REGULARITY_WORD)]) expect(text).not.toMatch(/fibrillation|arrhythmia|AFib|abnormal|danger|warning|see a doctor/i);
    expect(regularityOf("varied")).toBe("varied");
    expect(regularityOf("anything")).toBe("unreadable");
    expect(confidenceText({ confidence: "building" }, 1)).toBe("Building (1 window)");
    expect(confidenceText(null, 0)).toBe("Calibrating");
    expect(emptyCopy("deviceNoMotion").title).toBe("This device can't support a rhythm reading");
    expect(emptyCopy("gatheringData").title).toBe("No clear reading yet");
    expect(pct(0.0283)).toBe("3%");
    expect(pct(null)).toBe("—");
  });

  it("maps the scatter onto NOOP's 300–1500 ms axes and clamps outliers", () => {
    expect(poincareXY([{ x: 300, y: 300 }, { x: 1500, y: 1500 }, { x: 2000, y: 100 }, { x: null, y: 900 }])).toEqual([[0, 100], [100, 0], [100, 100]]);
  });

  it("exports NOOP's CSV: disclaimer comments, the roll-up, one row per window", () => {
    const csv = rhythmCsv(night()).split("\n");
    expect(csv[0]).toMatch(/^# .*NOT a diagnosis/);
    expect(csv[2]).toBe("# summary: readableWindows=2 steady=2 occasional=0 varied=0 overall=steady variationRecurred=false");
    expect(csv[4]).toBe("window,start_utc,beats,sd1_ms,sd2_ms,sd1_sd2,norm_rmssd,turning_point_rate,ectopic_fraction,label,confidence");
    expect(csv[5]).toBe("1,2026-12-02T14:00:00.000Z,280,20.000,60.000,0.333,0.028,0.600,0.010,steady,solid");
    expect(csv[7]).toBe("3,2026-12-02T14:10:00.000Z,280,,,,,,,unreadable,calibrating");
  });
});

describe("Rhythm card (Body › Health monitor)", () => {
  it("shows the tachogram, last night's neutral chip, the scatter, stats, method and disclaimer", async () => {
    invoke.mockImplementation(answer(night()));
    render(<RhythmCard />);
    expect(await screen.findByRole("heading", { name: "Rhythm" })).toBeInTheDocument();
    expect(screen.getByText("Experimental")).toBeInTheDocument();
    expect(screen.getByText("An experimental picture of your beat-to-beat timing.")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /300 beats over the last 5 minutes/ })).toBeInTheDocument();
    expect(await screen.findByText("Steady")).toBeInTheDocument();
    expect(screen.getByText(REGULARITY_DETAIL.steady)).toBeInTheDocument();
    expect(screen.getByText("Solid")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Beat-to-beat scatter, 4,000 pairs .* from 2 quiet windows/ })).toBeInTheDocument();
    expect(screen.getByText(/Showing 2 of 4,000 pairs/)).toBeInTheDocument();
    expect(screen.getByText("41 ms")).toBeInTheDocument();
    expect(screen.getByText("96%")).toBeInTheDocument();
    expect(screen.getByText("2 of 3 five-minute windows were quiet and clean enough to read.")).toBeInTheDocument();
    expect(screen.getByText("How this is measured")).toBeInTheDocument();
    expect(screen.getByText(/not a diagnosis, not an ECG, and not a medical device/)).toBeInTheDocument();
    invoke.mockResolvedValueOnce("/Users/x/amara-rhythm.csv");
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_save_csv", expect.objectContaining({ name: expect.stringMatching(/^amara-rhythm-\d{4}-\d{2}-\d{2}\.csv$/), text: expect.stringContaining("overall=steady") }), undefined));
  });

  it("an unreadable night gives NOOP's honest empty copy, not a verdict", async () => {
    invoke.mockImplementation(answer(night({ state: "empty", overall: "unreadable", readableWindows: 0, steadyWindows: 0, headline: null, windows: [], poincare: [], poincareTotal: 0, emptyReason: "deviceNoMotion" })));
    render(<RhythmCard />);
    expect(await screen.findByText("This device can't support a rhythm reading")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
    expect(screen.queryByText("Steady")).toBeNull();
  });

  it("keeps the old empty copy when the newest five minutes hold under two clean intervals", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_rr_recent" ? { ...recent, beats: [] } : cmd === "noop_rhythm_night" ? night({ state: "no_night" }) : status));
    render(<RhythmCard />);
    expect(await screen.findByText(/No beats to draw yet: the newest five minutes hold fewer than two clean intervals/)).toBeInTheDocument();
    expect(await screen.findByText(/No main sleep \(3 hours or more\)/)).toBeInTheDocument();
  });

  it("appears once: Compare two is just the overlay, with no Rhythm card", async () => {
    invoke.mockResolvedValue({});
    render(<ComparePanel />);
    await screen.findByRole("heading", { name: "Compare" });
    expect(screen.queryByRole("heading", { name: /Rhythm/ })).toBeNull();
    expect(invoke.mock.calls.some((c) => typeof c[0] === "string" && c[0].startsWith("noop_r"))).toBe(false);
  });
});
