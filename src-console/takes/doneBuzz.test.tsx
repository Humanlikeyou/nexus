import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pulse = vi.fn();
vi.mock("../fitness/strapControl", () => ({ strapPulse: (n: number) => pulse(n) }));

import { sampleTakes } from "./adapters";
import { SuggestionBlock } from "./SuggestionBlock";

/** Taisun 2026-12-10: "Anytime i click done in the Amara's take i want the strap to buzz once". */
describe("Done in Amara's take buzzes the strap once", () => {
  beforeEach(() => pulse.mockClear());
  const suggestion = () => {
    const v = sampleTakes().today("neuro");
    if (v.state === "unwired" || v.value.kind !== "suggestion") throw new Error("no sample suggestion");
    return { ...v.value.suggestion, answer: { state: "waiting" as const } };
  };
  const answerOk = async () => ({ state: "live" as const, value: { ok: true as const } });

  it("a saved Done sends one buzz; Skipped and Not today send none", async () => {
    render(<SuggestionBlock s={suggestion()} detects onAnswer={answerOk} onUndo={answerOk} />);
    const bar = () => within(screen.getByRole("group", { name: /^Your answer:/ }));
    fireEvent.click(bar().getByRole("button", { name: "Skipped" }));
    await screen.findByRole("status");
    expect(pulse).not.toHaveBeenCalled();
    fireEvent.click(bar().getByRole("button", { name: "Done" }));
    await waitFor(() => expect(pulse).toHaveBeenCalledTimes(1));
    expect(pulse).toHaveBeenCalledWith(1);
  });

  it("no buzz when the answer wasn't saved", async () => {
    const unwired = async () => ({ state: "unwired" as const });
    render(<SuggestionBlock s={suggestion()} detects onAnswer={unwired} onUndo={unwired} />);
    fireEvent.click(within(screen.getByRole("group", { name: /^Your answer:/ })).getByRole("button", { name: "Done" }));
    await screen.findByRole("status");
    expect(pulse).not.toHaveBeenCalled();
  });
});
