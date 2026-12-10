// Taisun 2026-12-10: the "Synced" notice "doesn't go away … it should go away with some type of animation after maybe
// a second or two".
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE_EXIT_MS, NoticeToast, noticeLife } from "./NoticeToast";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("the bottom notice", () => {
  it("Synced fades out after 2 s and is gone right after", () => {
    const done = vi.fn();
    render(<NoticeToast text="Synced · the strap is sending its newest readings" onDone={done} />);
    const el = screen.getByText(/^Synced/).closest(".field-notice")!;
    expect(el).not.toHaveAttribute("data-leaving");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(el).toHaveAttribute("data-leaving", "true");
    expect(done).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NOTICE_EXIT_MS); });
    expect(done).toHaveBeenCalledTimes(1);
  });
  it("other notices stay 3.5 s, one with a link 5 s, and work in progress waits to be replaced", () => {
    expect(noticeLife("Muse connected", false)).toBe(3500);
    expect(noticeLife("Synced", true)).toBe(5000);
    expect(noticeLife("Backup in progress", false)).toBeNull();
    const done = vi.fn();
    render(<NoticeToast text="Backup in progress" onDone={done} />);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(done).not.toHaveBeenCalled();
  });
});
