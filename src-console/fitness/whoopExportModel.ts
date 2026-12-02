import type { ExportCounts, ExportReport } from "../bindings.gen";

/** What the WHOOP export sheet shows, worked out from the report the backend returns (preview or result). */
export type ExportRow = { key: "days" | "sleeps" | "workouts" | "journal"; label: string; found: number; added: number; before: number; kept: number; skipped: number };

const LABELS: Array<[ExportRow["key"], string]> = [["days", "Days"], ["sleeps", "Sleeps"], ["workouts", "Workouts"], ["journal", "Journal answers"]];

export function exportRows(r: ExportReport): ExportRow[] {
  return LABELS.map(([key, label]) => {
    const c: ExportCounts = r[key];
    return { key, label, found: c.found, added: c.added, before: c.unchanged + c.updated, kept: c.keptExisting, skipped: c.invalid };
  });
}

/** "Jan 2, 2024" from a yyyy-mm-dd day, without a time zone shift. */
export function dayText(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function rangeText(r: ExportReport): string {
  const a = dayText(r.firstDay), b = dayText(r.lastDay);
  return a && b ? (a === b ? a : `${a} – ${b}`) : "";
}

export const totalAdded = (r: ExportReport) => r.days.added + r.sleeps.added + r.workouts.added + r.journal.added;
export const totalRefreshed = (r: ExportReport) => r.days.updated + r.sleeps.updated + r.workouts.updated + r.journal.updated;
export const totalKept = (r: ExportReport) => r.days.keptExisting + r.sleeps.keptExisting + r.workouts.keptExisting + r.journal.keptExisting;
export const totalFound = (r: ExportReport) => r.days.found + r.sleeps.found + r.workouts.found + r.journal.found;

/** The one-line verdict above the table. */
export function verdict(r: ExportReport): string {
  const added = totalAdded(r), refreshed = totalRefreshed(r), kept = totalKept(r);
  if (!r.applied) {
    if (added + refreshed === 0) return totalFound(r) === 0 ? "There is nothing in this export Amara can read." : "Everything in this export is already in Amara. Nothing new to import.";
    return `${added.toLocaleString("en-US")} new ${added === 1 ? "row" : "rows"} will be added${refreshed ? ` and ${refreshed.toLocaleString("en-US")} refreshed` : ""}${kept ? `. ${kept.toLocaleString("en-US")} stay as they are because the strap or NOOP already has them` : ""}.`;
  }
  return `Added ${added.toLocaleString("en-US")} ${added === 1 ? "row" : "rows"}${refreshed ? `, refreshed ${refreshed.toLocaleString("en-US")}` : ""}${kept ? `, kept ${kept.toLocaleString("en-US")} the strap or NOOP already had` : ""}.`;
}

export const canImport = (r: ExportReport) => totalAdded(r) + totalRefreshed(r) > 0;

export type ExportStage = "reading" | "days" | "sleeps" | "workouts" | "journal" | "saving";
const STAGE_WORDS: Record<string, string> = { reading: "Reading the export", days: "Saving days", sleeps: "Saving sleeps", workouts: "Saving workouts", journal: "Saving journal answers", saving: "Finishing" };
export function stageText(stage: string, done: number, total: number): string {
  const w = STAGE_WORDS[stage] ?? "Importing";
  return total > 0 ? `${w}: ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}` : `${w}…`;
}

/** The status line under the import button after a previous import. */
export function lastText(r: ExportReport | null | undefined): string | null {
  if (!r || !r.applied) return null;
  const when = new Date(r.finishedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Tokyo" });
  return `Last WHOOP export: ${when} (JST), ${totalAdded(r).toLocaleString("en-US")} rows added${rangeText(r) ? `, ${rangeText(r)}` : ""}.`;
}
