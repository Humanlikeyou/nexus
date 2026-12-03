import { describe, expect, it, vi } from "vitest";
import { GENERIC_ERROR, NOT_ALLOWED, friendlyError } from "./friendlyError";

describe("friendlyError", () => {
  it("logs the raw detail and shows plain words", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(friendlyError("Crew start failed (429): too many running crews", "Crews couldn't start.")).toBe("Crews couldn't start.");
    expect(friendlyError(new Error("Python not found at /nope"))).toBe(GENERIC_ERROR);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0].join(" ")).toContain("429");
    warn.mockRestore();
  });
  it("names a declined approval and a permission that is off", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(friendlyError("declined: Denied in the native approval dialog.")).toBe("Cancelled in the approval dialog. Nothing was changed.");
    expect(friendlyError("not permitted: model may not read_approved_context")).toBe(NOT_ALLOWED);
  });
  it("lets an already-plain sentence through, never a technical one", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(friendlyError("Another workout is still open. Finish or end it first.")).toBe("Another workout is still open. Finish or end it first.");
    expect(friendlyError("Error: ENOENT /Users/x/y.")).toBe(GENERIC_ERROR);
  });
});
