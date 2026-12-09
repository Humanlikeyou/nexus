import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QUIET_QUALITY } from "../neuro/signalQuality";
import { FollowSeg, MotionGateSetting, ProtocolPicker, SensorStrip } from "./FeedbackCards";
import { migrateKind } from "./BioCards";

const strip = (patch: Partial<Parameters<typeof SensorStrip>[0]> = {}) => (
  <SensorStrip fit={{ TP9: "good", AF7: "good", AF8: "fair", TP10: "good" }} quality={QUIET_QUALITY} follow="brain" auxOn heartBpm={64.4} hrvMs={42.2} moving={false} device="Muse 2" battery={81} {...patch} />
);

describe("N3 Feedback cards (mock-picker 01–03)", () => {
  it("Follow is one segmented control: Brain, Heart, Breath", () => {
    const onChange = vi.fn();
    render(<FollowSeg value="brain" onChange={onChange} />);
    const seg = screen.getByRole("group", { name: "Follow" });
    expect(within(seg).getAllByRole("button").map((b) => b.textContent)).toEqual(["Brain", "Heart", "Breath"]);
    fireEvent.click(within(seg).getByRole("button", { name: "Heart" }));
    expect(onChange).toHaveBeenCalledWith("heart");
  });

  it("the Brain picker lists the 7 brain protocols, ready first, experimental tagged; optical 14/15 never appear", () => {
    const onChange = vi.fn();
    render(<ProtocolPicker follow="brain" value="composite" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Protocol/ }));
    const list = screen.getByRole("listbox", { name: "Brain protocols" });
    const opts = within(list).getAllByRole("option");
    expect(opts).toHaveLength(7);
    const exp = within(within(list).getByRole("group", { name: "Brain · experimental" })).getAllByRole("option");
    expect(exp.map((o) => o.querySelector("b")?.textContent)).toEqual(["Low-beta calm", "Frontal gamma"]);
    for (const o of exp) expect(within(o).getByText("Experimental")).toBeInTheDocument();
    expect(list.textContent).not.toMatch(/optical|fNIRS|HEG/i);
    fireEvent.click(opts[0]);
    expect(onChange).toHaveBeenCalledWith("alpha_theta");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Heart and Breath pickers hold the heart/breath protocols; Breath defaults to the resonance pacer", () => {
    const { unmount } = render(<ProtocolPicker follow="heart" value="" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Protocol/ }));
    expect(within(screen.getByRole("listbox", { name: "Heart protocols" })).getAllByRole("option")).toHaveLength(3);
    unmount();
    render(<ProtocolPicker follow="breath" value="" onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Protocol/ }).textContent).toMatch(/Resonance/);
  });

  it("the sensor strip: four contacts, AUX on while following Brain, PPG heart by default and HRV as an estimate", () => {
    render(strip({ follow: "heart", auxOn: false }));
    const s = screen.getByRole("group", { name: "Headset sensors" });
    for (const c of ["TP9", "AF7", "AF8", "TP10", "AUX"]) expect(within(s).getByText(c)).toBeInTheDocument();
    expect(within(s).getByText("Muse PPG · default")).toBeInTheDocument();
    expect(within(s).queryByText("PPG off while 5th electrode is on")).toBeNull();
    expect(within(s).getByText("HRV · estimate")).toBeInTheDocument();
    expect(within(s).getByText("64")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Signal clean");
    expect(screen.getByText("Muse 2 · 81%")).toBeInTheDocument();
  });

  it("following Brain (preset p20) turns PPG off: the heart tile says why it reads a dash", () => {
    render(strip({ heartBpm: null, hrvMs: null }));
    const s = screen.getByRole("group", { name: "Headset sensors" });
    expect(s.querySelector(".fb-sensor--aux")).toHaveAttribute("data-on");
    const heart = screen.getByTestId("strip-heart");
    expect(heart).toHaveTextContent("—");
    expect(within(heart).getByText("PPG off while 5th electrode is on")).toBeInTheDocument();
    expect(within(s).queryByText("Muse PPG · default")).toBeNull();
  });

  it("following Brain while the 5th electrode isn't proven: AUX stays off and the heart sensor stays on (prompt 31)", () => {
    render(strip({ auxOn: false, auxUnproven: true }));
    const aux = screen.getByText("AUX").closest(".fb-sensor") as HTMLElement;
    expect(aux).not.toHaveAttribute("data-on");
    expect(aux).toHaveTextContent("off · not proven yet");
    expect(within(screen.getByTestId("strip-heart")).getByText("Muse PPG · default")).toBeInTheDocument();
  });

  it("AUX stays visible but dimmed when following Heart or Breath", () => {
    render(strip({ follow: "heart", auxOn: false }));
    const aux = screen.getByText("AUX").closest(".fb-sensor") as HTMLElement;
    expect(aux).not.toHaveAttribute("data-on");
    expect(aux).toHaveTextContent("off · Heart");
  });

  it("if AUX sent nothing under p20, the tile says so and PPG is back on", () => {
    render(strip({ auxOn: false, auxFellBack: true }));
    const aux = screen.getByText("AUX").closest(".fb-sensor") as HTMLElement;
    expect(aux).not.toHaveAttribute("data-on");
    expect(aux).toHaveTextContent("no signal · PPG on");
  });

  it("a jaw clench marks the temporal sensors as muscle and pauses feedback; the panel counts events and says how it was tuned", () => {
    render(strip({ quality: { ...QUIET_QUALITY, jaw: true, jawEvents: 2, jawTotal: 5, blinks: 3 } }));
    expect(screen.getByRole("status")).toHaveTextContent("Jaw clench detected · feedback paused");
    expect(screen.getAllByText("muscle")).toHaveLength(2);
    expect(screen.getByText(/now · 2 events · 5 this session/)).toBeInTheDocument();
    expect(screen.getByText(/3 removed/)).toBeInTheDocument();
    expect(screen.getByText(/tuned on one recording of your own blinks and jaw clenches/)).toBeInTheDocument();
  });

  it("the motion gate is an always-on switch, not a protocol", () => {
    render(<MotionGateSetting />);
    const sw = screen.getByRole("switch", { name: /Pause feedback on movement, blinks and jaw clench/ });
    expect(sw).toBeChecked();
    expect(sw).toBeDisabled();
  });

  it("old saved session kinds stay readable: neuro and bio both open Feedback", () => {
    expect(migrateKind("neuro")).toBe("feedback");
    expect(migrateKind("bio")).toBe("feedback");
    expect(migrateKind("hemi")).toBe("hemi");
    expect(migrateKind("raw")).toBe("raw");
    expect(migrateKind("other")).toBeNull();
  });
});
