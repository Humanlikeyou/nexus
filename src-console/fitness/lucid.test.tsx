import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { LucidJournal } from "../bindings.gen";
import { checkOnce } from "./healthNotifier";
import { LucidPracticeCard, LucidSettingsCard } from "./Lucid";
import { asJournal, CLOSING_PROMPT, CUES_SEEN_KEY, cueNotice, LUCID_SETTINGS, lucidStatusLine, settingValue, tallyLines, TRAINING_PROMPTS, trainingStep } from "./lucidModel";

const journal = (over: Partial<LucidJournal> = {}): LucidJournal => ({ checkIns: [], tally: { nights: 0, cuedNights: 0, lucidCued: 0, uncuedNights: 0, lucidUncued: 0, wokeFromCue: 0, recalled: 0 }, nightId: "S1", nightCues: 2, answered: false, ...over });
const S = (k: string) => LUCID_SETTINGS.find((s) => s.key === k)!;

beforeEach(() => { invoke.mockReset(); localStorage.clear(); });
afterEach(() => vi.useRealTimers());

describe("Lucid model", () => {
  it("NOOP's keys, defaults and ranges; Keep Mac awake is off by default here", () => {
    expect(LUCID_SETTINGS.map((s) => s.key)).toEqual(["lucidDream.enabled", "lucidDream.monitoringDelayMinutes", "lucidDream.stableREMMinutes", "lucidDream.maxCuesPerEpisode", "lucidDream.cueDelaySeconds", "lucidDream.stopOnArousal", "lucidDream.loggingEnabled", "lucidDream.notifyOnCue", "lucidDream.keepMacAwake", "lucidDream.trainingMinutes"]);
    expect(LUCID_SETTINGS.every((s) => s.key.startsWith("lucidDream."))).toBe(true);
    expect(settingValue(null, S("lucidDream.keepMacAwake"))).toBe(false);
    expect(settingValue(null, S("lucidDream.monitoringDelayMinutes"))).toBe(270);
    expect(settingValue({ "lucidDream.maxCuesPerEpisode": 9 }, S("lucidDream.maxCuesPerEpisode"))).toBe(4);
    expect(settingValue({ "lucidDream.enabled": "yes" }, S("lucidDream.enabled"))).toBe(false);
    expect(S("lucidDream.keepMacAwake").help).toMatch(/never overrides your power settings/);
  });

  it("pre-sleep training runs one prompt a minute, then the closing prompt", () => {
    expect(trainingStep(10, 0)).toMatchObject({ round: 1, total: 10, prompt: TRAINING_PROMPTS[0], done: false, left: 60 });
    expect(trainingStep(10, 61).prompt).toBe(TRAINING_PROMPTS[1]);
    expect(trainingStep(10, 4 * 60 + 5)).toMatchObject({ round: 5, prompt: TRAINING_PROMPTS[0] });
    expect(trainingStep(10, 600)).toMatchObject({ done: true, prompt: CLOSING_PROMPT });
  });

  it("tally words and the cue-notice rule", () => {
    expect(tallyLines(journal().tally)).toEqual([]);
    expect(tallyLines(undefined)).toEqual([]);
    expect(asJournal({})).toBeNull();
    expect(asJournal(null)).toBeNull();
    expect(asJournal(journal())).not.toBeNull();
    expect(tallyLines({ nights: 3, cuedNights: 2, lucidCued: 1, uncuedNights: 1, lucidUncued: 0, wokeFromCue: 1, recalled: 2 })).toEqual(["Lucid on cued nights: 1/2 (50%) · uncued: 0/1 (0%)", "Woken by a cue: 1/2 · dream recalled: 2/3"]);
    expect(cueNotice(5, null, true)).toEqual({ notify: false, newCues: 0, seen: 5 });
    expect(cueNotice(7, 5, true)).toEqual({ notify: true, newCues: 2, seen: 7 });
    expect(cueNotice(7, 5, false).notify).toBe(false);
    expect(cueNotice(3, 5, true)).toEqual({ notify: false, newCues: 0, seen: 3 });
  });
});

