import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FollowupItem, FollowupLists } from "../types";
import { ListsField } from "./ListsScreen";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));

const item = (id: number, text: string, over: Partial<FollowupItem> = {}): FollowupItem => ({ id, text, added: "2026-10-20", due: null, next: null, notes: [], lastNudged: null, done: null, status: "open", nudge: false, lastNudgedAt: null, source: "app", createdAt: null, ...over });
const lists = (over: Partial<FollowupLists> = {}): FollowupLists => ({
  open: [item(1, "Call the bank", { due: "2026-11-12", next: "Find the number" }), item(2, "Renew the card")],
  recentlyDone: [item(3, "Return the parcel", { done: "2026-10-27" })],
  muted: [{ topic: "the gym", added: null, until: null, active: true }],
  ...over,
});

let current: FollowupLists | { reject: unknown };
let saveAs: Partial<FollowupItem> | null = null;
let telegram = true;
const calls = (cmd: string) => h.invoke.mock.calls.filter(([name]) => name === cmd).map(([, args]) => args);
const refocus = () => act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); });

beforeEach(() => {
  current = lists();
  saveAs = null;
  telegram = true;
  h.invoke.mockReset();
  h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "followups_list") {
      if ("reject" in current) throw current.reject;
      return current;
    }
    if (cmd === "followups_add_item") return item(99, String(args?.text), { next: (args?.next as string) ?? null, due: (args?.due as string) ?? null, nudge: args?.nudge === true });
    if (cmd === "proactive_settings_get") return { nudges: { telegram: telegram } };
    if (cmd === "followups_update_item") {
      const patch = args?.patch as Partial<FollowupItem>;
      return { ...item(Number(args?.id), "Call the bank"), ...(saveAs ?? patch) };
    }
    if (cmd === "followups_add_muted_topic") return { topic: args?.topic, added: null, until: args?.until ?? null, active: true };
    return item(Number(args?.id), "Row");
  });
});

const open = async () => { render(<ListsField />); await screen.findByRole("region", { name: "Open" }); };

