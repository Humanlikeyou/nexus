import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_SNAPSHOT } from "../bridge";
import type { MuseTelemetry } from "../neuro/telemetryStore";
import { INACTIVE_TRAINING, type TrainingState } from "../neuro/training";
import type { useTraining } from "../neuro/useTraining";
import type { SystemSnapshot } from "../types";
import { NeuroField, mmss, resetStartMemos, rssiText, type NeuroFieldProps } from "./NeuroScreen";
import { field } from "../../test/helpers/select";

const NOW = new Date("2026-10-28T14:00:00+09:00").getTime();
const live = vi.hoisted(() => ({ telemetry: null as unknown as MuseTelemetry }));
vi.mock("../neuro/useMuseTelemetry", () => ({ useMuseTelemetry: () => live.telemetry }));
vi.mock("../shell/useNow", () => ({ useNow: () => new Date(NOW) }));

const idleTelemetry = (): MuseTelemetry => ({ channels: { TP9: [], AF7: [], AF8: [], TP10: [] }, bands: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 }, packetCount: 0, sampleCount: 0, lastPacketAt: null, channelLastPacketAt: {} });
const wave = Array.from({ length: 300 }, (_, i) => Math.sin(i / 4) * 20);
const flowing = (patch: Partial<MuseTelemetry> = {}): MuseTelemetry => ({
  channels: { TP9: wave, AF7: wave, AF8: wave, TP10: wave },
  bands: { delta: 31.6, theta: 18.2, alpha: 27.4, beta: 15.1, gamma: 7.7 },
  packetCount: 120, sampleCount: 1200, lastPacketAt: NOW - 1000, channelLastPacketAt: {}, ...patch,
});

function snap(extra: Partial<SystemSnapshot> = {}): SystemSnapshot {
  return { ...INITIAL_SNAPSHOT, refreshedAt: INITIAL_SNAPSHOT.refreshedAt + 1, ...extra };
}
function trainingWith(state: Partial<TrainingState> = {}, protocolId = "off") {
  return {
    protocolId, setProtocolId: vi.fn(), protocols: [{ id: "alpha", name: "Alpha up" }, { id: "smr", name: "SMR" }],
    state: { ...INACTIVE_TRAINING, ...state }, settingsFor: () => null, saveSettings: vi.fn(async () => undefined), begin: vi.fn(), summary: vi.fn(), finish: vi.fn(), advance: vi.fn(), finished: null, dismissFinished: vi.fn(),
  } as unknown as ReturnType<typeof useTraining>;
}
function renderNeuro(props: Partial<NeuroFieldProps> = {}) {
  const handlers = { onScan: vi.fn(), onConnect: vi.fn(), onDisconnect: vi.fn(), onStart: vi.fn(), onStop: vi.fn(), onRetry: vi.fn() };
  render(<NeuroField data={snap()} devices={[]} operation={null} error={null} sessionStartedAt={null} sessionEndedAt={null} training={trainingWith()} {...handlers} {...props} />);
  return handlers;
}
const connected = { connected: true, device_name: "Muse S", streaming: false };
const streaming = { connected: true, device_name: "Muse S", streaming: true };

// museSignalState compares against Date.now(); pin it to the same clock as useNow.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); live.telemetry = idleTelemetry(); resetStartMemos(); });
afterEach(() => { vi.useRealTimers(); });

