import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionCard } from "../../neuro/sessionSummary";
import type { RecordedSession } from "../../types";
import { BandDonut, LiveRings, NmSteps } from "./NmParts";
import { IdleStrip, dayWord, normalise } from "./NmHome";
import { detailTitle, minuteScores, railScore, railTitle, settledMinute } from "./NmSessions";
import { whatWorks } from "./NmProgress";
import { NmPicker, nmLengths } from "./NmSetup";

/** Prompt 33: the pieces the idle Neuro page (mock-up 01) is drawn from. Real data in, never a made-up number out. */
const NOW = new Date("2026-10-28T14:00:00+09:00").getTime();
const card = (p: Partial<SessionCard> = {}): SessionCard => ({
  id: "c", startedAt: "2026-10-27T21:40:00+09:00", durationSecs: 600, mode: "brain", modeLabel: "Feedback · Brain", protocolName: "Alpha / theta",
  birds: null, calmSeconds: null, cleanPct: null, score: [], inTarget: [], scoreKind: null, avgScore: 60, artifacts: null, relaxationBaseline: null, alphaRatio: null,
  ppg: null, goalHr: null, hrStart: null, hrEnd: null, goodPct: null, ...p,
});

describe("Neuro idle pieces (prompt 33)", () => {
  it("names days like the mock-up: Today, Yesterday, a weekday this week, else a date", () => {
    expect(dayWord("2026-10-28T09:00:00+09:00", NOW)).toBe("Today");
    expect(dayWord("2026-10-27T21:40:00+09:00", NOW)).toBe("Yesterday");
    expect(dayWord("2026-10-24T09:30:00+09:00", NOW)).toBe("Sat");
    expect(dayWord("2026-10-14T09:30:00+09:00", NOW)).toBe("Oct 14");
  });

  it("titles each kind of session and shows no score for Just record", () => {
    expect(railTitle(card())).toBe("Alpha / theta");
    expect(detailTitle(card())).toBe("Neurofeedback · Alpha / theta");
    expect(railTitle(card({ mode: "breath", protocolName: "Resonance pacer" }))).toBe("Biofeedback · Breath");
    expect(railTitle(card({ mode: "hemisync", protocolName: "Lift Off" }))).toBe("Hemi-Sync · Lift Off");
    expect(railScore(card({ mode: "record", avgScore: 55 }))).toBeNull();
  });

  it("spreads the saved score over minutes and finds the minute the first calm zone began", () => {
    const c = card({ durationSecs: 300, score: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100], inTarget: [0, 0, 0, 0, 1, 1, 1, 1, 1, 1] });
    expect(minuteScores(c)).toEqual([15, 35, 55, 75, 95]);
    expect(settledMinute(c)).toBe(3);
    expect(minuteScores(card())).toEqual([]);
    expect(settledMinute(card())).toBeNull();
  });

  it("what works: only kinds with two or more sessions that beat the usual calm, plus 7h+ sleep", () => {
    const sess = (id: string, calm: number, sleep?: number): RecordedSession => ({ id, device_type: "muse", start: "2026-10-2" + id.slice(-1) + "T21:00:00+09:00", end: "", duration_secs: 600, data_points: 1, summary: { avg_relaxation: calm },
      ...(sleep != null ? { body_context: { today: { recovery: 70 }, latest_night: { total_sleep_min: sleep } } } : {}) } as RecordedSession);
    const sessions = [sess("s1", 80, 460), sess("s2", 78, 450), sess("s3", 50, 360), sess("s4", 52)];
    const cards = [card({ id: "s1" }), card({ id: "s2" }), card({ id: "s3", protocolName: "Beta calm" }), card({ id: "s4", protocolName: "Beta calm" })];
    expect(whatWorks(cards, sessions)).toEqual([
      { label: "Alpha / theta", tone: "mint", delta: "+14 calm" },
      { label: "After 7h+ sleep", tone: "copper", delta: "+29 calm" },
    ]);
    expect(whatWorks(cards.slice(0, 2), sessions)).toEqual([]);
  });

  it("normalises live band power to shares and refuses a partial reading", () => {
    expect(normalise({ delta: 1, theta: 1, alpha: 2, beta: 0, gamma: 0 })).toEqual({ delta: 25, theta: 25, alpha: 50, beta: 0, gamma: 0 });
    expect(normalise({ delta: 1, theta: 1 })).toBeNull();
  });

  it("the donut and the live rings say what they show; with no reading the rings read at rest", () => {
    render(<><BandDonut shares={{ delta: 18, theta: 14, alpha: 31, beta: 24, gamma: 13 }} usual={null} line1="Yesterday" line2="18 min" label="Last session's band power" /><LiveRings bands={null} label="Live band power: not streaming" /></>);
    expect(screen.getByRole("img", { name: "Last session's band power" }).querySelectorAll("path")).toHaveLength(5);
    expect(within(screen.getByRole("img", { name: "Live band power: not streaming" })).getByText("at rest")).toBeInTheDocument();
  });

  it("the header strip shows five dots, the pulse and the headset; its menu holds the action", () => {
    const act = vi.fn();
    render(<IdleStrip dots={["TP9", "AF7", "AF8", "TP10", "Back"].map((n) => ({ name: n, tone: "good" as const, title: n }))} heart={61.4} heartSource="Strap" moving={false} device="Muse" status="Connected · 84%" statusTone="mint" menu={<button type="button" onClick={act}>Disconnect</button>} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("61")).toBeInTheDocument();
    expect(screen.getByText("Still")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Headset actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(act).toHaveBeenCalled();
  });

  it("the step line marks done, now and optional steps", () => {
    render(<NmSteps label="Steps" steps={[{ title: "Check", sub: "fit 4/4", state: "done" }, { title: "Train", sub: "15:00", state: "now" }, { title: "Rest & compare", sub: "2:00", state: "off" }]} />);
    const items = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[1].querySelector("[aria-current=step]")).not.toBeNull();
  });
});

