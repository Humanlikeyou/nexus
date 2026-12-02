import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Select, segmentedFits } from "./index";

const OPTIONS = [{ value: "off", label: "Recording only" }, { value: "alpha", label: "Alpha up" }, { value: "smr", label: "SMR" }, { value: "theta", label: "Theta" }, { value: "beta", label: "Beta" }];

describe("Select (design-1202 round 4: a macOS menu, or segments for 2–4 short choices)", () => {
  it("is a labelled combobox that opens a listbox of the options and picks one", () => {
    const onChange = vi.fn();
    render(<Select label="Protocol" value="off" onChange={onChange} options={OPTIONS} description="Locked during a session." />);
    const trigger = screen.getByRole("combobox", { name: "Protocol" });
    expect(trigger).toHaveAccessibleDescription("Locked during a session.");
    expect(trigger).toHaveTextContent("Recording only");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox", { name: "Protocol" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["Recording only", "Alpha up", "SMR", "Theta", "Beta"]);
    expect(within(list).getByRole("option", { name: "Recording only" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(list).getByRole("option", { name: "SMR" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: { value: "smr" } }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("works from the keyboard: arrows move, Enter picks, Escape closes without a change, typing jumps", () => {
    const onChange = vi.fn();
    render(<Select label="Protocol" value="off" onChange={onChange} options={OPTIONS} />);
    const trigger = screen.getByRole("combobox", { name: "Protocol" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list.getAttribute("aria-activedescendant")).toBe(within(list).getByRole("option", { name: "Alpha up" }).id);
    fireEvent.keyDown(list, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "t" });
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: { value: "theta" } }));
  });

  it("closes on a press outside", () => {
    render(<div><button type="button">Elsewhere</button><Select label="Protocol" value="off" onChange={() => {}} options={OPTIONS} /></div>);
    fireEvent.click(screen.getByRole("combobox", { name: "Protocol" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    act(() => { fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" })); });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("two to four short choices become a segmented control with arrow keys", () => {
    const onChange = vi.fn();
    render(<Select label="Unit" value="kg" onChange={onChange} options={[{ value: "kg", label: "kg" }, { value: "lb", label: "lb" }]} />);
    const group = screen.getByRole("radiogroup", { name: "Unit" });
    expect(within(group).getByRole("radio", { name: "kg" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(within(group).getByRole("radio", { name: "kg" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: { value: "lb" } }));
    expect(segmentedFits([{ value: "", label: "None" }, { value: "a", label: "A" }])).toBe(false);
    expect(segmentedFits(OPTIONS)).toBe(false);
  });

  it("can be disabled and hide its label visually", () => {
    render(<Select label="Protocol" hideLabel disabled value="off" onChange={() => {}} options={OPTIONS} />);
    expect(screen.getByRole("combobox", { name: "Protocol" })).toBeDisabled();
    expect(screen.getByText("Protocol")).toHaveClass("ui-visually-hidden");
  });
});
