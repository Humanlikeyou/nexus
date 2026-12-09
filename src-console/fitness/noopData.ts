import { useCallback, useEffect, useState } from "react";
import { getHypnogram, getRecentWorkouts, type Hypnogram, type NoopWorkout } from "../bridge";
import { noopQuery, parseMetricSeries } from "../lib/noop";
import { sampleAdaptersEnabled } from "../lib/sampleAdapters";
import { commands as bound } from "../bindings.gen";
import type { NoopDailyMetric, NoopMetricKey, NoopMetricPoint } from "../types";
import { sampleHypnogram, sampleSeries, sampleWorkouts } from "./sampleData";

/**
 * 0017 adapters for the Fitness tabs. Same pattern as the other panels (design-1110d): with no
 * source the panel says "Not available yet", sample values exist only behind nexus.sampleAdapters=1 and
 * are tagged "Sample data", and a failed read is a plain sentence, never the backend's text.
 */
export type Load<T> =
  | { state: "loading" }
  | { state: "unwired" }
  | { state: "error" }
  | { state: "empty" }
  | { state: "sample"; value: T }
  | { state: "live"; value: T };

export const LOADING = { state: "loading" } as const;

/** The health store hasn't been created on this Mac (noop.rs resolve) or the helper isn't set up. */
const NO_STORE = /has not created|not created its local|binary_missing|invalid_path|sandbox_missing|spawn_failed/i;
const text = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : e && typeof e === "object" ? `${String((e as { kind?: unknown }).kind ?? "")} ${String((e as { detail?: unknown }).detail ?? "")}` : "");
export const failureState = (e: unknown): "unwired" | "error" => (NO_STORE.test(text(e)) ? "unwired" : "error");

export async function loadWorkouts(days: number): Promise<Load<NoopWorkout[]>> {
  if (sampleAdaptersEnabled()) return { state: "sample", value: sampleWorkouts(days) };
  try {
    const rows = await getRecentWorkouts(days);
    if (!Array.isArray(rows)) return { state: "error" };
    return rows.length ? { state: "live", value: rows } : { state: "empty" };
  } catch (e) {
    return { state: failureState(e) };
  }
}

export async function loadHypnogram(day?: string): Promise<Load<Hypnogram>> {
  if (sampleAdaptersEnabled()) return { state: "sample", value: sampleHypnogram(day) };
  try {
    const h = await getHypnogram(day);
    return h && Array.isArray(h.segments) && h.segments.length ? { state: "live", value: h } : { state: "empty" };
  } catch (e) {
    return { state: failureState(e) };
  }
}

/** Every key the metric_series allowlist accepts (noop_query.rs METRIC_KEYS). */
export const METRIC_KEYS: readonly NoopMetricKey[] = ["recovery", "hrv", "rhr", "resp_rate", "spo2", "strain", "sleep_total_min", "steps", "active_kcal"];
export type SeriesRead = { status: "ready"; points: NoopMetricPoint[] } | { status: "empty" } | { status: "error" };
export type TrendsData = Record<NoopMetricKey, SeriesRead>;
/** One read of a year; the range control slices it on screen, so a range change costs nothing. */
export const TRENDS_DAYS = 365;
const INACTIVE = new Set(["binary_missing", "invalid_path", "sandbox_missing", "spawn_failed"]);

