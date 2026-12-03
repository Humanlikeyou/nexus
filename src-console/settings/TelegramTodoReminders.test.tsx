import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TODO_REMINDER_COPY, TelegramTodoReminders, reminderRulesLine, type TodoReminderSettings } from "./TelegramTodoReminders";

const settings = (telegram = true): TodoReminderSettings => ({
  checkin: { enabled: true, at: "22:00" }, habits: { enabled: true }, money: { enabled: true, weekday: "Sun", at: "19:00" },
  nudges: { enabled: true, telegram, maxPerDay: 2, quietFrom: "22:00", quietTo: "07:00" },
  quiet_hours: "23:00-07:00", max_todo_nudges_per_day: 3, undated_nudge_after_days: 3,
});

function fake(over: Partial<Record<string, unknown>> = {}) {
  const call = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd in over) { const v = over[cmd]; if (v instanceof Error) throw v; return v; }
    if (cmd === "proactive_settings_get") return settings();
    if (cmd === "proactive_settings_set") return (args as { settings: TodoReminderSettings }).settings;
    throw new Error(`unexpected ${cmd}`);
  });
  return call;
}
const sets = (call: ReturnType<typeof fake>) => call.mock.calls.filter((c) => c[0] === "proactive_settings_set");

describe("TelegramTodoReminders", () => {
  it("is labelled as reminders from Telegram Amara and shows the rules", async () => {
    render(<TelegramTodoReminders call={fake() as never} />);
    expect(screen.getByText(TODO_REMINDER_COPY.title)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).not.toBeDisabled());
    expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Quiet 23:00-07:00 · up to 3 a day · undated to-dos after 3 days (Japan time)")).toBeInTheDocument();
    expect(screen.getByText(/This app never sends to Telegram/)).toBeInTheDocument();
  });

  it("reading writes nothing: the file is saved only when the switch is flipped", async () => {
    const call = fake();
    render(<TelegramTodoReminders call={call as never} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).not.toBeDisabled());
    expect(sets(call)).toHaveLength(0);
    fireEvent.click(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle }));
    await waitFor(() => expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).toHaveAttribute("aria-checked", "false"));
    expect(sets(call)).toHaveLength(1);
    // The whole object goes back: check-ins and the three contract keys are kept, only nudges.telegram moves.
    expect(sets(call)[0][1]).toEqual({ settings: { ...settings(), nudges: { ...settings().nudges, telegram: false } } });
    expect(call.mock.calls.map((c) => c[0])).not.toContain("outbound_set");
  });

  it("stays greyed when the settings can't be read, and says so", async () => {
    render(<TelegramTodoReminders call={fake({ proactive_settings_get: new Error("x") }) as never} />);
    await waitFor(() => expect(screen.getByText(TODO_REMINDER_COPY.readError)).toBeInTheDocument());
    expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).toBeDisabled();
  });

  it("a failed save says so and re-reads", async () => {
    const call = fake({ proactive_settings_set: new Error("nope") });
    render(<TelegramTodoReminders call={call as never} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle }));
    await waitFor(() => expect(screen.getByText(TODO_REMINDER_COPY.error)).toBeInTheDocument());
    expect(screen.getByRole("switch", { name: TODO_REMINDER_COPY.toggle })).toHaveAttribute("aria-checked", "true");
  });

  it("words the rules with the right plural", () => {
    expect(reminderRulesLine({ quiet_hours: "22:00-06:00", max_todo_nudges_per_day: 1, undated_nudge_after_days: 1 })).toBe("Quiet 22:00-06:00 · up to 1 a day · undated to-dos after 1 day (Japan time)");
  });
});
