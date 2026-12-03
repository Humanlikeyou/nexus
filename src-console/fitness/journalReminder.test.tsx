import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
// The snapshot loader readAlertExtra also calls is outside this test; it is stubbed so only noop_journal matters.
vi.mock("../lib/noopSnapshot", () => ({ readSnapshot: () => Promise.resolve(null) }));

import { readAlertExtra } from "./alertInputs";
import { HealthNotificationsCard } from "./NoopPages";
import { inAppAlerts, jstDay, NOTIF_KINDS, notifPrefs, notifyTargets } from "./noopPagesModel";

beforeEach(() => invoke.mockReset());
/** Sane empty answers for everything readAlertExtra reads, with noop_journal returning `rows`. */
const extras = (rows: unknown) => (cmd?: string) => Promise.resolve(
  cmd === "noop_journal" ? rows : cmd === "whoop_sleep_debt" ? { ok: false, debtMin: null, needMin: null } : cmd === "noop_battery_history" || cmd === "noop_intake_log" || cmd === "noop_sleep_windows" ? [] : null);

describe("Journal reminder (NOOP JournalReminderCard)", () => {
  it("a quiet evening nudge only when today has no journal answers", () => {
    const journal = (x: Parameters<typeof inAppAlerts>[0]) => inAppAlerts(x).filter((a) => a.id === "journal");
    expect(journal({ stress: null, illness: null, journalToday: false, hour: 19 })).toEqual([{ id: "journal", tone: "neutral", title: "Log today's journal", body: "No answers for today yet. A few taps in What moves you." }]);
    expect(journal({ stress: null, illness: null, journalToday: false, hour: 12 })).toEqual([]);
    expect(journal({ stress: null, illness: null, journalToday: true, hour: 21 })).toEqual([]);
    expect(journal({ stress: null, illness: null, journalToday: null, hour: 21 })).toEqual([]);
  });

  it("has its own switch with the other health alerts, on by default, and the off switch stops it", () => {
    expect(NOTIF_KINDS.filter((k) => k.id === "journal")).toEqual([{ id: "journal", label: "Journal reminder" }]);
    const alert = inAppAlerts({ stress: null, illness: null, journalToday: false, hour: 20 });
    expect(notifyTargets(alert, notifPrefs(null), true).map((a) => a.id)).toContain("journal");
    expect(notifyTargets(alert, notifPrefs(JSON.stringify({ journal: false })), true).map((a) => a.id)).not.toContain("journal");
  });

  it("reads today's answers from noop_journal", async () => {
    const today = jstDay(new Date());
    invoke.mockImplementation(extras([{ day: today, question: "Caffeine", answeredYes: true, notes: null, numericValue: null }]));
    expect((await readAlertExtra()).journalToday).toBe(true);
    invoke.mockImplementation(extras([{ day: "2020-01-01", question: "Caffeine", answeredYes: true, notes: null, numericValue: null }]));
    expect((await readAlertExtra()).journalToday).toBe(false);
  });

  it("the switch shows in Settings › Notifications' health alerts", () => {
    invoke.mockImplementation(extras([]));
    render(<HealthNotificationsCard />);
    expect(screen.getByRole("switch", { name: "Journal reminder" })).toBeInTheDocument();
  });
});
