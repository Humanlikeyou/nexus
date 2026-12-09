import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NmBodyCard, NmLiveBar, NmSensorHeader } from "./NmLive";

/** Prompt 33, mock-ups 03: the live header's sensor tiles and chip, the live bar and your body this session. */
const quality = (p: Record<string, unknown> = {}) => ({ blink: false, eyeMove: false, jaw: false, blinks: 2, jawEvents: 0, jawTotal: 0, ...p }) as never;

describe("live screen pieces (prompt 33)", () => {
  it("sensor tiles: jaw marks the ear sensors as muscle, and the quality panel opens itself when feedback is paused", () => {
    const { rerender } = render(<NmSensorHeader fit={{ TP9: "good", AF7: "good", AF8: "good", TP10: "good" }} quality={quality()} auxOn={false} auxNote="off · not proven yet" heartBpm={61} heartNote="Muse PPG · default" hrvMs={48} moving={false} device="Muse S" battery={84} />);
    const tiles = screen.getByRole("group", { name: "Headset sensors" });
    expect(within(tiles).getAllByText("good")).toHaveLength(4);
    expect(within(tiles).getByText("off · not proven yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Signal clean" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("group", { name: /Signal quality/ })).toBeNull();
    rerender(<NmSensorHeader fit={{ TP9: "good", AF7: "good", AF8: "good", TP10: "good" }} quality={quality({ jaw: true, jawEvents: 1, jawTotal: 3 })} auxOn={false} auxNote="off" heartBpm={61} heartNote="Muse PPG · default" hrvMs={48} moving={false} device="Muse S" battery={84} />);
    expect(within(tiles).getAllByText("muscle")).toHaveLength(2);
    expect(screen.getByRole("group", { name: /Signal quality/ })).toHaveTextContent("Jaw clench 1 now · 1 event · 3 today");
    fireEvent.click(screen.getByRole("button", { name: /Jaw clench detected/ }));
    expect(screen.queryByRole("group", { name: /Signal quality/ })).toBeNull();
  });

  it("the live bar: Live, the title, the steps, the clock and the actions", () => {
    render(<NmLiveBar title="Go deep · Alpha / theta" sub="Neurofeedback" elapsed="07:42" total="15:00" actions={<button type="button">End</button>}
      steps={[{ title: "Check", sub: "fit 4/4", state: "done" }, { title: "Train", sub: "15:00", state: "now" }]} />);
    const bar = screen.getByRole("region", { name: "Session in progress" });
    expect(bar).toHaveTextContent("Live");
    expect(bar).toHaveTextContent("07:42/ 15:00");
    expect(within(bar).getByRole("list", { name: "Session steps" })).toBeInTheDocument();
  });

  it("your body: no reading is a dash, never a zero; breathing says it isn't measured live yet", () => {
    render(<NmBodyCard heart={null} hrv={null} breathing={null} moving={null} live={false} />);
    const card = screen.getByRole("region", { name: "Your body this session" });
    expect(within(card).getAllByText("—")).toHaveLength(4);
    expect(within(card).getByText("not measured live yet")).toBeInTheDocument();
  });
});
