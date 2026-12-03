// Raw data collector (NOOP #21): plain words for what `rawBatch` holds and for a bounded export.
import type { RawExport, RawFrames_Serialize } from "../bindings.gen";

export const RAW_WINDOWS = [
  { value: "15", label: "15 min" },
  { value: "60", label: "1 hour" },
  { value: "360", label: "6 hours" },
] as const;
export type RawWindow = (typeof RAW_WINDOWS)[number]["value"];

export const RAW_EMPTY = "No raw strap frames yet. Amara keeps them when it syncs the strap itself, and Import all history brings in any NOOP kept.";
export const RAW_LIVE_NOTE = "Live 100 Hz motion capture talks to the strap, so it stays off while NOOP owns the strap.";

/** Bounded motion recordings (NOOP's Raw Data Collector): the strap streams raw motion until the end, then stops. */
export const MOTION_LENGTHS = [
  { value: "30", label: "30 s" },
  { value: "60", label: "1 min" },
  { value: "300", label: "5 min" },
] as const;
export type MotionLength = (typeof MOTION_LENGTHS)[number]["value"];
export const MOTION_NOTE = "Records the strap's raw motion stream for the length you pick, then stops by itself and keeps it here for export. Nothing records unless you start it.";

/** "Recording · 412 frames · stops in 0:42" while a recording runs; null otherwise. */
export function motionLine(s: { motionUntil: number | null; motionFrames: number } | null | undefined, nowS: number): string | null {
  if (!s || s.motionUntil == null) return null;
  const left = Math.max(0, Math.round(s.motionUntil - nowS));
  return `Recording · ${s.motionFrames.toLocaleString("en-US")} frames · stops in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

const when = (ts: number | null | undefined) =>
  ts == null ? "—" : new Date(ts * 1000).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST";

export function sizeLabel(bytes: number | null | undefined): string {
  const b = typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (b >= 1_000_000) return `${(b / 1_000_000).toFixed(1)} MB`;
  if (b >= 1_000) return `${Math.round(b / 1_000)} KB`;
  return `${b} B`;
}

export type RawFigure = { label: string; value: string };

export function rawFigures(r: RawFrames_Serialize): RawFigure[] {
  return [
    { label: "Batches", value: r.batches.toLocaleString("en-US") },
    { label: "Frames", value: r.frames.toLocaleString("en-US") },
    { label: "Size", value: sizeLabel(r.bytes) },
    { label: "Covers", value: r.firstTs != null && r.lastTs != null ? `${when(r.firstTs)} to ${when(r.lastTs)}` : "—" },
  ];
}

export const hasRaw = (r: RawFrames_Serialize | null | undefined) => !!r && r.batches > 0 && r.lastTs != null;

/** File name for the newest `minutes` of raw data, by the Tokyo time it ends. */
export function rawExportName(ex: Pick<RawExport, "toTs">, minutes: RawWindow): string {
  const d = new Date(ex.toTs * 1000 + 9 * 3600_000).toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  return `amara-raw-${d}-${minutes}min.csv`;
}

/** What the person sees after a save: where it went, what it holds, and if the size cap cut it short. */
export function rawSavedMessage(path: string, ex: RawExport): string {
  const what = `${ex.batches.toLocaleString("en-US")} ${ex.batches === 1 ? "batch" : "batches"}, ${sizeLabel(ex.bytes)} of frames`;
  const cut = ex.truncated ? ` The 6 MB limit stopped it at ${when(ex.coveredTo)}; pick a shorter window for the rest.` : "";
  return `Saved to ${path} · ${what}.${cut}`;
}
