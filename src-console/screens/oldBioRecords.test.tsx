// N3 fixes: sessions saved before N3 (Biofeedback › Body / stillness and the heart-rate goal, no protocol, no calm time)
// still open from Sessions, read-only, showing only the fields they have.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BioRecord } from "../neuro/bio/engine";

/** Two records exactly as the pre-N3 app wrote them under "biofeedback-sessions". */
const OLD_RECORDS: BioRecord[] = [
  { id: "bio-1730000000000", mode: "body", scape: "forest", at: "2026-10-27T12:00:00.000Z", minutes: 10, seconds: 600, hrStart: null, hrEnd: null, goalHr: null, goodPct: 72, birds: 2, breaths: 0, note: "", sessionId: "s-body" },
  { id: "bio-1730100000000", mode: "heart", scape: "rain", at: "2026-11-03T03:00:00.000Z", minutes: 8, seconds: 480, hrStart: 84, hrEnd: 71, goalHr: 78, goodPct: 61, birds: 3, breaths: 0, note: "slow exhales", sessionId: "s-goal" },
  // A resonance run saved by an early build under its own mode name (the type no longer allows it).
  { id: "bio-1729000000000", mode: "resonance" as BioRecord["mode"], scape: "ocean", at: "2026-10-20T12:00:00.000Z", minutes: 8, seconds: 480, hrStart: 70, hrEnd: 66, goalHr: null, goodPct: null, birds: 1, breaths: 40, note: "", sessionId: "s-res" },
];
const kv = vi.hoisted(() => ({ saves: [] as Array<[string, string]> }));
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof import("../bridge")>()),
  loadKv: async (key: string) => (key === "biofeedback-sessions" ? JSON.stringify(OLD_RECORDS) : null),
  saveKv: async (key: string, value: string) => { kv.saves.push([key, value]); },
}));
import { INITIAL_SNAPSHOT } from "../bridge";
import { liveRecordings } from "../neuro/recordings";
import type { RecordedSession, SystemSnapshot } from "../types";
import { SessionsField } from "./SessionsScreen";

const session = (id: string, start: string): RecordedSession => ({
  id, device_type: "muse", start, end: start, duration_secs: 600, data_points: 1000, file_path: `/x/eeg_${id}.ndjson`, summary: { avg_focus: null, avg_relaxation: null },
});
const sessions = [session("s-goal", "2026-11-03T12:00:00+09:00"), session("s-body", "2026-10-27T21:00:00+09:00"), session("s-res", "2026-10-20T21:00:00+09:00")];
const snap: SystemSnapshot = { ...INITIAL_SNAPSHOT, refreshedAt: INITIAL_SNAPSHOT.refreshedAt + 1, sessions };

describe("old Body / stillness and HR-goal sessions (pre-N3 records)", () => {
  it("open read-only from the Sessions rail with only the fields they have", async () => {
    render(<SessionsField data={snap} adapter={liveRecordings(sessions, Date.parse("2026-11-10T18:00:00+09:00"))} />);
    const rail = screen.getByRole("list", { name: "Recordings" });
    // The HR-goal session (newest) is open by default.
    await waitFor(() => expect(screen.getByTestId("rec-bio")).toHaveTextContent("Heart · Rain · heart 84 → 71 bpm · goal 78 bpm · 61% at or under the goal · 3 birds"));
    expect(screen.getByTestId("rec-bio")).toHaveTextContent("“slow exhales”");
    expect(within(rail).getAllByText(/Feedback · Heart/).length).toBeGreaterThan(0);
    // Old Body / stillness: no heart, no goal, no protocol, no calm time; still % and birds only.
    fireEvent.click(within(rail).getAllByRole("button").find((b) => /Feedback · Body/.test(b.textContent ?? ""))!);
    await waitFor(() => expect(screen.getByTestId("rec-bio")).toHaveTextContent("Body · Forest · 72% still · 2 birds"));
    const card = screen.getByTestId("rec-bio").closest("section, .rec-card") as HTMLElement;
    expect(card.textContent).not.toMatch(/heart \d|goal|calm/);
    // Read-only: nothing to type into or start from, and opening them wrote nothing back.
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(within(card).queryByRole("button", { name: /Start|Pause|Resume|End session|Save/ })).toBeNull();
    expect(kv.saves).toEqual([]);
    // N4: each one's report renders with only what it saved (no score chart, no invented HRV).
    expect(screen.getByRole("heading", { name: "Feedback · Body (older) · Stillness" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /over the session/ })).toBeNull();
    fireEvent.click(within(rail).getAllByRole("button").find((b) => /Resonance/.test(b.textContent ?? ""))!);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Feedback · Resonance (older)" })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("rec-bio")).toHaveTextContent("Resonance · Ocean · heart 70 → 66 bpm · 1 gull"));
    expect(screen.getByText("70 → 66 bpm")).toBeInTheDocument();
  });
});