describe("Lucid settings card (Settings › Health data)", () => {
  it("reads Amara's copy and saves lucidDream.* keys only", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_settings" ? { "lucidDream.enabled": true, "lucidDream.cueDelaySeconds": 90 } : null));
    render(<LucidSettingsCard />);
    const mode = await screen.findByRole("switch", { name: "Lucid Dream Mode" });
    await waitFor(() => expect(mode).toBeChecked());
    expect(screen.getByRole("switch", { name: "Keep Mac awake overnight" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: "Keep Mac awake overnight" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_settings_set", { key: "lucidDream.keepMacAwake", value: true }, undefined));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(invoke.mock.calls.filter((c) => c[0] === "noop_settings_set").every((c) => String(c[1].key).startsWith("lucidDream."))).toBe(true);
  });
});

describe("Lucid cues on Amara's strap link", () => {
  it("the status line says who runs the cues and what Lucid is doing", () => {
    expect(lucidStatusLine(false, true, null)).toMatch(/once you hand it to Amara/);
    expect(lucidStatusLine(true, false, null)).toBe("Lucid Mode is off.");
    const at = Date.parse("2026-12-10T05:12:00+09:00") / 1000;
    expect(lucidStatusLine(true, true, { lucidStatus: "Lucid Mode: cooldown (30s remaining)", lucidLastCueAt: at })).toBe("Lucid Mode: cooldown (30s remaining). Last cue 05:12.");
  });
  it("once Amara owns the strap: live status and a test cue", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(
      cmd === "noop_settings" ? { "lucidDream.enabled": true }
        : cmd === "whoop_sync_status" ? { state: "live", amaraOwns: true }
          : cmd === "strap_automation_status" ? { lucidStatus: "Lucid Mode: early sleep (210m remaining)", lucidLastCueAt: null }
            : cmd === "whoop_lucid_test_cue" ? "Sent one cue to the strap." : null));
    render(<LucidSettingsCard />);
    expect(await screen.findByText("Lucid Mode: early sleep (210m remaining).")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Test cue" }));
    expect(await screen.findByText("Sent one cue to the strap.")).toBeInTheDocument();
  });
});

describe("Lucid practice card (Fitness › Sleep)", () => {
  it("runs pre-sleep training on a minute clock", async () => {
    vi.useFakeTimers();
    let t = 0;
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_settings" ? { "lucidDream.trainingMinutes": 5 } : cmd === "noop_lucid_journal" ? journal() : null));
    render(<LucidPracticeCard now={() => t} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Start 5-minute practice" }));
    expect(screen.getByText(`Cue 1 of 5 · ${TRAINING_PROMPTS[0]}`)).toBeInTheDocument();
    t += 61_000;
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText(`Cue 2 of 5 · ${TRAINING_PROMPTS[1]}`)).toBeInTheDocument();
    t += 5 * 60_000;
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText(CLOSING_PROMPT)).toBeInTheDocument();
  });

  it("saves the morning check-in to the local journal", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_lucid_journal" ? journal() : cmd === "noop_lucid_checkin" ? journal({ answered: true, tally: { nights: 1, cuedNights: 1, lucidCued: 1, uncuedNights: 0, lucidUncued: 0, wokeFromCue: 1, recalled: 1 } }) : null));
    render(<LucidPracticeCard />);
    expect(await screen.findByText("Last night: 2 cues in the Lucid log.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "I had a lucid dream" }));
    fireEvent.click(screen.getByRole("switch", { name: "A cue woke me up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save check-in" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("noop_lucid_checkin", { lucid: true, wokeFromCue: true, dreamRecalled: false }, undefined));
    expect(await screen.findByText("Saved this morning's check-in.")).toBeInTheDocument();
    expect(screen.getByText("Lucid on cued nights: 1/1 (100%) · uncued: 0/0 (—)")).toBeInTheDocument();
  });
});

describe("Lucid practice card with a bad reply", () => {
  it("a malformed journal reply never breaks the card", async () => {
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_lucid_journal" ? {} : cmd === "noop_settings" ? [] : null));
    render(<LucidPracticeCard />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByRole("heading", { name: "Pre-sleep training" })).toBeInTheDocument();
    expect(screen.getByText("Reading your check-ins…")).toBeInTheDocument();
  });
});

describe("Cue notice (health notifier)", () => {
  it("notifies once new cues appear, after a baseline read, and not when notifyOnCue is off", async () => {
    let cues = 4;
    let notifyOn = true;
    invoke.mockImplementation((cmd?: string) => Promise.resolve(cmd === "noop_lucid_summary" ? { events: 1, cuesSent: cues, testsSent: 0, nights: [] } : cmd === "noop_settings" ? { "lucidDream.notifyOnCue": notifyOn } : cmd === "health_notify" ? true : Promise.reject(new Error("not in this test"))));
    const lucidCalls = () => invoke.mock.calls.filter((c) => c[0] === "health_notify" && c[1].id === "lucid-cue");
    await checkOnce();
    expect(localStorage.getItem(CUES_SEEN_KEY)).toBe("4");
    expect(lucidCalls()).toHaveLength(0);
    cues = 6;
    await checkOnce();
    expect(lucidCalls()).toHaveLength(1);
    expect(lucidCalls()[0][1]).toMatchObject({ title: "Lucid cue recorded", body: "2 new cues in the Lucid log." });
    cues = 7; notifyOn = false;
    await checkOnce();
    expect(lucidCalls()).toHaveLength(1);
  });
});
