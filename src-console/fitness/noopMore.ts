import { commands as bound } from "../bindings.gen";
import type { BatteryPoint_Serialize, JournalEntry_Serialize, LucidSummary_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { failureState, type Load } from "./noopData";

/** NOOP integration: loaders for the Journal, Lucid and Strap tabs (same Load states as the other Fitness tabs). */
export type JournalEntry = JournalEntry_Serialize;
export type LucidSummary = LucidSummary_Serialize;
export type BatteryPoint = BatteryPoint_Serialize;
export type WhoopSyncStatus = WhoopSyncStatus_Serialize;

export async function loadJournal(days: number): Promise<Load<JournalEntry[]>> {
  try {
    const rows = await bound.noopJournal(days);
    return rows.length ? { state: "live", value: rows } : { state: "empty" };
  } catch (e) {
    return { state: failureState(e) };
  }
}

export async function loadLucid(): Promise<Load<LucidSummary>> {
  try {
    const s = await bound.noopLucidSummary();
    return s.events ? { state: "live", value: s } : { state: "empty" };
  } catch (e) {
    return /No Lucid/i.test(String(e)) ? { state: "empty" } : { state: failureState(e) };
  }
}

export type StrapData = { battery: BatteryPoint[]; sync: WhoopSyncStatus };
export async function loadStrap(): Promise<Load<StrapData>> {
  try {
    const [battery, sync] = await Promise.all([bound.noopBatteryHistory(14).catch(() => [] as BatteryPoint[]), bound.whoopSyncStatus()]);
    return { state: "live", value: { battery, sync } };
  } catch (e) {
    return { state: failureState(e) };
  }
}

/** One row per question across the range: how often it was a yes, newest note, and numeric average. */
export type JournalHabit = { question: string; days: number; yes: number; avg: number | null; lastNote: string | null };
export function journalHabits(rows: JournalEntry[]): JournalHabit[] {
  const by = new Map<string, JournalHabit & { sum: number; n: number }>();
  for (const r of rows) {
    const h = by.get(r.question) ?? { question: r.question, days: 0, yes: 0, avg: null, lastNote: null, sum: 0, n: 0 };
    h.days += 1;
    if (r.answeredYes) h.yes += 1;
    if (typeof r.numericValue === "number") { h.sum += r.numericValue; h.n += 1; }
    if (!h.lastNote && r.notes) h.lastNote = r.notes; // rows arrive newest first
    by.set(r.question, h);
  }
  return [...by.values()].map(({ sum, n, ...h }) => ({ ...h, avg: n ? sum / n : null })).sort((a, b) => b.yes - a.yes || a.question.localeCompare(b.question));
}

/** Plain words for the sync state; never a raw backend string beyond the gate reasons Rust wrote for people. */
export function syncLabel(s: WhoopSyncStatus): string {
  switch (s.state) {
    case "live": return "Connected · live";
    case "syncing": return "Syncing history";
    case "scanning": return "Looking for your strap";
    case "connecting": return "Connecting";
    case "waiting": return "Waiting to reconnect";
    case "blocked": return "Paused";
    default: return "NOOP still syncs your strap";
  }
}
