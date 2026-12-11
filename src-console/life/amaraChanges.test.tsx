// Decision 0090: what Amara changed on her own, with Undo.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { AmaraChanges } from "./AmaraChanges";

describe("Life › What Amara changed", () => {
  beforeEach(() => { invoke.mockReset(); (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__ = {}; });
  it("lists her changes and Undo puts one back", async () => {
    let undone = false;
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "amara_changes") return [{ at: "2026-12-11T03:00:00Z", summary: "Planned the week of 2026-12-07: 3 actions", undone, canUndo: true }];
      if (cmd === "amara_change_undo") { undone = true; return "Undid: Planned the week of 2026-12-07: 3 actions"; }
      throw new Error(cmd);
    });
    render(<AmaraChanges />);
    fireEvent.click(await screen.findByRole("button", { name: "Undo: Planned the week of 2026-12-07: 3 actions" }));
    expect(await screen.findByText(/^Undid: Planned the week/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Undone")).toBeInTheDocument());
    expect(invoke).toHaveBeenCalledWith("amara_change_undo", { at: "2026-12-11T03:00:00Z" }, undefined);
  });
});
