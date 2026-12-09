import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_SNAPSHOT } from "../bridge";
import { createSampleRecordings } from "../neuro/recordings";
import type { MuseTelemetry } from "../neuro/telemetryStore";
import { INACTIVE_TRAINING } from "../neuro/training";
import type { useTraining } from "../neuro/useTraining";
import type { RecordedSession, SystemSnapshot } from "../types";
import { ASK_MORE_EVENT } from "../amaraTake/takeView";
import { NeuroField } from "./NeuroScreen";
import { SessionsField } from "./SessionsScreen";
import { MindBodyField, type MindBodyState } from "./MindBodyScreen";
import { liveRecordings } from "../neuro/recordings";
import { makeSampleHemisync, type HemisyncAdapter } from "../neuro/hemisync/adapters";

const kv = vi.hoisted(() => ({ store: new Map<string, string>(), saved: [] as Array<[string, string]> }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()),
  loadKv: async (k: string) => kv.store.get(k) ?? null,
  saveKv: async (k: string, v: string) => { kv.saved.push([k, v]); kv.store.set(k, v); } }));
vi.mock("../neuro/useMuseTelemetry", () => ({ useMuseTelemetry: () => ({ channels: { TP9: [], AF7: [], AF8: [], TP10: [] }, bands: { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 }, packetCount: 0, sampleCount: 0, lastPacketAt: null, channelLastPacketAt: {} } as MuseTelemetry) }));

const session = (id: string, o: Partial<RecordedSession> = {}): RecordedSession => ({
  id, device_type: "muse", start: "2026-10-27T21:00:00+09:00", end: "2026-10-27T21:12:00+09:00", duration_secs: 720, data_points: 46080, file_path: `/x/eeg_${id}.ndjson`,
  summary: { avg_focus: 61, avg_relaxation: 48 },
  body_context: { today: { day: "2026-10-27", recovery: 72, hrv: 64, rhr: 52 }, latest_night: { day: "2026-10-27", total_sleep_min: 450 } } as never, ...o,
});
const snap = (extra: Partial<SystemSnapshot> = {}): SystemSnapshot => ({ ...INITIAL_SNAPSHOT, refreshedAt: INITIAL_SNAPSHOT.refreshedAt + 1, ...extra });
const NOW = Date.parse("2026-11-10T18:00:00+09:00");
const training = () => ({ protocolId: "off", setProtocolId: vi.fn(), protocols: [], state: { ...INACTIVE_TRAINING }, settingsFor: () => null, saveSettings: vi.fn(async () => undefined), begin: vi.fn(), summary: vi.fn(), finish: vi.fn(), advance: vi.fn(), finished: null, dismissFinished: vi.fn() }) as unknown as ReturnType<typeof useTraining>;
const neuro = (props: Partial<React.ComponentProps<typeof NeuroField>> = {}) => {
  const h = { onScan: vi.fn(), onConnect: vi.fn(), onDisconnect: vi.fn(), onStart: vi.fn(), onStop: vi.fn() };
  render(<NeuroField data={snap()} devices={[]} operation={null} error={null} sessionStartedAt={null} sessionEndedAt={null} training={training()} {...h} {...props} />);
  return h;
};
beforeEach(() => { kv.store.clear(); kv.saved.length = 0; });

