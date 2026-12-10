import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createSampleRecordings, type RecordingsAdapter } from "../neuro/recordings";
import { DeleteSessionsCard } from "./RecordingsPanels";

/** Taisun 2026-12-10 (decision 0086): "make the neuro history deletable" (old test sessions). */
describe("Session settings › Delete sessions", () => {
  const label = () => "Neurofeedback";

  it("lists every saved session except the one being recorded, and nothing goes until the dialog's Delete", async () => {
    const adapter = createSampleRecordings();
    render(<DeleteSessionsCard adapter={adapter} label={label} />);
    const list = screen.getByRole("list", { name: "Sessions to delete" });
    // SAMPLE_LIST has 9 rows; r1 is being recorded and can't be ticked.
    expect(within(list).getAllByRole("checkbox")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Delete sessions" })).toBeDisabled();
    const boxes = within(list).getAllByRole("checkbox");
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[2]);
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 sessions" }));
    // The dialog names exactly what goes. Keep them removes nothing.
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep them" }));
    expect(adapter.removals).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 sessions" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete 2" }));
    expect(adapter.removals).toHaveLength(1);
    expect(adapter.removals[0].ids).toEqual(["r2", "r4"]);
    expect(adapter.removals[0].confirmation).toMatchObject({ confirmedByUser: true, wholeSession: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Sample data: nothing was deleted (2 would be).");
  });

  it("says what was deleted and what was kept, from the backend's answer", async () => {
    const base = createSampleRecordings();
    const removeConfirmed = vi.fn(async () => ({ state: "live" as const, value: { removed: ["r2"], refused: [{ id: "r3", reason: "it is being recorded right now" }] } }));
    const adapter: RecordingsAdapter = { ...base, list: () => { const l = base.list(); return l.state === "unwired" ? l : { state: "live", value: l.value }; }, removeConfirmed };
    render(<DeleteSessionsCard adapter={adapter} label={label} />);
    const boxes = within(screen.getByRole("list", { name: "Sessions to delete" })).getAllByRole("checkbox");
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 sessions" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete 2" }));
    expect(removeConfirmed).toHaveBeenCalledWith(["r2", "r3"], expect.objectContaining({ confirmedByUser: true, wholeSession: true }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 deleted. 1 kept: it is being recorded right now.");
  });
});
