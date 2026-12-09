import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ saves: [] as Array<[string, string]>, reports: [] as unknown[] }));
vi.mock("../bridge", () => ({
  invokeBound: async (cmd: string) => (cmd === "neuro_calibration_list" ? io.reports : null),
  saveKv: async (k: string, v: string) => { io.saves.push([k, v]); },
}));
import type { SessionCard } from "../neuro/sessionSummary";
import { SessionReport } from "./SessionReport";

const base: SessionCard = {
  id: "s1", startedAt: "2026-12-08T12:40:00.000Z", durationSecs: 1140, mode: "brain", modeLabel: "Feedback · Brain", protocolName: "Overall calm",
  birds: 3, calmSeconds: 135, cleanPct: 91.5, score: [40, 55, 70, 72], inTarget: [0, 0.6, 1, 1], scoreKind: "protocol", avgScore: 59,
  artifacts: { jaw: 2, blink: 7, motion: 1, unit: "events" }, relaxationBaseline: 48.5, alphaRatio: 1.9, ppg: null, goalHr: null, hrStart: null, hrEnd: null, goodPct: null,
};
const cal = { id: "c", createdAt: "2026-12-08T12:36:00.000Z", kind: "pre_meditation", source: "live", method: { version: "v", epochSecs: 2, fft: "", rejection: "" }, protocol: null, sessionId: null,
  conditions: [
    { condition: "eyes_open", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 28, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 21 }, alphaPeakHz: null, alphaPeakEpochs: 0, variability: null } },
    { condition: "eyes_closed", plannedSecs: 60, recordedSecs: 60, epochsTotal: 30, epochsAccepted: 27, rejected: {}, channelQuality: {}, features: { relBands: { alpha: 41 }, alphaPeakHz: 10.2, alphaPeakEpochs: 20, alphaPeakClear: true, variability: null } },
  ] };

beforeEach(() => { io.saves = []; io.reports = [cal]; });

describe("Session detail report (N4)", () => {
  it("a Brain session: score over time with calm zones, clean time and artifact counts, calibration, soundscape totals", async () => {
    render(<SessionReport card={base} noteId="s1" note={null} />);
    expect(screen.getByRole("heading", { name: "Feedback · Brain · Overall calm" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Overall calm over the session, 0 to 100; 1 calm zone shaded/ })).toBeInTheDocument();
    const tiles = screen.getByRole("list", { name: "How the session went" });
    for (const [k, v] of [["Clean time", "92%"], ["Jaw", "2"], ["Blink", "7"], ["Motion", "1"], ["Birds", "3"], ["Calm time", "2 min 15 s"]]) expect(within(tiles).getByText(k).closest("li")).toHaveTextContent(v);
    await waitFor(() => expect(screen.getByLabelText("Calibration")).toHaveTextContent("α eyes open 21% → closed 41% · alpha peak 10.2 Hz · 55 clean epochs"));
    expect(screen.getByLabelText("Calibration")).toHaveTextContent("Baseline: calm 49 · alpha ×1.9 eyes closed");
    expect(screen.getByRole("img", { name: "Mindscape postcard: none for this session" })).toBeInTheDocument();
  });
  it("Heart / Breath shows the HRV RMSSD and coherence, both labelled estimate; no score chart", () => {
    render(<SessionReport card={{ ...base, mode: "breath", modeLabel: "Feedback · Breath", protocolName: "Resonance pacer", score: [], scoreKind: null, cleanPct: null, artifacts: null, ppg: { rmssdMs: 48, coherence: 0.62 } }} noteId="s1" note={null} />);
    expect(screen.getByLabelText("Heart rhythm")).toHaveTextContent("HRV 48 ms RMSSD · estimate · coherence 0.62 estimate");
    expect(screen.queryByRole("img", { name: /over the session/ })).toBeNull();
    expect(screen.queryByLabelText("Calibration")).toBeNull();
  });
  it("older records show only their fields: Body (still %), heart-rate goal, nothing invented", () => {
    const old = { ...base, mode: "body" as const, modeLabel: "Feedback · Body (older)", protocolName: "Stillness", calmSeconds: null, cleanPct: null, artifacts: null, score: [], scoreKind: null, avgScore: null, birds: 2, goodPct: 72 };
    const { unmount } = render(<SessionReport card={old} noteId="s1" note={null} />);
    const tiles = screen.getByRole("list", { name: "How the session went" });
    expect(within(tiles).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Birds2soundscape", "Still72%older record"]);
    expect(screen.queryByLabelText("Heart rhythm")).toBeNull();
    unmount();
    render(<SessionReport card={{ ...old, mode: "heart", modeLabel: "Feedback · Heart", protocolName: "Heart-rate goal", goalHr: 78, hrStart: 84, hrEnd: 71, goodPct: 61 }} noteId="s1" note={null} />);
    expect(screen.getByText("84 → 71 bpm · goal 78 bpm")).toBeInTheDocument();
    expect(screen.getByLabelText("Heart rhythm")).toHaveTextContent("weren't saved for this session");
  });
  it("the label is a TextField; saving writes only the session's note", async () => {
    render(<SessionReport card={base} noteId="sess-9" note="Eyes soft" />);
    const field = screen.getByRole("textbox", { name: "Session label" });
    expect(field).toHaveValue("Eyes soft");
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "Eyes soft, breathe low " } });
    fireEvent.click(screen.getByRole("button", { name: "Save label" }));
    await waitFor(() => expect(io.saves).toEqual([["neurofeedback-note:sess-9", "Eyes soft, breathe low"]]));
    expect(await screen.findByRole("button", { name: "Saved" })).toBeDisabled();
  });
  it("an alpha peak that wasn't a clear fit is left out", async () => {
    io.reports = [{ ...cal, conditions: cal.conditions.map((c) => ({ ...c, features: { ...c.features, alphaPeakClear: false } })) }];
    render(<SessionReport card={base} noteId="s1" note={null} />);
    await waitFor(() => expect(screen.getByLabelText("Calibration")).toHaveTextContent("α eyes open 21% → closed 41% · 55 clean epochs"));
    expect(screen.getByLabelText("Calibration")).not.toHaveTextContent("peak");
  });
});
