// Settings › Health data › On this Mac › Export CSV: one file, one row per day, every daily number the health store
// holds (the columns `noop_metric_catalog` lists). The nine Trends measures come first, under the store's own column
// names; then the other daily columns, then NOOP's derived series. Daily values only: the raw 1 Hz heart-rate and
// beat-to-beat tables are never exported here. Up to 10 years (the reader's limit). Trends keeps its own export.
import type { MetricKeyInfo } from "../bindings.gen";
import { trendsCsv } from "./noopPagesModel";

/** The store columns behind the nine Trends measures, in Trends' order. */
export const TREND_COLUMNS = ["recovery", "avgHrv", "restingHr", "respRateBpm", "spo2Pct", "strain", "totalSleepMin", "steps", "activeKcalEst"] as const;
/** noop_metric_any's longest window. */
export const EXPORT_DAYS = 3650;

export type ExportColumn = { key: string; source: string; header: string };

/** Catalog → columns: Trends' measures first, then the other daily columns, then series; empty ones are skipped. */
export function exportColumns(catalog: readonly MetricKeyInfo[]): ExportColumn[] {
  const withData = catalog.filter((k) => k.count > 0);
  const daily = withData.filter((k) => k.source === "daily");
  const rank = (k: string) => { const i = (TREND_COLUMNS as readonly string[]).indexOf(k); return i === -1 ? TREND_COLUMNS.length : i; };
  const dailySorted = [...daily].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
  const series = withData.filter((k) => k.source === "series").sort((a, b) => a.key.localeCompare(b.key));
  const taken = new Set<string>();
  return [...dailySorted, ...series].map((k) => {
    const header = taken.has(k.key) ? `${k.source}:${k.key}` : k.key;
    taken.add(header);
    return { key: k.key, source: k.source, header };
  });
}

export type Built = { text: string; days: number; columns: number };

/** One row per day across every column (blank where a day has no value), via the Trends CSV join. */
export function healthCsv(cols: ReadonlyArray<{ header: string; points: ReadonlyArray<{ day: string; value: number | null }> }>): Built {
  const text = trendsCsv(cols.map((c) => ({ key: c.header, points: [...c.points] })));
  const days = Math.max(0, text.trimEnd().split("\n").length - 1);
  return { text, days, columns: cols.length };
}

export const exportName = (today: string) => `amara-health-${today}.csv`;

export function savedLine(path: string | null, b: Built): string | null {
  return path ? `Saved ${b.days.toLocaleString("en-US")} days × ${b.columns} columns to ${path}` : null;
}