describe("Mind-Body: Settings › Health data buttons (GAP 4)", () => {
  it("inactive setup opens Settings › Health data", async () => {
    const onOpen = vi.fn();
    render(<MindBodyField sessions={[]} onOpen={onOpen} load={async () => ({ status: "inactive", steps: null }) as MindBodyState} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Settings › Health data" }));
    expect(onOpen).toHaveBeenCalledWith({ id: "settings", view: "health-data" });
  });
});

describe("Neuro: search, saved session, last session (GAP 5, 2, 14, 3)", () => {
  it("a search that found nothing keeps saying so, with Search again", () => {
    const h = neuro({ scanEmpty: true });
    expect(screen.getByText(/No Muse found\. Put it in pairing mode/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search again" }));
    expect(h.onScan).toHaveBeenCalledTimes(1);
  });

  it("after Stop (prompt 33, mock-up 05): the saved bar with How did it feel?, the session open in full, Done", async () => {
    const onDismissSaved = vi.fn();
    neuro({ data: snap({ sessions: [session("s1")], muse: { ...INITIAL_SNAPSHOT.muse, connected: true, device_name: "Muse S", streaming: false } }), lastSavedId: "s1", onDismissSaved });
    const bar = screen.getByRole("status", { name: "Session saved" });
    expect(bar).toHaveTextContent("✓ Saved · 12 min");
    expect(within(bar).getAllByRole("listitem").map((li) => li.querySelector("b")?.textContent)).toEqual(["Check", "Calibrate", "Train", "Rest & compare"]);
    // How did it feel? is saved with the session.
    fireEvent.click(within(within(bar).getByRole("group", { name: "How did it feel?" })).getByRole("button", { name: "Good" }));
    expect(within(bar).getByRole("button", { name: "Good" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(kv.saved).toContainEqual(["neurofeedback-feel:s1", "Good"]));
    // The session itself, in full under the bar: six numbers, body that morning, the note; no Progress until Done.
    const detail = screen.getByRole("list", { name: "Session numbers" });
    expect(within(detail).getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText("Recovery 72%")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Progress" })).toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: "Done" }));
    expect(onDismissSaved).toHaveBeenCalled();
  });

  it("connected and idle: the newest session is open under Sessions, and the rings card's journey opens a recording (N1: was the Last session card)", () => {
    const onOpenRecording = vi.fn();
    neuro({ data: snap({ sessions: [session("s1")], muse: { ...INITIAL_SNAPSHOT.muse, connected: true, device_name: "Muse S", streaming: false } }), onOpenRecording });
    expect(document.querySelector("section[data-area=\"last\"]")).toBeNull();
    expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Recordings" })).getAllByRole("button")[0]).toHaveAttribute("aria-pressed", "true");
    // Prompt 33 (mock-up 01): the journey chips became the rail's last-4-weeks grid; the open session shows beside it,
    // and Open session expands it in place.
    expect(screen.getByRole("img", { name: /^Last 4 weeks: sessions on \d+ of 28 days$/ })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Session numbers" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open session" }));
    // Mock-up 05: the full detail has six numbers, band power, the replay and Export.
    expect(within(screen.getByRole("list", { name: "Session numbers" })).getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByRole("heading", { level: 4, name: "Replay · raw EEG, heart and motion" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });
});

describe("Neuro › Sessions (was Neuro history): open by id, context, ask, filter, retention (GAP 3, 9, 10, 12, 15, 7)", () => {
  const sessions = [session("a"), session("b", { start: "2026-11-07T11:57:00+09:00", end: "2026-11-07T12:08:00+09:00", duration_secs: 682 })];
  const hemisync = (): HemisyncAdapter => {
    const base = makeSampleHemisync();
    return { ...base, sessions: () => ({ state: "live", value: [{ id: "b", trackId: "s-5-1", startedAt: "2026-11-07T11:57:00+09:00", listenedMs: 1, completed: true, rating: 4, note: "Settled fast", metrics: { focusAvg: 1, calmAvg: 1, bands: null } }] }), library: () => base.library() };
  };

  it("initialOpenId opens that recording; the detail shows Hemi-Sync track and rating, body context and the session note", async () => {
    kv.store.set("neurofeedback-note:b", "Counted breaths");
    render(<SessionsField data={snap({ sessions })} adapter={liveRecordings(sessions, NOW)} initialOpenId="b" hemisync={hemisync()} />);
    expect(screen.getByRole("heading", { level: 2, name: /^Recording · / })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Recordings" })).getAllByRole("button").find((b) => b.getAttribute("aria-pressed") === "true")).toHaveTextContent("Nov 7");
    expect(screen.getByTestId("rec-hemisync")).toHaveTextContent("Advanced Focus 12");
    expect(screen.getByTestId("rec-hemisync")).toHaveTextContent("rated 4 of 5");
    expect(screen.getByLabelText("Body context at the start of this session")).toHaveTextContent("72%");
    // N4: the note is the session's label, editable in its report (a TextField).
    expect(await screen.findByDisplayValue("Counted breaths")).toHaveAccessibleName("Session label");
  });

  it("Ask Amara opens the chat flow with the session facts and a question", () => {
    const seen: Array<{ question: string; chips: Array<{ label: string }> }> = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(ASK_MORE_EVENT, on);
    render(<SessionsField data={snap({ sessions })} adapter={liveRecordings(sessions, NOW)} initialOpenId="b" hemisync={hemisync()} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask Amara ›" }));
    window.removeEventListener(ASK_MORE_EVENT, on);
    expect(seen).toHaveLength(1);
    expect(seen[0].question).toMatch(/Muse session on Nov 7.*Advanced Focus 12/);
    expect(seen[0].chips.map((c) => c.label)).toEqual(expect.arrayContaining(["Focus", "Hemi-Sync", "Rating"]));
  });

  it("the kind filter (mock-up 17) stays while switching recordings beside the rail", () => {
    render(<SessionsField data={snap({ sessions })} adapter={liveRecordings(sessions, NOW)} />);
    expect(screen.getByRole("radiogroup", { name: "Kind of session" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Hemi-Sync" }));
    expect(within(screen.getByRole("list", { name: "Recordings" })).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("No Hemi-Sync sessions yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    fireEvent.click(within(screen.getByRole("list", { name: "Recordings" })).getAllByRole("button")[1]);
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
    expect(screen.getByRole("heading", { level: 2, name: /^Recording · / })).toBeInTheDocument();
  });

  it("Keep them is remembered: saved to kv, and the banner stays gone on the next visit", async () => {
    const old = [session("old", { start: "2026-02-18T22:51:00+09:00" }), session("new", { start: "2026-11-07T11:57:00+09:00" })];
    const first = render(<SessionsField data={snap({ sessions: old })} adapter={liveRecordings(old, NOW)} />);
    fireEvent.click(screen.getByRole("button", { name: "Keep them" }));
    expect(kv.saved).toEqual([["recordings-retention-kept", JSON.stringify(["old"])]]);
    first.unmount();
    render(<SessionsField data={snap({ sessions: old })} adapter={liveRecordings(old, NOW)} />);
    await screen.findByRole("list", { name: "Recordings" });
    await vi.waitFor(() => expect(screen.queryByText(/is older than 90 days/)).toBeNull());
  });

  it("the empty history's Start session calls the starter", () => {
    const onStartSession = vi.fn();
    render(<SessionsField data={snap({ sessions: [] })} adapter={liveRecordings([], NOW)} onStartSession={onStartSession} />);
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(onStartSession).toHaveBeenCalled();
    void createSampleRecordings;
  });
});