describe("Neuro screen", () => {
  it("loading: skeleton cards with the heading and no dashes", () => {
    renderNeuro({ data: INITIAL_SNAPSHOT });
    const page = screen.getByLabelText("Loading Neuro");
    expect(page).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { level: 1, name: "Neuro" })).toBeInTheDocument();
    expect(page.textContent).not.toContain("—");
  });

  it("empty: not connected shows Find Muse, pairing guidance and nearby headsets", () => {
    const h = renderNeuro({ devices: [{ name: "Muse-4F21", address: "aa", rssi: -60 }, { name: "Muse-77C0", address: "bb", rssi: -90 }] });
    // Prompt 33 (mock-up 01): the headset strip in the header says it isn't connected.
    expect(within(screen.getByRole("group", { name: "Headset" })).getByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText("No Muse connected. Turn it on, then Find Muse.")).toBeInTheDocument();
    const nearby = screen.getByRole("list", { name: "Nearby headsets" });
    expect(within(nearby).getByText("Strong signal")).toBeInTheDocument();
    expect(within(nearby).getByText("Weak signal")).toBeInTheDocument();
    fireEvent.click(within(nearby).getAllByRole("button", { name: "Connect" })[0]);
    expect(h.onConnect).toHaveBeenCalledWith(expect.objectContaining({ address: "aa" }));
    fireEvent.click(screen.getByRole("button", { name: "Find Muse" }));
    expect(h.onScan).toHaveBeenCalled();
    // Neuro redesign N1: the Sessions section replaces the Last session and Recent sessions cards.
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeInTheDocument();
    expect(screen.getByText("Your Muse sessions will appear here")).toBeInTheDocument();
  });

  it("Find Muse sits in the Start card (mock-up 14); the device list shows only when scanning or found", () => {
    renderNeuro({ training: trainingWith({}, "alpha") });
    const start = screen.getByRole("region", { name: "Start a session" });
    expect(within(start).getByRole("button", { name: "Find Muse" })).toBeInTheDocument();
    // Prompt 33: sensor contact lives in the header strip as five dots (hollow until the Muse streams).
    const dots = within(screen.getByRole("list", { name: "Sensor contact" })).getAllByRole("listitem");
    expect(dots.map((d) => d.textContent)).toEqual(["TP9", "AF7", "AF8", "TP10", "Back"]);
    expect(dots.every((d) => d.getAttribute("data-tone") === "off")).toBe(true);
    expect(screen.queryByRole("list", { name: "Nearby headsets" })).toBeNull();
  });

  it("while scanning, the nearby list opens below the row", () => {
    renderNeuro({ operation: "scanning" });
    expect(screen.getByText("Looking for headsets… Scanning takes about five seconds.")).toBeInTheDocument();
  });

  it("loading operation: the primary button shows progress and other controls are disabled", () => {
    renderNeuro({ operation: "scanning", training: trainingWith({}, "alpha") });
    expect(screen.getByRole("button", { name: /Searching…/ })).toBeDisabled();
    expect(screen.getByText("Searching for Muse…")).toBeInTheDocument();
    for (const b of within(screen.getByRole("group", { name: "Goal" })).getAllByRole("button")) expect(b).toBeDisabled();
    for (const b of within(screen.getByRole("group", { name: "Kind of session" })).getAllByRole("button")) expect(b).toBeDisabled();
  });

  it("connected but idle: one Start card, Disconnect, real goals, bands show no reading until streaming", () => {
    const training = trainingWith();
    const h = renderNeuro({ training, data: snap({ muse: connected, noop: { ...INITIAL_SNAPSHOT.noop, today: { ...(INITIAL_SNAPSHOT.noop.today ?? {}), recovery: 74 } as SystemSnapshot["noop"]["today"] } }) });
    expect(within(screen.getByRole("group", { name: "Headset" })).getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText(/^Recovery 74% today/)).toBeInTheDocument();
    // Prompt 33 (mock-up 01): four mode tiles again; "Recording only" opens on Just record.
    const tiles = within(screen.getByRole("group", { name: "Kind of session" })).getAllByRole("button");
    expect(tiles.map((b) => b.querySelector("b")?.textContent)).toEqual(["Neurofeedback", "Biofeedback", "Hemi-Sync", "Just record"]);
    expect(tiles[3]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    expect(h.onStart).toHaveBeenCalled();
    // Disconnect sits in the headset strip's menu.
    fireEvent.click(screen.getByRole("button", { name: "Headset actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(h.onDisconnect).toHaveBeenCalled();
    fireEvent.click(tiles[0]);
    expect(training.setProtocolId).toHaveBeenCalledWith("calm");
    const types = within(screen.getByRole("group", { name: "Goal" })).getAllByRole("button");
    expect(types.map((b) => b.textContent)).toEqual(["Settle", "Go deep", "Sharpen focus", "Open up ideas"]);
    // Neuro redesign N1 (mock-up 01): Start leads the idle row (the brainwave rings join it once a session exists);
    // the live band bars wait for a session.
    // Prompt 33: the rings card keeps its place with no session yet and says so.
    expect(document.querySelector(".nm-row--start .nm-start")).not.toBeNull();
    expect(within(screen.getByRole("region", { name: "Brainwave rings" })).getByText("Your last session shows here")).toBeInTheDocument();
    expect(screen.queryByRole("meter", { name: "Alpha relative power" })).toBeNull();
  });

  it("error: an unreadable Muse bridge is a screen-level alert with Try Again", () => {
    const h = renderNeuro({ data: snap({ unavailableSources: [{ command: "get_muse_state", label: "Muse" }] }) });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Muse status couldn't be read");
    fireEvent.click(within(alert).getByRole("button", { name: "Try Again" }));
    expect(h.onRetry).toHaveBeenCalled();
  });

  it("error: a Muse operation error during a session offers Retry Stop and Save", () => {
    const h = renderNeuro({ data: snap({ muse: streaming }), error: "Couldn't stop the EEG stream", sessionStartedAt: NOW - 65_000 });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't stop the EEG stream");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry Stop and Save" }));
    expect(h.onStop).toHaveBeenCalled();
  });

  it("save pending: Retry Save is the primary action and a warning explains it", () => {
    renderNeuro({ data: snap({ muse: connected }), sessionStartedAt: NOW - 125_000, sessionEndedAt: NOW - 5_000 });
    expect(screen.getByRole("button", { name: "Retry Save" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Recording stopped at 02:00. Saving is pending; keep Amara OS open.");
  });

  it("streaming: Stop session (destructive), elapsed time, live bands, signal trace and diagnostics", () => {
    live.telemetry = flowing();
    const h = renderNeuro({ data: snap({ muse: streaming }), sessionStartedAt: NOW - 65_000 });
    expect(screen.getByText("Muse S · Streaming")).toBeInTheDocument();
    const stop = screen.getByRole("button", { name: "Stop session" });
    expect(stop).toHaveAttribute("data-variant", "destructive");
    fireEvent.click(stop);
    expect(h.onStop).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(document.querySelector(".neuro__session-time .ui-stat__value")).toHaveTextContent("01:05");
    // N3: band powers left the live view; the header carries the sensor strip (mock-picker 03).
    expect(screen.queryByRole("meter", { name: "Alpha relative power" })).toBeNull();
    expect(screen.queryByText(/Relative power, 1–45 Hz/)).toBeNull();
    expect(screen.getByRole("group", { name: "Headset sensors" })).toBeInTheDocument();
    // Mock-up 16: Right now beside the step, with the strap and forehead body readings.
    expect(screen.getByRole("region", { name: "Right now" })).toBeInTheDocument();
    // Neuro redesign N1: the body readings live in "Your body, this session" under the live grid.
    expect(screen.getByRole("region", { name: "Your body, this session" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /TP9 raw EEG, last 10 seconds/ })).toBeInTheDocument();
    expect(screen.getByText("1s ago")).toBeInTheDocument();
    for (const seg of within(field("Protocol")).getAllByRole("radio")) expect(seg).toBeDisabled();
  });

  it("N3: streaming with fewer than 256 samples shows no band powers (they left Live) but the sensor strip", () => {
    live.telemetry = flowing({ sampleCount: 120 });
    renderNeuro({ data: snap({ muse: streaming }), sessionStartedAt: NOW - 2_000 });
    expect(screen.queryByText("Acquiring signal…")).toBeNull();
    expect(screen.queryByRole("meter", { name: "Alpha relative power" })).toBeNull();
    expect(screen.getByRole("group", { name: "Headset sensors" })).toBeInTheDocument();
  });

  it("signal interrupted (>2.5 s since a packet) shows a red badge", () => {
    live.telemetry = flowing({ lastPacketAt: NOW - 4_000 });
    renderNeuro({ data: snap({ muse: streaming }), sessionStartedAt: NOW - 30_000 });
    expect(screen.getAllByText(/Signal interrupted/).length).toBeGreaterThan(0);
    const badge = screen.getByText("Signal interrupted", { selector: ".ui-badge" });
    expect(badge).toHaveAttribute("data-tone", "danger");
  });

  it("training: calibration meter, held badge with label; N3: no Calm ring, the protocol's score is a tile", () => {
    live.telemetry = flowing();
    const { unmount } = render(<NeuroField data={snap({ muse: streaming })} devices={[]} operation={null} error={null} sessionStartedAt={NOW - 3_000} sessionEndedAt={null}
      training={trainingWith({ phase: "calibrating", label: "Calibrating", calibrationPercent: 40 }, "alpha")}
      onScan={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />);
    expect(screen.getByRole("progressbar", { name: "Calibration" })).toHaveAttribute("aria-valuenow", "40");
    unmount();
    renderNeuro({ data: snap({ muse: streaming }), sessionStartedAt: NOW - 90_000, training: trainingWith({ phase: "held", label: "Movement detected", calibrationPercent: 100, calmPercent: 62.4, focus: null, relaxation: null }, "alpha") });
    expect(screen.getByText("Movement detected")).toHaveAttribute("data-tone", "warning");
    expect(screen.queryByRole("meter", { name: "Calm" })).toBeNull();
  });

  it("N3 fixes: Pause on the live bar stops the clock (paused time is left out) and Resume continues", () => {
    live.telemetry = flowing();
    const base = trainingWith({ phase: "training", stage: "training", label: "In target range", calibrationPercent: 100 }, "alpha");
    const pause = vi.fn(), resume = vi.fn();
    const running = { ...base, paused: false, pause, resume, pausedMs: () => 30_000 } as typeof base;
    const { unmount } = render(<NeuroField data={snap({ muse: streaming })} devices={[]} operation={null} error={null} sessionStartedAt={NOW - 90_000} sessionEndedAt={null}
      training={running} onScan={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />);
    const bar = screen.getByRole("region", { name: "Session in progress" });
    expect(bar.querySelector(".fb-livebar__clock b")).toHaveTextContent("01:00"); // 90 s since start, 30 s of it paused
    fireEvent.click(within(bar).getByRole("button", { name: "Pause" }));
    expect(pause).toHaveBeenCalledTimes(1);
    expect(within(bar).getByRole("button", { name: "Stop session" })).toBeInTheDocument();
    unmount();
    render(<NeuroField data={snap({ muse: streaming })} devices={[]} operation={null} error={null} sessionStartedAt={NOW - 90_000} sessionEndedAt={null}
      training={{ ...running, paused: true } as typeof base} onScan={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />);
    const bar2 = screen.getByRole("region", { name: "Session in progress" });
    fireEvent.click(within(bar2).getByRole("button", { name: "Resume" }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/· Paused 01:00/)).toBeInTheDocument();
  });

  it("N6: View · Classic / Mindscape on the live bar swaps the light for the world (one control, not a mode); no WebGL says so", () => {
    live.telemetry = flowing();
    const t = trainingWith({ phase: "training", stage: "training", label: "In target range", calibrationPercent: 100 }, "alpha");
    render(<NeuroField data={snap({ muse: streaming })} devices={[]} operation={null} error={null} sessionStartedAt={NOW - 60_000} sessionEndedAt={null}
      training={{ ...t, paused: false, pause: vi.fn(), resume: vi.fn(), pausedMs: () => 0 } as typeof t} onScan={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} onStart={vi.fn()} onStop={vi.fn()} />);
    const bar = screen.getByRole("region", { name: "Session in progress" });
    const viewSeg = within(bar).getByRole("group", { name: "View" });
    expect(within(viewSeg).getByRole("button", { name: "Classic" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("figure", { name: "Mindscape" })).toBeNull();
    fireEvent.click(within(viewSeg).getByRole("button", { name: "Mindscape" }));
    expect(within(viewSeg).getByRole("button", { name: "Mindscape" })).toHaveAttribute("aria-pressed", "true");
    const live2 = screen.getByRole("region", { name: "Live feedback" });
    expect(live2).toHaveAttribute("data-view", "mindscape");
    expect(within(live2).getByText(/Mindscape needs WebGL 2/)).toHaveAttribute("role", "status");
    expect(screen.getAllByRole("group", { name: "View" })).toHaveLength(1);
    fireEvent.click(within(viewSeg).getByRole("button", { name: "Classic" }));
    expect(screen.getByRole("region", { name: "Live feedback" })).toHaveAttribute("data-view", "classic");
  });

  it("Sessions (was Neuro history, N1): every recording in the rail beside the open one; the route id opens one", () => {
    const session = (id: string, start: string, summary: SystemSnapshot["sessions"][number]["summary"] = {}) => ({ id, device_type: "muse", start, end: start.replace("T21:00", "T21:20"), duration_secs: 1200, data_points: 9000, summary });
    const sessions = [session("new", "2026-10-27T21:00:00+09:00", { calm_pct: 61.6, time_in_target_pct: 40, avg_focus: 52, avg_relaxation: 58 }), session("old", "2026-10-26T21:00:00+09:00", { avg_relaxation: 44 }), ...["21", "22", "23", "24"].map((d) => session(`d${d}`, `2026-10-${d}T21:00:00+09:00`))];
    const onCloseRecording = vi.fn();
    renderNeuro({ data: snap({ muse: connected, sessions }), view: "neuro/sessions/old", onCloseRecording });
    expect(screen.getByRole("heading", { level: 2, name: "Sessions" })).toBeInTheDocument();
    expect(screen.getByText("Every session, all modes — open one to replay it")).toBeInTheDocument();
    const rail = screen.getByRole("list", { name: "Recordings" });
    expect(within(rail).getAllByRole("listitem")).toHaveLength(6);
    expect(within(rail).getAllByRole("button")[1]).toHaveAttribute("aria-pressed", "true");
    // Prompt 33: All / Neuro / Bio / Hemi-Sync / Raw; these have no protocol, so they are all Raw.
    fireEvent.click(within(screen.getByRole("group", { name: "Show sessions" })).getByRole("button", { name: "Neuro" }));
    expect(within(rail).getByText("No neurofeedback sessions yet.")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Show sessions" })).getByRole("button", { name: "Raw" }));
    expect(within(rail).getAllByRole("button")).toHaveLength(6);
    expect(screen.getByRole("img", { name: "Last 4 weeks: sessions on 6 of 28 days" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Recent sessions" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Last session" })).toBeNull();
  });

  it("during a session the page is the live view: Sessions and Progress wait until it ends", () => {
    const sessions = [{ id: "a", device_type: "muse", start: "2026-10-27T21:00:00+09:00", end: "2026-10-27T21:20:00+09:00", duration_secs: 1200, data_points: 9000, summary: {} }];
    live.telemetry = flowing();
    renderNeuro({ data: snap({ muse: streaming, sessions }), sessionStartedAt: NOW - 65_000 });
    expect(document.querySelector(".neuro")).toHaveAttribute("data-phase", "live");
    expect(screen.queryByRole("heading", { level: 2, name: "Sessions" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Recordings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Session settings" })).toBeNull();
  });

  it("N2: Neurofeedback is Calibrate · Train · Rest & compare; Start runs calibration first unless it is switched off", () => {
    const h = renderNeuro({ data: snap({ muse: connected }), training: { ...trainingWith({}, "alpha"), protocols: [{ id: "alpha", name: "Alpha up", defaultDurationMin: 15 }] } as unknown as ReturnType<typeof useTraining> });
    const flow = screen.getByRole("list", { name: "How this session runs" });
    expect(within(flow).getAllByRole("listitem").map((li) => li.querySelector(".nm-step__t b")?.textContent)).toEqual(["Calibrate", "Train", "Rest & compare"]);
    expect(screen.getByRole("button", { name: "Start · 17 min" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rest and compare after" }));
    expect(screen.getByRole("button", { name: "Start · 19 min" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Calibrate first" }));
    fireEvent.click(screen.getByRole("button", { name: "Start · 17 min" }));
    expect(h.onStart).toHaveBeenCalled();
  });

  it("N2: with calibration on, Start opens the calibration step in place", () => {
    const h = renderNeuro({ data: snap({ muse: connected }), training: { ...trainingWith({}, "alpha"), protocols: [{ id: "alpha", name: "Alpha up", defaultDurationMin: 15 }] } as unknown as ReturnType<typeof useTraining> });
    fireEvent.click(screen.getByRole("button", { name: "Start · 17 min" }));
    expect(h.onStart).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Start a session" })).toBeNull();
  });

  it("N3: Feedback › Follow Breath is the resonance pacer, uses the pace from Find my pace, and Retest opens it", () => {
    const onOpenResonancePace = vi.fn();
    renderNeuro({ data: snap({ muse: connected }), onOpenResonancePace });
    fireEvent.click(screen.getByRole("button", { name: /^Biofeedback/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Follow your" })).getByRole("button", { name: "Breath" }));
    expect(screen.getByText("Your resonance pace")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Start biofeedback · \d+ min$/ })).toBeInTheDocument();
    // The meter defaults to the resonance pacer for Breath; it lists every heart-rhythm protocol (mock-up 01-picker-open).
    const meter = screen.getByRole("button", { name: /^Meter Resonance/ });
    expect(meter).toHaveAttribute("aria-haspopup", "listbox");
    fireEvent.click(meter);
    const list = screen.getByRole("listbox", { name: "Heart protocols" });
    expect(within(list).getAllByRole("option").map((o) => o.querySelector("b")?.textContent)).toEqual(["HRV coherence", "Resonance pacer", "Vagal share", "LF/HF balance", "Recovery tone"]);
    // Picking a Heart meter moves Follow to Heart.
    fireEvent.click(within(list).getByRole("option", { name: /^HRV coherence/ }));
    expect(within(screen.getByRole("group", { name: "Follow your" })).getByRole("button", { name: "Heart" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(screen.getByRole("group", { name: "Follow your" })).getByRole("button", { name: "Breath" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Your resonance pace" })).getByRole("button", { name: /^(Find my pace|Retest)$/ }));
    expect(onOpenResonancePace).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();
  });

  it("N2: Just record has a length and a label; Session settings belongs to Neurofeedback", () => {
    renderNeuro({ data: snap({ muse: connected }) });
    expect(screen.getByRole("textbox", { name: "Label" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Recording length" })).getByRole("button", { name: "10" }));
    expect(screen.getByRole("button", { name: "Record · 10 min" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Session settings" })).toBeNull();
  });

  it("Biofeedback › Body (mock-up 02) has no meter and no pace; Start runs the stillness session", () => {
    renderNeuro({ data: snap({ muse: connected }) });
    fireEvent.click(screen.getByRole("button", { name: /^Biofeedback/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "Follow your" })).getByRole("button", { name: "Body" }));
    expect(screen.getByText("Sound eases as you keep still")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Meter/ })).toBeNull();
    expect(screen.queryByText("Your resonance pace")).toBeNull();
    expect(within(screen.getByRole("group", { name: "Soundscape" })).getByRole("button", { name: /Forest/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Start biofeedback · 10 min" })).toBeEnabled();
  });

  it("Session settings opens in a sheet from the Start card", () => {
    renderNeuro({ data: snap({ muse: connected }), training: trainingWith({}, "alpha") });
    fireEvent.click(screen.getByRole("button", { name: "Session settings" }));
    expect(screen.getByRole("dialog", { name: "Session settings" })).toBeInTheDocument();
  });
});

describe("Neuro sections (1112n)", () => {
  it("shows the Hemi-Sync and trend sections in the Mind–Body page language, with honest unwired states", () => {
    renderNeuro({ data: snap({ muse: connected }) });
    // N2: Hemi-Sync is a Start mode; What the Muse found is under Progress.
    expect(screen.queryByRole("heading", { level: 2, name: "Hemi-Sync" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Hemi-Sync/ }));
    expect(within(screen.getByRole("region", { name: "Start a session" })).getByText("Your Hemi-Sync library isn't connected yet.")).toBeInTheDocument();
    // Prompt 33 (mock-up 01): Progress is Focus and calm over time, Resting baseline and What works for you.
    const progress = screen.getByRole("heading", { level: 2, name: "Progress" }).closest("section") as HTMLElement;
    for (const t of ["Focus and calm over time", "Resting baseline", "What works for you"]) expect(within(progress).getByRole("heading", { level: 2, name: t })).toBeInTheDocument();
    expect(within(progress).getByText("No sessions in the last 30 days.")).toBeInTheDocument();
    expect(within(progress).getByText("No baseline yet. Turn on Calibrate before a session and it builds over time.")).toBeInTheDocument();
    expect(screen.queryByText("Sample data")).toBeNull();
  });

  it("trends: two or more scored sessions draw Focus and Calm rows from the real list", () => {
    const at = (day: number, focus: number, calm: number) => ({ id: `s${day}`, device_type: "muse", start: `2026-10-${day}T21:00:00+09:00`, end: `2026-10-${day}T21:20:00+09:00`, duration_secs: 1200, data_points: 9000, summary: { avg_focus: focus, avg_relaxation: calm } });
    renderNeuro({ data: snap({ muse: connected, sessions: [at(20, 50, 60), at(22, 58, 64), at(24, 62, 70)] }) });
    expect(screen.getByRole("img", { name: "Calm and focus over 3 sessions in the last 30 days" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Time in target per session" })).toBeInTheDocument();
    expect(screen.getByText(/^Calm is up 0\.10 in 30 days · focus is up 0\.12/)).toBeInTheDocument();
  });

  it("disconnected: the Hemi-Sync tile still opens its setup", () => {
    renderNeuro();
    fireEvent.click(screen.getByRole("button", { name: /^Hemi-Sync/ }));
    expect(screen.getByRole("region", { name: "Hemi-Sync setup" })).toBeInTheDocument();
  });
});

describe("helpers", () => {
  it("formats elapsed time and signal strength", () => {
    expect(mmss(65)).toBe("01:05");
    expect(mmss(-3)).toBe("00:00");
    expect(rssiText(-64)).toBe("Strong signal");
    expect(rssiText(-79)).toBe("Fair signal");
    expect(rssiText(-80)).toBe("Weak signal");
    expect(rssiText(null)).toBe("Signal strength unavailable");
  });
});
