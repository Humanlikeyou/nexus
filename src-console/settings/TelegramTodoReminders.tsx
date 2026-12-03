import { useCallback, useEffect, useState } from "react";
import { invokeBound } from "../bridge";
import { InsetGroup, ListRow, Toggle } from "../ui";

/**
 * Mirrors proactive.rs (ProactiveSettings). The three snake_case keys are the shared contract with Hermes
 * (knowledge-base 10.x). Everything else rides along untouched, so saving here never drops a check-in setting.
 */
export type TodoReminderSettings = {
  nudges: { enabled: boolean; telegram: boolean; maxPerDay: number; quietFrom: string; quietTo: string };
  quiet_hours: string;
  max_todo_nudges_per_day: number;
  undated_nudge_after_days: number;
} & Record<string, unknown>;
type Call = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export const TODO_REMINDER_COPY = {
  title: "To-do reminders from Telegram Amara",
  toggle: "Telegram Amara reminds me about to-dos",
  subtitle: "Sent by Telegram Amara, not by this app. Only for to-dos marked Remind me on Telegram.",
  footer: "This app never sends to Telegram, and its own outbound sending stays off. The switch is saved to your proactive settings when you change it, and it also decides whether Life suggestions go to Telegram.",
  error: "Couldn't save that. Try again.",
  readError: "Couldn't read the reminder settings, so the switch stays greyed. Open Settings again to retry.",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Quiet 23:00-07:00 · up to 3 a day · undated to-dos after 3 days (Japan time)". */
export function reminderRulesLine(s: Pick<TodoReminderSettings, "quiet_hours" | "max_todo_nudges_per_day" | "undated_nudge_after_days">): string {
  return `Quiet ${s.quiet_hours} · up to ${s.max_todo_nudges_per_day} a day · undated to-dos after ${plural(s.undated_nudge_after_days, "day")} (Japan time)`;
}

/** Settings › To-do reminders. Reading creates nothing; the file is written only when the person flips the switch. */
export function TelegramTodoReminders({ call = invokeBound as Call }: { call?: Call }) {
  const [s, setS] = useState<TodoReminderSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const value = await call<TodoReminderSettings>("proactive_settings_get");
      if (value?.nudges && typeof value.quiet_hours === "string") { setS(value); setReadFailed(false); } else setReadFailed(true);
    } catch { setReadFailed(true); }
  }, [call]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of an external source on mount
  useEffect(() => { void load(); }, [load]);

  const flip = async (telegram: boolean) => {
    if (!s) return;
    setError(null);
    try {
      setS(await call<TodoReminderSettings>("proactive_settings_set", { settings: { ...s, nudges: { ...s.nudges, telegram } } }));
    } catch { setError(TODO_REMINDER_COPY.error); await load(); }
  };

  return (
    <InsetGroup title={TODO_REMINDER_COPY.title} footer={error ?? (readFailed && !s ? TODO_REMINDER_COPY.readError : TODO_REMINDER_COPY.footer)}>
      <ListRow title={TODO_REMINDER_COPY.toggle} subtitle={TODO_REMINDER_COPY.subtitle}
        accessory={<Toggle aria-label={TODO_REMINDER_COPY.toggle} checked={s?.nudges.telegram ?? false} disabled={!s} disabledReason="Reminder settings can't be read yet."
          onCheckedChange={(v) => { void flip(v); }} />} />
      {s && <ListRow title="When it reminds" subtitle={reminderRulesLine(s)} />}
    </InsetGroup>
  );
}
