import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button, Toggle } from ".";

describe("disabledReason", () => {
  it("is a tooltip and the accessible description while disabled", () => {
    render(<><Button disabled disabledReason="Pick a mood first.">Save</Button><Toggle aria-label="Relay" checked={false} onCheckedChange={() => undefined} disabled disabledReason="Add a key first." /></>);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveAttribute("title", "Pick a mood first.");
    expect(save).toHaveAccessibleDescription("Pick a mood first.");
    expect(screen.getByRole("switch", { name: "Relay" })).toHaveAccessibleDescription("Add a key first.");
  });
  it("says nothing while the control is enabled", () => {
    render(<Button disabledReason="Pick a mood first.">Save</Button>);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).not.toHaveAttribute("title");
    expect(save).not.toHaveAccessibleDescription();
  });
});