describe("protocol picker (mock-ups 01-picker-open, 02-picker-closed)", () => {
  it("closed, an experimental choice carries the tag and its honest warning; open, ready comes before experimental", () => {
    const onChange = vi.fn();
    render(<NmPicker follow="brain" value="gamma_proxy" onChange={onChange} />);
    expect(screen.getByText("Experimental")).toBeInTheDocument();
    expect(screen.getByText(/mostly facial muscle/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Protocol/ }));
    const list = screen.getByRole("listbox", { name: "Brain protocols" });
    expect(within(list).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Brain · ready", "Brain · experimental"]);
    fireEvent.click(within(list).getByRole("option", { name: /^Beta calm/ }));
    expect(onChange).toHaveBeenCalledWith("beta_suppression");
  });

  it("offers the mock-up's four lengths plus the saved one", () => {
    expect(nmLengths(15)).toEqual([10, 15, 20, 30]);
    expect(nmLengths(12)).toEqual([10, 12, 15, 20, 30]);
  });
});

import { backOnFrom } from "../../neuro/backElectrode";
import { BackElectrodeSetting } from "../FeedbackCards";
import { IdleStrip as Strip } from "./NmHome";

/** Taisun 2026-12-10: the headset menu got stuck; the back electrode stays off unless he turns it on. */
describe("Neuro header: headset menu and back electrode", () => {
  it("the headset menu closes after its action, on a click outside and on Escape", () => {
    const act1 = vi.fn();
    render(<Strip dots={[]} heart={null} heartSource="" moving={null} device="Muse" status="Connected" statusTone="mint" menu={<button type="button" onClick={act1}>Disconnect</button>} />);
    const more = screen.getByRole("button", { name: "Headset actions" });
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(act1).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    fireEvent.click(more);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    fireEvent.click(more);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
  });

  it("the back electrode is off unless it was switched on, and the switch says so", () => {
    expect(backOnFrom(null)).toBe(false);
    expect(backOnFrom("0")).toBe(false);
    expect(backOnFrom("true")).toBe(false);
    expect(backOnFrom("1")).toBe(true);
    const change = vi.fn();
    render(<BackElectrodeSetting on={false} onChange={change} />);
    const sw = screen.getByRole("switch", { name: /Back electrode/ });
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    expect(change).toHaveBeenCalledWith(true);
  });
});