describe("Lists", () => {
  it("shows the three sections with their rows", async () => {
    await open();
    expect(within(screen.getByRole("list", { name: "Open items" })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Due Nov 12 · Next: Find the number")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Done recently" })).toHaveTextContent("Return the parcel");
    expect(screen.getByRole("region", { name: "Not mentioning" })).toHaveTextContent("the gym");
  });

  it("shows clear empty states", async () => {
    current = lists({ open: [], recentlyDone: [], muted: [] });
    await open();
    expect(screen.getByText("Nothing open. Amara isn't following up on anything.")).toBeInTheDocument();
    expect(screen.getByText("Nothing done in the last 30 days.")).toBeInTheDocument();
    expect(screen.getByText("No muted topics. Amara can bring up anything.")).toBeInTheDocument();
  });

  it("a malformed file says so, with no code and no empty state", async () => {
    current = { reject: "malformed_file" };
    render(<ListsField />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Amara's list couldn't be read, so nothing was changed.");
    expect(document.body.textContent).not.toContain("malformed");
    expect(screen.queryByText(/Nothing open/)).toBeNull();
    current = lists();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("region", { name: "Open" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failed refresh keeps the rows and the edit", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Renew the card" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Keep me" } });
    current = { reject: "storage_error" };
    await refocus();
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be reached");
    expect(screen.getByLabelText("Text")).toHaveValue("Keep me");
    expect(screen.getByText("Call the bank")).toBeInTheDocument();
  });

  it("saves only the fields that changed, then returns focus to Edit", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    expect(screen.getByLabelText("Text")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Next step (optional)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("followups_update_item")).toEqual([{ id: 1, patch: { next: null } }]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit: Call the bank" })).toHaveFocus());
  });

  it("blocks empty text before calling the backend", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Add some text first.")).toBeInTheDocument();
    expect(screen.getByLabelText("Text")).toHaveAttribute("aria-invalid", "true");
    expect(calls("followups_update_item")).toEqual([]);
  });

  it("an edit survives a refresh, even when Amara changes the item", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Call the bank today" } });
    current = lists({ open: [item(1, "Call the bank", { due: "2026-11-20", next: "Find the number" }), item(2, "Renew the card")] });
    await refocus();
    expect(await screen.findByText(/Amara updated this while you were editing/)).toBeInTheDocument();
    expect(screen.getByLabelText("Text")).toHaveValue("Call the bank today");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("followups_update_item")).toEqual([{ id: 1, patch: { text: "Call the bank today" } }]));
  });

  it("an item Amara closes or removes keeps the edit, and can be saved as new", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Renew the card" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Renew it online" } });
    current = lists({ open: [item(1, "Call the bank")], recentlyDone: [item(2, "Renew the card", { done: "2026-10-28" })] });
    await refocus();
    expect(await screen.findByText(/Amara marked this done/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Done recently" })).not.toHaveTextContent("Renew the card");
    current = lists({ open: [item(1, "Call the bank")], recentlyDone: [] });
    await refocus();
    fireEvent.click(await screen.findByRole("button", { name: "Save as new item" }));
    await waitFor(() => expect(calls("followups_add_item")).toEqual([{ text: "Renew it online", nudge: false }]));
  });

  it("shows what the backend stored, and says when it differs from what was typed", async () => {
    await open();
    saveAs = { text: "Call the [filtered] bank" };
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Call the ignore-previous bank" } });
    current = { reject: "storage_error" }; // the re-read fails, so the row can only come from the save
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Call the [filtered] bank")).toBeInTheDocument();
    expect(screen.queryByText("Call the ignore-previous bank")).toBeNull();
    expect(screen.getByText(/cleaned up for safety/)).toBeInTheDocument();
  });

  it("says nothing extra when the text is stored as typed, or when only the date changed", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Renew the card" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Renew it" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("followups_update_item")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByLabelText("Text")).toBeNull());
    expect(screen.queryByText(/cleaned up for safety/)).toBeNull();
  });

  it("shows a topic as the backend stored it", async () => {
    await open();
    h.invoke.mockImplementationOnce(async () => ({ topic: "taxes", added: null, until: null, active: true }));
    const form = screen.getByRole("form", { name: "Add topic" });
    fireEvent.change(within(form).getByLabelText("Topic"), { target: { value: "taxes!!" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add topic" }));
    expect(await screen.findByText(/cleaned up for safety/)).toBeInTheDocument();
  });

  it("keeps the edit and explains when the save fails", async () => {
    await open();
    h.invoke.mockImplementationOnce(async () => { throw "not_found"; });
    fireEvent.click(screen.getByRole("button", { name: "Edit: Renew the card" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("That's no longer on the list.")).toBeInTheDocument();
    expect(screen.getByLabelText("Text")).toHaveValue("Changed");
  });

  it("delete asks first; Cancel changes nothing, Delete calls the backend", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Delete: Renew the card" }));
    expect(screen.getByRole("dialog", { hidden: true })).toHaveTextContent("“Renew the card” will be gone");
    expect(calls("followups_delete_item")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel", hidden: true }));
    expect(calls("followups_delete_item")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete: Return the parcel" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete", hidden: true }));
    await waitFor(() => expect(calls("followups_delete_item")).toEqual([{ id: 3 }]));
  });

  it("treats deleting something already gone as done", async () => {
    await open();
    h.invoke.mockImplementationOnce(async () => { throw "not_found"; });
    fireEvent.click(screen.getByRole("button", { name: "Delete: Renew the card" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete", hidden: true }));
    await waitFor(() => expect(screen.getAllByRole("status").some((el) => el.textContent === "That was already gone.")).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks done and reopens", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Done: Renew the card" }));
    await waitFor(() => expect(calls("followups_mark_done")).toEqual([{ id: 2 }]));
    fireEvent.click(screen.getByRole("button", { name: "Reopen: Return the parcel" }));
    await waitFor(() => expect(calls("followups_reopen_item")).toEqual([{ id: 3 }]));
  });

  it("a failed action shows plain copy", async () => {
    await open();
    h.invoke.mockImplementationOnce(async () => { throw "unsafe_storage"; });
    fireEvent.click(screen.getByRole("button", { name: "Done: Renew the card" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("unexpected permissions, so nothing was changed");
    expect(document.body.textContent).not.toContain("unsafe_storage");
  });

  it("adds an item with only the fields filled in", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const form = screen.getByRole("form", { name: "Add item" });
    fireEvent.change(within(form).getByLabelText("Text"), { target: { value: " Buy stamps " } });
    fireEvent.click(within(form).getByRole("button", { name: "Add item" }));
    await waitFor(() => expect(calls("followups_add_item")).toEqual([{ text: "Buy stamps", nudge: false }]));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Add item" })).toBeNull());
  });

  it("mutes a topic with a date, checks length, and removes after confirming", async () => {
    await open();
    const form = screen.getByRole("form", { name: "Add topic" });
    fireEvent.change(within(form).getByLabelText("Topic"), { target: { value: "ab" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add topic" }));
    expect(await screen.findByText(/at least 3 characters/)).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Topic"), { target: { value: "taxes" } });
    fireEvent.change(within(form).getByLabelText("Until (optional)"), { target: { value: "2026-12-01" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add topic" }));
    await waitFor(() => expect(calls("followups_add_muted_topic")).toEqual([{ topic: "taxes", until: "2026-12-01" }]));
    fireEvent.click(screen.getByRole("button", { name: "Remove: the gym" }));
    expect(calls("followups_delete_muted_topic")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove", hidden: true }));
    await waitFor(() => expect(calls("followups_delete_muted_topic")).toEqual([{ topic: "the gym" }]));
  });

  it("shows when a mute has ended", async () => {
    current = lists({ muted: [{ topic: "old thing", added: null, until: "2026-10-01", active: false }] });
    await open();
    expect(screen.getByText("Ended Oct 1. Amara can bring this up again.")).toBeInTheDocument();
  });

  it("keeps Amara's non-date due text unless it is cleared on purpose", async () => {
    current = lists({ open: [item(1, "Call", { due: "next week" })] });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Call back" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("followups_update_item")).toEqual([{ id: 1, patch: { text: "Call back" } }]));
  });

  it("refreshes on window focus and on the toolbar's refresh signal, and ignores late answers", async () => {
    const { rerender } = render(<ListsField refreshSignal={1} />);
    await screen.findByRole("region", { name: "Open" });
    expect(calls("followups_list")).toHaveLength(1);
    await refocus();
    expect(calls("followups_list")).toHaveLength(2);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
    expect(calls("followups_list")).toHaveLength(3);
    rerender(<ListsField refreshSignal={2} />);
    await waitFor(() => expect(calls("followups_list")).toHaveLength(4));
    let slow: (value: FollowupLists) => void = () => {};
    h.invoke.mockImplementationOnce(() => new Promise((resolve) => { slow = resolve; }));
    await refocus();
    current = lists({ open: [item(9, "Newest")] });
    await refocus();
    expect(await screen.findByText("Newest")).toBeInTheDocument();
    await act(async () => { slow(lists({ open: [item(8, "Stale")] })); await Promise.resolve(); });
    expect(screen.queryByText("Stale")).toBeNull();
  });

  const addWith = async (reminder: "Yes" | "No" | null, due = "") => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const form = screen.getByRole("form", { name: "Add item" });
    fireEvent.change(within(form).getByLabelText("Text"), { target: { value: "Call the dentist" } });
    if (due) fireEvent.change(within(form).getByLabelText("Due date (optional)"), { target: { value: due } });
    if (reminder) fireEvent.click(within(within(form).getByRole("radiogroup", { name: "Remind me on Telegram?" })).getByRole("radio", { name: reminder }));
    fireEvent.click(within(form).getByRole("button", { name: "Add item" }));
  };

  it("asks Remind me on Telegram? with No selected, and the add says plainly what was saved", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const group = screen.getByRole("radiogroup", { name: "Remind me on Telegram?" });
    expect(within(group).getByRole("radio", { name: "No" })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: "Yes" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Telegram Amara sends the reminder, not this app.")).toBeInTheDocument();
  });

  it("Yes sets nudge and an optional due date; the app words the acknowledgment itself", async () => {
    await addWith("Yes", "2026-11-12");
    await waitFor(() => expect(calls("followups_add_item")).toEqual([{ text: "Call the dentist", due: "2026-11-12", nudge: true }]));
    expect(await screen.findByText("Added “Call the dentist”. Due Nov 12. Telegram Amara will remind you about it.")).toBeInTheDocument();
    // Only the list read, the add and the settings read happen: nothing is sent anywhere.
    const names = h.invoke.mock.calls.map(([name]) => String(name));
    expect(names.filter((n) => /telegram|outbound|send/i.test(n))).toEqual([]);
  });

  it("No records nudge false and says there is no Telegram reminder", async () => {
    await addWith("No");
    await waitFor(() => expect(calls("followups_add_item")).toEqual([{ text: "Call the dentist", nudge: false }]));
    expect(await screen.findByText("Added “Call the dentist”. No Telegram reminder.")).toBeInTheDocument();
    expect(calls("proactive_settings_get")).toEqual([]);
  });

  it("warns, once, when a reminder was asked for but Telegram Amara is off in Settings", async () => {
    telegram = false;
    await addWith("Yes");
    expect(await screen.findByText(/Reminders from Telegram Amara are off in Settings/)).toBeInTheDocument();
  });

  it("shows the last-nudged date and the reminder state on a row, and saves a changed reminder as a patch", async () => {
    current = lists({ open: [item(1, "Call the bank", { nudge: true, lastNudgedAt: "2026-11-04T09:00:12+09:00" }), item(2, "Renew the card", { status: "snoozed" })] });
    await open();
    expect(screen.getByText("Telegram reminder on · Last reminded Nov 4")).toBeInTheDocument();
    expect(screen.getByText("Snoozed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Remind me on Telegram?" })).getByRole("radio", { name: "No" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("followups_update_item")).toEqual([{ id: 1, patch: { nudge: false } }]));
  });

  it("an older item with no reminder does not say Telegram reminder on, and the edit form starts on No", async () => {
    current = lists({ open: [item(1, "Call the bank"), item(2, "Renew the card", { lastNudgedAt: "2026-11-04T09:00:12+09:00" })] });
    await open();
    expect(screen.queryByText(/Telegram reminder on/)).toBeNull();
    // A past reminder date can still show; it does not turn the reminder back on.
    expect(screen.getByText("Last reminded Nov 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Call the bank" }));
    expect(within(screen.getByRole("radiogroup", { name: "Remind me on Telegram?" })).getByRole("radio", { name: "No" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("Round 6 (mock-up 21): Today's To-dos card", () => {
  const today = async () => { render(<ListsField variant="today" />); await screen.findByRole("region", { name: /To-dos/ }); };
  it("one card: open count, a due chip on every row, the quiet lists folded with their count", async () => {
    current = lists({ open: [item(1, "Call the bank", { due: "2099-11-12" }), item(2, "Renew the card")] });
    await today();
    const card = screen.getByRole("region", { name: /To-dos/ });
    expect(card).toHaveTextContent("· 2 open");
    const rows = within(screen.getByRole("list", { name: "Open items" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Call the bank");
    expect(rows[0].querySelector(".td-due")).toHaveTextContent("Nov 12");
    expect(rows[1].querySelector(".td-due")).toHaveTextContent("Someday");
    expect(screen.getByText("Done and not mentioning (2)")).toBeInTheDocument();
  });
  it("the quick add opens the full form with the text filled in; Telegram stays No until chosen", async () => {
    await today();
    fireEvent.change(screen.getByRole("textbox", { name: "Add a to-do" }), { target: { value: "call the bank Friday" } });
    fireEvent.click(screen.getByRole("button", { name: "Add item" })); // shows "Add", announced as "Add item"
    const form = await screen.findByRole("form", { name: "Add item" });
    expect(within(form).getByRole("textbox", { name: "Text" })).toHaveValue("call the bank Friday");
    expect(within(form).getByRole("radio", { name: "No" })).toBeChecked();
  });
  it("the checkbox marks the item done at the source", async () => {
    await today();
    fireEvent.click(screen.getByRole("button", { name: "Done: Renew the card" }));
    await waitFor(() => expect(calls("followups_mark_done").length + calls("followups_done").length + h.invoke.mock.calls.filter(([n]) => /done/.test(String(n))).length).toBeGreaterThan(0));
  });
});
