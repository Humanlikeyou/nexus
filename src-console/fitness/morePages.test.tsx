import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { effect, normalCDF, rank, rankedSentence, sentence, shiftDay } from "./effects";
import { editableSettings, keyLabel, normalise, plainKey, notifPrefs, trendsCsv } from "./noopPagesModel";
import { BackupCard, ExplorePanel, FusedDayCard, NapForm, OverlayChart, SettingsCard, TestCentreCard, WorkoutHrTrace, movesYou } from "./MorePages";
import type { TrendsData } from "./noopData";
import { setField } from "../../test/helpers/select";

const route = (h: Record<string, unknown>) => (cmd: string) => (cmd in h ? Promise.resolve(h[cmd]) : Promise.reject("unknown"));
beforeEach(() => { invoke.mockReset(); localStorage.clear(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
const days = (n: number, from = "2026-10-01") => Array.from({ length: n }, (_, i) => shiftDay(from, i));

describe("What Moves You (NOOP BehaviorInsights/EffectRanker port)", () => {
  it("normalCDF matches A&S", () => { expect(normalCDF(0)).toBeCloseTo(0.5, 6); expect(normalCDF(1.96)).toBeCloseTo(0.975, 3); });
  it("effect: Welch p, Cohen's d and NOOP's sentence", () => {
    const d = days(12);
    const yes = new Set(d.slice(0, 6)), no = new Set(d.slice(6));
    const out = new Map(d.map((x, i) => [x, i < 6 ? 50 + (i % 2) : 70 + (i % 2)] as const));
    const e = effect(yes, no, out, "Alcohol", "recovery")!;
    expect(e.delta).toBeCloseTo(-20);
    expect(e.significant).toBe(true);
    expect(sentence(e)).toBe("On days you logged ‘Alcohol’, recovery was 28% lower (avg 51 vs 71, n=6 vs 6).");
    expect(effect(new Set([d[0]]), new Set(), out, "x", "y")).toBeNull();
  });
  it("rank picks the best lag (outcome the next morning)", () => {
    const d = days(30);
    const yes = new Set(d.filter((_, i) => i % 2 === 0)), no = new Set(d.filter((_, i) => i % 2 === 1));
    const out = new Map(d.map((x, i) => [x, i % 2 === 1 ? 40 + (i % 3) : 70 + (i % 3)] as const)); // low the day after a yes
    const r = rank(new Map([["Late meal", yes]]), new Map([["Late meal", no]]), out, "recovery");
    expect(r[0].lag).toBe(1);
    expect(rankedSentence(r[0])).toMatch(/\(next morning\)\.$/);
    expect(r[0].confidence).toBe("solid");
  });
  it("movesYou joins journal answers with trends", () => {
    const d = days(14);
    const journal = d.map((day, i) => ({ day, question: "Caffeine late", answeredYes: i < 7, notes: null, numericValue: null }));
    const pts = d.map((day, i) => ({ day, value: i < 7 ? 50 + (i % 3) : 75 + (i % 3) }));
    const t = { recovery: { status: "ready", points: pts }, hrv: { status: "empty" }, sleep_total_min: { status: "empty" }, rhr: { status: "error" } } as unknown as TrendsData;
    const m = movesYou(journal, t);
    expect(m[0]).toMatchObject({ behavior: "Caffeine late", label: "Recovery", lag: 0 });
    expect(m[0].effect.delta).toBeLessThan(0);
  });
});

describe("models", () => {
  it("trends CSV: union of days, blanks for gaps", () => {
    expect(trendsCsv([{ key: "recovery", points: [{ day: "2026-12-01", value: 60 }] }, { key: "hrv", points: [{ day: "2026-12-02", value: 45.12345 }] }]))
      .toBe("day,recovery,hrv\n2026-12-01,60,\n2026-12-02,,45.123\n");
  });
  it("normalise, key labels, prefs, editable settings", () => {
    expect(normalise([2, 4, 6])).toEqual([0, 0.5, 1]);
    expect(normalise([3, 3])).toEqual([0.5, 0.5]);
    expect([keyLabel("vo2max_est"), keyLabel("someNewKey"), keyLabel("hrSample")]).toEqual(["VO2max", "Some new key", "Heart rate samples"]);
    expect([plainKey("heightCm"), plainKey("masterEnabled"), plainKey("targetMin"), plainKey("min")]).toEqual(["Height (cm)", "Master enabled", "Target (min)", "Min"]);
    expect(notifPrefs('{"water":false,"bogus":1}')).toMatchObject({ water: false, illness: true });
    expect(notifPrefs("not json").water).toBe(true);
    expect(editableSettings({ "profile.heightCm": 170, "ai.model": "x", "units.metric": true, "profile.list": [1] })).toEqual([["profile.heightCm", 170], ["units.metric", true]]);
  });
});

describe("more pages", () => {
  it("workout HR trace asks for the window and draws it", async () => {
    invoke.mockResolvedValue([{ ts: 1000, bpm: 120 }, { ts: 1060, bpm: 150 }, { ts: 1120, bpm: null }]);
    render(<WorkoutHrTrace startTs={1000} endTs={1200} />);
    expect(await screen.findByText(/Average 135 bpm · Highest 150 bpm/)).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("noop_workout_hr", { startTs: 1000, endTs: 1200 }, undefined);
  });
  it("nap form sends JST times", async () => {
    invoke.mockResolvedValue(true);
    render(<NapForm />);
    setField(screen.getByLabelText("Nap day"), "2026-12-01");
    fireEvent.click(screen.getByRole("button", { name: "Add nap" }));
    const s = Date.parse("2026-12-01T13:00:00+09:00") / 1000;
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_nap_add", { startTs: s, endTs: s + 1800 }, undefined));
    expect(await screen.findByText(/Nap added/)).toBeInTheDocument();
  });
  it("Explore lists every key and loads the chosen series", async () => {
    invoke.mockImplementation(route({ noop_metric_catalog: [{ key: "recovery", source: "daily", count: 3, lastDay: "2026-12-01" }, { key: "vo2max_est", source: "series", count: 2, lastDay: "2026-12-01" }], noop_metric_any: [{ day: "2026-11-30", value: 44 }, { day: "2026-12-01", value: 45 }] }));
    render(<ExplorePanel />);
    expect(await screen.findByText("2 metrics")).toBeInTheDocument();
    setField(screen.getByLabelText("Metric"), "series:vo2max_est");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_metric_any", { key: "vo2max_est", source: "series", days: 365 }, undefined));
  });
  it("overlay chart names both lines", () => {
    render(<OverlayChart a={[1, 2, 3]} b={[3, 2, 1]} aLabel="Sleep" bLabel="Recovery next day" />);
    expect(screen.getByRole("img", { name: "Sleep and Recovery next day over 3 days, each scaled to its own range" })).toBeInTheDocument();
  });
  it("backup, fused day, settings and test centre", async () => {
    invoke.mockImplementation(route({
      noop_backups: [], noop_backup_now: { name: "whoop-20261202-160000.sqlite", bytes: 2.4e9, modified: 0 },
      noop_fused_day: [{ table: "hrSample", deviceId: "my-whoop", rows: 40000 }],
      noop_settings: { "profile.heightCm": 170, "units.metric": true, "ai.provider": "x" }, noop_settings_set: null,
      noop_test_centre: [{ name: "Store integrity", ok: true, detail: "ok" }, { name: "Table journal", ok: false, detail: "missing" }],
    }));
    render(<><BackupCard /><FusedDayCard /><SettingsCard /><TestCentreCard /></>);
    fireEvent.click(screen.getByRole("button", { name: "Back Up Health Store" }));
    expect(await screen.findByText("Saved whoop-20261202-160000.sqlite.")).toBeInTheDocument();
    expect(await screen.findByText("WHOOP strap · 40,000")).toBeInTheDocument();
    expect(await screen.findByText("1 to look at")).toBeInTheDocument();
    fireEvent.click(await screen.findByText("2 settings you can change"));
    fireEvent.click(screen.getByRole("switch", { name: "Units metric" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_settings_set", { key: "units.metric", value: false }, undefined));
    expect(screen.queryByText(/provider/i)).toBeNull();
  });
});