/** The day rows the Fitness snapshot already holds (NOOP's computed dailyMetric, the same rows Today shows). */
let snapshotDays: readonly NoopDailyMetric[] = [];
/** Fitness hands its snapshot days here so every Trends reader sees the newest days without another read. */
export function rememberSnapshotDays(days: readonly NoopDailyMetric[]) { snapshotDays = days; }
const SNAPSHOT_PICK: Partial<Record<NoopMetricKey, (d: NoopDailyMetric) => number | null>> = {
  recovery: (d) => d.recovery, hrv: (d) => d.avgHrv, rhr: (d) => d.restingHr, resp_rate: (d) => d.respRateBpm, spo2: (d) => d.spo2Pct, strain: (d) => d.strain, sleep_total_min: (d) => d.totalSleepMin,
};
/** The dailyMetric column for each Trends key (whoop/pages.rs DAILY_COLUMNS), read with noop_metric_any(…, "daily"). */
const DAILY_COLUMN: Record<NoopMetricKey, string> = {
  recovery: "recovery", hrv: "avgHrv", rhr: "restingHr", resp_rate: "respRateBpm", spo2: "spo2Pct", strain: "strain", sleep_total_min: "totalSleepMin", steps: "steps", active_kcal: "activeKcalEst",
};
const okNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Amara's dailyMetric rows for one key (NOOP's own scores since Sep 2026); [] when unreadable. */
export async function dailyRows(key: NoopMetricKey, days: number): Promise<NoopMetricPoint[]> {
  try {
    const rows = await bound.noopMetricAny(DAILY_COLUMN[key], "daily", days);
    return rows.flatMap((p) => (okNum(p.value) ? [{ day: p.day, value: p.value } as NoopMetricPoint] : []));
  } catch { return []; }
}
/** Merge two day series, `newer` winning on the same day, sorted by day. */
export function mergeDays(older: readonly NoopMetricPoint[], newer: readonly NoopMetricPoint[]): NoopMetricPoint[] {
  const byDay = new Map<string, NoopMetricPoint>();
  for (const p of older) byDay.set(p.day, p);
  for (const p of newer) byDay.set(p.day, p);
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Round 7 fix (Taisun, 2026-12-05 "insights not wired"): NOOP's metric_series tool reads only the metricSeries
 * table, which holds the WHOOP cloud history (through May 2026) and none of NOOP's own scores since. The
 * computed days live in dailyMetric. So each key merges, by day, newest source winning: metric_series, then
 * Amara's daily rows (noop_metric_any "daily", once NOOP history is imported), then the snapshot's days.
 */
export async function loadTrends(): Promise<Load<TrendsData>> {
  if (sampleAdaptersEnabled()) return { state: "sample", value: sampleSeries(TRENDS_DAYS) };
  const [reads, daily] = await Promise.all([
    Promise.all(METRIC_KEYS.map((key) => noopQuery("metric_series", { key, days: TRENDS_DAYS }))),
    Promise.all(METRIC_KEYS.map((key) => Promise.resolve().then(() => bound.noopMetricAny(DAILY_COLUMN[key], "daily", TRENDS_DAYS)).catch(() => null))),
  ]);
  const snap = snapshotDays;
  const helperOff = reads.every((r) => !r.ok && INACTIVE.has(r.error.kind));
  const out = {} as TrendsData;
  let latest = "";
  METRIC_KEYS.forEach((key, i) => {
    const byDay = new Map<string, number>();
    const r = reads[i];
    let failed = !r.ok;
    if (r.ok) {
      try { for (const p of parseMetricSeries(key, r.value).points) if (okNum(p.value)) byDay.set(p.day, p.value); } catch { failed = true; }
    }
    for (const p of daily[i] ?? []) if (okNum(p.value)) byDay.set(p.day, p.value);
    const pick = SNAPSHOT_PICK[key];
    if (pick) for (const d of snap) { const v = pick(d); if (okNum(v)) byDay.set(d.day, v); }
    const points = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }) as NoopMetricPoint);
    if (points.length && points[points.length - 1].day > latest) latest = points[points.length - 1].day;
    out[key] = points.length ? { status: "ready", points } : failed && daily[i] == null ? { status: "error" } : { status: "empty" };
  });
  // Keep one year back from the newest day any source has.
  if (latest) {
    const from = new Date(Date.parse(`${latest}T00:00:00Z`) - (TRENDS_DAYS - 1) * 864e5).toISOString().slice(0, 10);
    for (const key of METRIC_KEYS) { const s = out[key]; if (s.status === "ready") { const pts = s.points.filter((p) => p.day >= from); out[key] = pts.length ? { status: "ready", points: pts } : { status: "empty" }; } }
  }
  const all = Object.values(out);
  if (all.every((s) => s.status !== "ready") && helperOff && snap.length === 0) return { state: "unwired" };
  if (all.every((s) => s.status === "error")) return { state: "error" };
  if (all.every((s) => s.status !== "ready")) return { state: "empty" };
  return { state: "live", value: out };
}

/** Runs a loader on mount and whenever `key` (which names the loader's inputs) changes; stale answers are dropped. */
export function useLoad<T>(loader: () => Promise<Load<T>>, key: string): [Load<T>, () => void] {
  const [done, setDone] = useState<{ id: string; load: Load<T> } | null>(null);
  const [nonce, setNonce] = useState(0);
  const id = `${key}#${nonce}`;
  useEffect(() => {
    let live = true;
    loader().then((load) => { if (live) setDone({ id, load }); }, () => { if (live) setDone({ id, load: { state: "error" } }); });
    return () => { live = false; };
    // `id` identifies the loader's inputs; re-running on loader identity would refetch every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return [done && done.id === id ? done.load : LOADING, useCallback(() => setNonce((n) => n + 1), [])];
}
