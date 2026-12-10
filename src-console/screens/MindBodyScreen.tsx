import { useCallback, useEffect, useMemo, useState } from "react";
import { MIN_TREND_SESSIONS, READINESS_COPY, matchDriver, pearson, readinessReading, shortDay, tokyoDay, trendText, type DriverKey, type DriverPoint } from "../lib/mindBody";
import { METRICS, driverSentence, hoursMinutes, inRange, loadRatio, mergeSeries, metricReading, windowAverage, type MetricKey } from "../lib/mindBodyDeep";
import { NoopShapeError, isSnapshot, noopQueryBatch, parseBodyContext, parseMetricSeries, snapshotDays } from "../lib/noop";
import { shareSnapshot } from "../lib/noopSnapshot";
import type { NoopDayRow, NoopLatestNight, NoopMetricPoint, NoopMetricSeries, NoopSnapshotPayload, RecordedSession } from "../types";
import { Button, SegmentedControl } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import type { Route } from "../app/routes";
import { LinkButton } from "../adds/Composer";
import { monotonePath } from "../ui/charts/chartMath";
import { BaselineChart, SleepSpan, StageStrip, readingDelta } from "./MindBodyCharts";
import { ChartHeader } from "../ui/charts/TrendChart";
import { BREATHING_DEF, ReadinessBand } from "./MindBodyTiles";
import { dailyRows, loadHypnogram, mergeDays } from "../fitness/noopData";
import type { Hypnogram } from "../bridge";
import { AlsoFace, CompareFace, DriversFace, LoadFace, More, SleepFace, TrendsFace } from "./MindBodyCards";
import { SleepNightGfx } from "./mindbody3d/SleepNightGfx";
import { LoadGfx } from "./mindbody3d/LoadGfx";
import "./MindBodyScreen.css";

export const INVALID_PATH_STEPS = "The health reader or health store path in Settings isn't valid. Open Settings › Health data › WHOOP connection and set full paths that start with /.";
export const SANDBOX_STEPS = "Amara's health store isn't set up yet. Run a first sync from Settings › Health data, then check again.";
/** Fixed copy for binary_missing (the backend detail named a separate program and build steps). */
export const MISSING_STEPS = "Amara's health reader isn't set up on this Mac yet. Open Settings › Health data › WHOOP connection and check the paths, then come back here.";
export const DISCLAIMER = "Personal estimates, not medical data.";
const DASH = "—";
/** HH:MM in Tokyo, for the night span on the Sleep card. */
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).format(new Date(iso));
/* Every plot fills its column edge to edge: no inner gutter, so plots line up across sections. */
const CHART_W = 300, CHART_H = 160, CHART_BASE = 154, CHART_TOP = 8;
/** Keeps a round dot wholly inside the plot at any stretch. */
const DOT_INSET = 6;

export type MindBodySeries = { hrv: NoopMetricSeries; recovery: NoopMetricSeries; sleep: NoopMetricSeries; resting_hr: NoopMetricSeries; strain: NoopMetricSeries };
export type DriverSeries = Record<DriverKey, NoopMetricPoint[]>;
export type MindBodyState = { status: "loading" } | { status: "inactive"; steps: string | null } | { status: "error" }
  | { status: "ready"; series: MindBodySeries; drivers: DriverSeries; long?: Partial<Record<MetricKey, NoopMetricPoint[]>>; days?: NoopDayRow[]; night?: NoopLatestNight | null };

/** Readiness series from health_snapshot rows (recentDays + today); today's sleep prefers latestNight. */
export function seriesFromSnapshot(snap: NoopSnapshotPayload): MindBodySeries {
  const days = snapshotDays(snap);
  const col = (key: MindBodySeries[keyof MindBodySeries]["key"], f: (d: NoopDayRow) => number | null): NoopMetricSeries => ({ key, points: days.map((d) => ({ day: d.day, value: f(d) })) });
  const night = snap.latestNight;
  return {
    hrv: col("hrv", (d) => d.avgHrv),
    recovery: col("recovery", (d) => d.recovery),
    sleep: col("sleep_total_min", (d) => (night && night.day === d.day ? night.totalSleepMin : d.totalSleepMin)),
    resting_hr: col("rhr", (d) => d.restingHr),
    strain: col("strain", (d) => d.strain),
  };
}

/**
 * health_snapshot (29 days: today + 28-day baseline) for readiness, metric_series (365 days) for
 * focus drivers. binary_missing / unregistered command → inactive setup; bad_output, process_failed,
 * timeout or an unexpected shape → retry state (never a crash).
 */
export async function loadMindBody(): Promise<MindBodyState> {
  const driverKeys = [["sleep", "sleep_total_min"], ["hrv", "hrv"], ["recovery", "recovery"]] as const;
  // One backend session for all six reads (readiness, three driver series, then the two optional
  // long series), not a two-step waterfall of separate spawns.
  const batch = noopQueryBatch([
    { tool: "health_snapshot", args: { days: 29 } },
    ...driverKeys.map(([, key]) => ({ tool: "metric_series" as const, args: { key, days: 365 } })),
    ...(["rhr", "strain"] as const).map((key) => ({ tool: "metric_series" as const, args: { key, days: 365 } })),
  ]);
  // The Amara take on this page reads the same snapshot instead of fetching it again.
  shareSnapshot(batch.then(([s]) => (s.ok && isSnapshot(s.value) ? s.value : null)));
  const [snap, ...rest] = await batch;
  const series = rest.slice(0, 3);
  const [rhrRead, strainRead] = rest.slice(3);
  const failed = [snap, ...series].find((r) => !r.ok);
  if (failed && !failed.ok) {
    const kind = failed.error.kind;
    // Every kind gets fixed copy: backend details may hold paths or name the legacy helper.
    if (kind === "binary_missing") return { status: "inactive", steps: MISSING_STEPS };
    if (kind === "invalid_path") return { status: "inactive", steps: INVALID_PATH_STEPS };
    if (kind === "sandbox_missing") return { status: "inactive", steps: SANDBOX_STEPS };
    if (kind === "spawn_failed") return { status: "inactive", steps: null };
    return { status: "error" };
  }
  // metric_series holds only WHOOP's cloud history (ends May 2026); NOOP's and Amara's own scores since live in
  // dailyMetric. Merge those in, day by day (Taisun 2026-12-09, same fix as Fitness › Trends in Round 7).
  const [dSleep, dHrv, dRec, dRhr, dStrain] = await Promise.all((["sleep_total_min", "hrv", "recovery", "rhr", "strain"] as const).map((k) => dailyRows(k, 365)));
  const dailyFor: Record<string, NoopMetricPoint[]> = { sleep_total_min: dSleep, hrv: dHrv, recovery: dRec, rhr: dRhr, strain: dStrain };
  try {
    const raw = (snap as { ok: true; value: unknown }).value;
    if (!isSnapshot(raw)) throw new NoopShapeError("health_snapshot");
    const drivers = Object.fromEntries(driverKeys.map(([name, key], i) => [name, mergeDays(parseMetricSeries(key, (series[i] as { ok: true; value: unknown }).value).points, dailyFor[key])])) as DriverSeries;
    const optional = (key: "rhr" | "strain", read: typeof rhrRead) => { let pts: NoopMetricPoint[] = []; try { pts = read.ok ? parseMetricSeries(key, read.value).points : []; } catch { pts = []; } return mergeDays(pts, dailyFor[key]); };
    return { status: "ready", series: seriesFromSnapshot(raw), drivers, days: snapshotDays(raw), night: raw.latestNight ?? null,
      long: { sleep: drivers.sleep, hrv: drivers.hrv, recovery: drivers.recovery, resting_hr: optional("rhr", rhrRead), strain: optional("strain", strainRead) } };
  } catch {
    console.warn("[console] noop_query returned an unexpected shape");
    return { status: "error" };
  }
}

const num = (v: number | null | undefined, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : DASH);
const readingOf0 = (readings: Array<{ def: { key: string }; value: number | null }>, key: string) => readings.find((item) => item.def.key === key)?.value ?? null;

function scale(values: number[], lo: number, hi: number) {
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  return (v: number) => hi - ((v - min) / span) * (hi - lo);
}

function ChartBox({ state, label, children, onRetry }: { state: "loading" | "empty" | "error" | "ready"; label: string; children?: React.ReactNode; onRetry?: () => void }) {
  if (state === "loading") return <div className="mind-body__chart mind-body__skeleton" role="status" aria-label={`${label} loading`} />;
  if (state === "error") return <div className="mind-body__chart mind-body__chart-msg" role="alert"><p>Couldn't load this chart.</p>{onRetry && <Button variant="plain" size="small" onClick={onRetry}>Retry</Button>}</div>;
  if (state === "empty") return <div className="mind-body__chart mind-body__chart-msg"><p>No data yet</p><p className="mind-body__hint">Sync your device to see this chart.</p></div>;
  return <div className="mind-body__chart" data-plot="">{children}</div>;
}

function Gridlines() {
  return <g className="mind-body__grid" aria-hidden="true">{[0, 1, 2, 3].map((i) => { const y = CHART_TOP + i * ((CHART_BASE - CHART_TOP) / 3); return <line key={i} x1={0} x2={CHART_W} y1={y} y2={y} />; })}</g>;
}


const BAR_GAP = 2;

/** Training load fallback when WebGL is missing (decision 0077 restores it with LoadGfx). */
export function StrainBars({ points }: { points: NoopMetricPoint[] }) {
  const vals = [...points].sort((a, b) => a.day.localeCompare(b.day)).slice(-28);
  const nums = vals.map((p) => p.value).filter((v): v is number => typeof v === "number");
  if (nums.length < 2) return <ChartBox state="empty" label="Strain" />;
  const max = Math.max(...nums, 1);
  // The first bar starts on the left edge and the last ends on the right edge.
  const step = (CHART_W + BAR_GAP) / vals.length;
  const bw = step - BAR_GAP;
  // 7-day vs 28-day rolling average load (copper comparison line).
  const avg = (i: number, w: number) => { const xs = vals.slice(Math.max(0, i - w + 1), i + 1).map((p) => p.value).filter((v): v is number => typeof v === "number"); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; };
  const yOf = (v: number) => CHART_BASE - (v / max) * (CHART_BASE - CHART_TOP);
  const line = (w: number) => monotonePath(vals.map((_, i) => [step * i + bw / 2, yOf(avg(i, w))] as const));
  return (
    <ChartBox state="ready" label="Strain">
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="img" aria-label={`Daily strain with 7 and 28 day load, ${nums.length} days`} preserveAspectRatio="none">
        <Gridlines />
        {vals.map((p, i) => typeof p.value === "number" && <rect key={p.day} className="mind-body__bar" rx={1.5} x={step * i} width={bw} y={yOf(p.value)} height={CHART_BASE - yOf(p.value)} />)}
        <path d={line(7)} className="mind-body__line" data-series="load" fill="none" />
        <path d={line(28)} className="mind-body__line" data-series="baseline" fill="none" />
      </svg>
    </ChartBox>
  );
}

export function ScatterChart({ points, label, xUnit }: { points: DriverPoint[]; label: string; xUnit: string }) {
  if (points.length === 0) return <ChartBox state="empty" label={label} />;
  const sy = scale(points.map((p) => p.y), CHART_TOP + DOT_INSET, CHART_BASE - DOT_INSET);
  const lo = Math.min(...points.map((p) => p.x)), hi = Math.max(...points.map((p) => p.x));
  const sx = (v: number) => (hi === lo ? CHART_W / 2 : DOT_INSET + ((v - lo) / (hi - lo)) * (CHART_W - DOT_INSET * 2));
  return (
    <ChartBox state="ready" label={label}>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="img" aria-label={`${label}: focus against ${xUnit}, n = ${points.length}`} preserveAspectRatio="none">
        <Gridlines />
        {/* A zero-length round line stays a true dot when the chart stretches. */}
        {points.map((p, i) => { const x = sx(p.x), y = sy(p.y); return <line key={i} className="mind-body__dot" x1={x} x2={x} y1={y} y2={y} />; })}
      </svg>
    </ChartBox>
  );
}

const DRIVERS: Array<{ key: DriverKey; label: string; noun: string; unit: string }> = [
  { key: "sleep", label: "Sleep", noun: "sleep", unit: "hours of sleep" },
  { key: "hrv", label: "HRV", noun: "HRV", unit: "HRV (ms)" },
  { key: "recovery", label: "Recovery", noun: "recovery", unit: "recovery (%)" },
];

const HEALTH_DATA_ROUTE: Route = { id: "settings", view: "health-data" };

export function Inactive({ steps, onOpen }: { steps: string | null; onOpen?: (route: Route) => void }) {
  return (
    <div className="subsystem-inactive" role="region" aria-label="Health sync setup">
      <h2>Health sync isn't connected</h2>
      <p>Mind-Body needs your health data on this Mac. To set it up:</p>
      {steps ? <p className="subsystem-inactive__detail">{steps}</p> : <ol>
        <li>Open Settings › Health data and check your WHOOP 4.</li>
        <li>Under WHOOP connection, choose &ldquo;Health sync (recommended)&rdquo;.</li>
        <li>Come back here once the first sync is done.</li>
      </ol>}
      {onOpen && <div><Button variant="secondary" size="small" onClick={() => onOpen(HEALTH_DATA_ROUTE)}>Open Settings › Health data</Button></div>}
    </div>
  );
}

const RANGES = [{ value: "7", label: "Week" }, { value: "30", label: "Month" }, { value: "90", label: "Quarter" }, { value: "365", label: "Year" }];
const TREND_ROWS: MetricKey[] = ["recovery", "hrv", "resting_hr", "strain"];
const COMPARE_ROWS: MetricKey[] = ["sleep", "recovery", "hrv", "resting_hr", "strain"];

export type MindBodyFieldProps = { sessions: RecordedSession[]; load?: () => Promise<MindBodyState>; /** App's navigate: the Settings › Health data buttons. Plain text without it. */ onOpen?: (route: Route) => void };

type ReadyState = Extract<MindBodyState, { status: "ready" }>;
/**
 * Stale-while-revalidate across visits: the last ready result for this loader on the same Tokyo day
 * renders at once while a fresh read runs, then replaces it. A new day (or a different loader)
 * never shows an old result. In memory only; a non-ready result clears it.
 */
let mindBodyCache: { day: string; load: () => Promise<MindBodyState>; state: ReadyState } | null = null;
const cacheDay = () => tokyoDay(new Date().toISOString()) ?? new Date().toDateString();
const cachedFor = (load: () => Promise<MindBodyState>): ReadyState | null => (mindBodyCache && mindBodyCache.load === load && mindBodyCache.day === cacheDay() ? mindBodyCache.state : null);
export function clearMindBodyCache(): void { mindBodyCache = null; hypnoCache.clear(); }
const sameData = (a: ReadyState, b: ReadyState): boolean => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };
/** Warm the page before the first visit (called when the screen's code loads), so it opens on its cards, not on
 *  "Reading your data" followed by the cards popping in. Only fills an empty cache; never throws. */
export function prefetchMindBody(load: () => Promise<MindBodyState> = loadMindBody): void {
  if (cachedFor(load)) return;
  void loadAndCache(load, null).catch(() => undefined);
}
/** The Sleep card's night per reading day, so a revisit draws it straight away instead of growing it in late. */
const hypnoCache = new Map<string, Hypnogram | null>();
/** Runs `load`, keeping the cache in step: ready is stored, a transient error keeps what was shown. */
async function loadAndCache(load: () => Promise<MindBodyState>, shown: ReadyState | null): Promise<MindBodyState> {
  const day = cacheDay();
  let s: MindBodyState;
  try { s = await load(); } catch { s = { status: "inactive", steps: null }; }
  // Taisun 2026-12-10 ("the page is glitchy when I click from Life to Mind–Body"): the fresh read is usually the same
  // data as the page already showing. Handing React a new copy redrew and re-animated every chart a beat after the
  // page landed. Same data → keep the object on screen, so nothing re-renders.
  if (s.status === "ready" && shown && sameData(s, shown)) { mindBodyCache = { day, load, state: shown }; return shown; }
  if (s.status === "ready") { mindBodyCache = { day, load, state: s }; return s; }
  if (s.status === "error" && shown) return shown;
  mindBodyCache = null;
  return s;
}

export function MindBodyField({ sessions, load = loadMindBody, onOpen }: MindBodyFieldProps) {
  const [state, setState] = useState<MindBodyState>(() => cachedFor(load) ?? { status: "loading" });
  const [driver, setDriver] = useState<DriverKey>("sleep");
  const refresh = useCallback(() => { setState({ status: "loading" }); void loadAndCache(load, null).then(setState); }, [load]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads an external store once per mount (and shows the cached page first)
  useEffect(() => { let live = true; const shown = cachedFor(load); if (shown) setState(shown); void loadAndCache(load, shown).then((s) => { if (live) setState(s); }); return () => { live = false; }; }, [load]);

  const [range, setRange] = useState("30");
  // The Sleep card's timeline (mock-up 12): the reading night's real stage segments, from the same command Fitness › Sleep uses.
  const series = state.status === "ready" ? state.series : null;
  // Today's row is empty until the night syncs: read the latest day that has values, and say which.
  const reading = useMemo(() => series ? readinessReading({ hrv: series.hrv.points, recovery: series.recovery.points, sleep: series.sleep.points }) : null, [series]);
  const asOf = reading?.asOf ?? null;
  const [hypnoRead, setHypno] = useState<{ day: string; value: Hypnogram | null } | null>(null);
  const hypno = asOf ? (hypnoRead?.day === asOf ? hypnoRead.value : hypnoCache.get(asOf) ?? null) : null;
  useEffect(() => {
    let live = true;
    if (!asOf) return; // the card only uses a hypnogram whose day matches the reading day
    void loadHypnogram(asOf).then((h) => {
      const value = h.state === "live" || h.state === "sample" ? h.value : null;
      const before = hypnoCache.get(asOf);
      hypnoCache.set(asOf, value);
      if (live && JSON.stringify(before ?? null) !== JSON.stringify(value)) setHypno({ day: asOf, value });
    });
    return () => { live = false; };
  }, [asOf]);
  const ready = reading?.ready ?? null;
  const earlier = reading?.earlier ?? false;
  const meta = DRIVERS.find((d) => d.key === driver)!;
  const driverSeries = state.status === "ready" ? state.drivers : null;
  const points = useMemo(() => driverSeries ? matchDriver(sessions, driver, driverSeries[driver]) : [], [driverSeries, sessions, driver]);
  const lastSession = useMemo(() => [...sessions].sort((a, b) => b.start.localeCompare(a.start))[0] ?? null, [sessions]);
  const ctx = parseBodyContext(lastSession?.body_context);
  const copy = READINESS_COPY[ready?.level ?? "none"];
  const loading = state.status === "loading";

  const ready_ = state.status === "ready" ? state : null;
  const merged = useMemo(() => {
    if (!series) return null;
    const long = ready_?.long ?? {};
    const of = (key: MetricKey, recent: NoopMetricPoint[]) => mergeSeries(long[key] ?? [], recent);
    return { sleep: of("sleep", series.sleep.points), recovery: of("recovery", series.recovery.points), hrv: of("hrv", series.hrv.points), resting_hr: of("resting_hr", series.resting_hr.points), strain: of("strain", series.strain.points) };
  }, [series, ready_]);
  const readings = useMemo(() => merged ? COMPARE_ROWS.map((key) => metricReading(METRICS[key], merged[key], asOf)) : [], [merged, asOf]);
  const readingOf = (key: MetricKey) => readings.find((r) => r.def.key === key)!;
  const breathing = useMemo(() => {
    const points: NoopMetricPoint[] = (ready_?.days ?? []).map((row) => ({ day: row.day, value: row.respRateBpm ?? null }));
    return { points, reading: metricReading(BREATHING_DEF, points, asOf) };
  }, [ready_, asOf]);
  const day = (ready_?.days ?? []).find((row) => row.day === asOf) ?? null;
  const night = ready_?.night && ready_.night.day === asOf ? ready_.night : null;
  const stale = series !== null && asOf === null;
  const lastDay = merged ? [...merged.recovery, ...merged.hrv, ...merged.sleep].filter((p) => typeof p.value === "number").map((p) => p.day).sort().pop() ?? null : null;
  const days = Number(range);
  const loadRun = merged ? loadRatio(merged.strain, asOf) : null;
  const longest = merged ? Math.max(...COMPARE_ROWS.map((key) => merged[key].filter((p) => typeof p.value === "number").length)) : 0;
  const ranges = RANGES.filter((item) => Number(item.value) <= 30 || longest >= Number(item.value) / 3);
  const r = pearson(points);
  const sleepMin = night?.totalSleepMin ?? readingOf0(readings, "sleep");
  // Decision 0057: a stage NOOP didn't report is left out, never drawn as 0 minutes.
  const stages = [
    { label: "Deep", minutes: night?.deepMin ?? day?.deepMin, tone: "deep" },
    { label: "REM", minutes: night?.remMin ?? day?.remMin, tone: "rem" },
    { label: "Light", minutes: night?.lightMin ?? day?.lightMin, tone: "light" },
    // design-1110c C9: awake = in bed minus asleep, from the real night record (hatched, never copper).
    ...(night && night.inBedMin > night.totalSleepMin ? [{ label: "Awake", minutes: night.inBedMin - night.totalSleepMin, tone: "awake" }] : []),
  ].filter((stage): stage is { label: string; minutes: number; tone: string } => typeof stage.minutes === "number");
  const efficiency = night?.efficiency ?? day?.efficiency ?? null;
  const also = day ? [
    ["Blood oxygen", day.spo2Pct, (v: number) => `${v.toFixed(1)}%`], ["Skin temp", day.skinTempDevC, (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)} °C`],
    ["Breathing", day.respRateBpm, (v: number) => `${v.toFixed(1)}/min`], ["Steps", day.steps, (v: number) => Math.round(v).toLocaleString()],
    ["Workouts", day.exerciseCount, (v: number) => String(v)], ["Disturbances", day.disturbances, (v: number) => String(v)],
  ] as const : [];
  const known = also.filter(([, value]) => typeof value === "number");

  // Round 3 mock-up 12 (decision 0079 + amendment "Mock-up exactly"): one headline line; each card shows the mock-up's face
  // and keeps its detailed 0045 chart (decision 0077) under "Show detailed chart".
  const current = ready && ready.level !== "none";
  const statement = state.status === "loading" ? "Reading your data"
    : current ? copy.help
      : stale ? "No recent reading" : "How your body lines up with focus";
  const heroDetail = current ? undefined : stale && lastDay ? (onOpen ? <>The last reading was {shortDay(lastDay)}. <LinkButton small onClick={() => onOpen(HEALTH_DATA_ROUTE)} label="Open Settings, Health data, to sync your health data">Sync from Settings › Health data</LinkButton></> : `The last reading was ${shortDay(lastDay)}. Sync from Settings › Health data.`) : undefined;
  const span = night ? `Last night · ${clock(night.start)} to ${clock(night.end)}` : asOf ? `Night of ${shortDay(asOf)}` : null;
  const driverRows = useMemo(() => DRIVERS.map((d) => { const pts = driverSeries ? matchDriver(sessions, d.key, driverSeries[d.key]) : []; return { label: d.label, r: pts.length >= 3 ? pearson(pts) : null, n: pts.length }; }), [driverSeries, sessions]);
  const rangeControl = <div className="mb-range mb-range--in"><SegmentedControl label="Range for the detailed charts" size="small" value={range} options={ranges} onChange={setRange} /></div>;

  return (
    <div className="mind-body page-inset" data-modern="">
      <header className="r3-hero">
        <div className="r3-hero__text">
          <span className="r3-hero__eyebrow">Mind–Body · Overview</span>
          <h1 className="r3-hero__title">Mind–Body</h1>
          <p className="r3-hero__line">
            {current && <span className="r3-hero__level" aria-label={`Readiness: ${copy.label}`} data-tone={copy.tone}>{copy.label} readiness</span>}
            {current && " · "}<span>{statement}</span>
            {!loading && asOf && <> · <span className="mb-reading">{`Reading for ${shortDay(asOf)}${earlier ? ", the latest with data" : ""}`}</span></>}
          </p>
          {heroDetail && <p className="r3-hero__line r3-hero__line--sub">{heroDetail}</p>}
        </div>
      </header>
      {state.status === "inactive" ? <Inactive steps={state.steps} onOpen={onOpen} /> : state.status === "error" ? <ChartBox state="error" label="Mind–Body" onRetry={refresh} /> : (
        <>
          {/* Taisun t411u: the Overview take, same card, under the headline. */}
          {!loading && <AmaraTake page="mindBody" className="mb-take" />}

          <section className="mb-section mb-section--band" aria-labelledby="mb-readiness">
            <h2 id="mb-readiness" className="mb-section__title">Readiness</h2>
            {loading ? <ChartBox state="loading" label="Readiness" /> : merged && current ? (
              <ReadinessBand tone={copy.tone} recovery={readingOf("recovery")} stats={[
                { title: "HRV", reading: readingOf("hrv"), points: merged.hrv },
                { title: "Resting heart rate", reading: readingOf("resting_hr"), points: merged.resting_hr },
                { title: "Respiratory rate", reading: breathing.reading, points: breathing.points },
              ]} />
            ) : <p className="mind-body__hint">{driverSentence(readings) ?? "Today's score needs a current reading and a week of baseline first."}</p>}
          </section>

          <div className="mb-grid">
          {merged && (
            <>
              <section className="mb-section mb-card" data-area="sleep" aria-labelledby="mb-sleep">
                <div className="mb-section__head"><h2 id="mb-sleep" className="mb-section__title">Sleep</h2>{span && <span className="mb-face__aside">{span}</span>}</div>
                <SleepFace total={typeof sleepMin === "number" ? sleepMin : null} reading={readingOf("sleep")} stages={stages} span={null} segments={hypno && hypno.day === asOf ? hypno.segments : null} />
                <More>
                  <p className="chart-legend" aria-hidden="true"><span><i />You</span><span><i data-key="usual" />Your usual ({days} days)</span></p>
                  <div className="mb-row mb-row--stack">
                    <div className="mb-row__head">
                      <ChartHeader title="Last night" value={typeof sleepMin === "number" ? hoursMinutes(sleepMin) : DASH} delta={readingDelta(readingOf("sleep"))}
                        usual={[typeof efficiency === "number" ? `${Math.round(efficiency * 100)}% efficient` : null, night ? `in bed ${hoursMinutes(night.inBedMin)}` : null].filter(Boolean).join(" · ") || " "} />
                    </div>
                    <div className="mb-plot">
                      <SleepNightGfx night={night} stages={stages} fallback={<>{night && <SleepSpan start={night.start} end={night.end} />}<StageStrip stages={stages} /></>} />
                      <p className="mind-body__meta">Totals for the night, as estimated by NOOP from the strap&apos;s data, not WHOOP&apos;s own sleep staging. Awake is time in bed minus time asleep. When NOOP stores stage timing, the stage order is in Fitness › Sleep.</p>
                    </div>
                  </div>
                  <div className="mb-row mb-row--stack mb-row--rule">
                    <div className="mb-row__head">
                      {(() => { const item = readingOf("sleep"); const nights = inRange(merged.sleep, asOf, days).filter((p) => typeof p.value === "number");
                        const avg = nights.length ? nights.reduce((sum, p) => sum + (p.value as number), 0) / nights.length : null;
                        return <ChartHeader title={`Nightly sleep · last ${nights.length} nights`} value={avg == null ? DASH : hoursMinutes(avg)} unit="avg"
                          usual={item.base ? `usual ${hoursMinutes(item.base.mean - item.base.sd)}–${hoursMinutes(item.base.mean + item.base.sd)}` : "no baseline yet"} />; })()}
                    </div>
                    <div className="mb-plot"><BaselineChart points={inRange(merged.sleep, asOf, days)} reading={readingOf("sleep")} tall bars /></div>
                  </div>
                  {rangeControl}
                </More>
              </section>

              <section className="mb-section mb-card" data-area="trends" aria-labelledby="mb-trends">
                <div className="mb-section__head"><h2 id="mb-trends" className="mb-section__title">Trends against your usual</h2><span className="mb-face__aside">30 days</span></div>
                <TrendsFace rows={[
                  { label: "HRV", reading: readingOf("hrv"), points: merged.hrv },
                  { label: "Sleep", reading: readingOf("sleep"), points: merged.sleep },
                  { label: "Recovery", reading: readingOf("recovery"), points: merged.recovery },
                  { label: "Resting HR", reading: readingOf("resting_hr"), points: merged.resting_hr },
                ]} />
                <More label="Show detailed charts">
                  <p className="chart-legend mb-legend-line" aria-hidden="true"><span><i />You · daily value</span><span><i data-key="usual" />Your usual ({days} days)</span><span><i data-key="workout" />Workout day</span></p>
                  <div className="mb-rows">
                    {TREND_ROWS.map((key) => {
                      const item = readingOf(key);
                      const pts = inRange(merged[key], asOf, days);
                      const workouts = key === "strain" ? pts.map((p) => ((ready_?.days ?? []).find((row) => row.day === p.day)?.exerciseCount ?? 0) > 0) : undefined;
                      return (
                        <div className="mb-row mb-row--stack" key={key}>
                          <div className="mb-row__head">
                            <ChartHeader title={key === "resting_hr" ? "Resting heart rate" : item.def.label} value={item.value === null ? DASH : item.def.format(item.value).replace(/ ?(ms|bpm|%)$/, "")}
                              unit={item.def.unit || undefined} delta={readingDelta(item)} usual={item.base ? `usual ${item.def.format(item.base.mean)}` : "no baseline yet"} />
                          </div>
                          <div className="mb-plot"><BaselineChart points={pts} reading={item} bars={key === "strain"} markers={workouts} /></div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mind-body__meta">Workouts are a daily count (no time or type yet). Meals aren&apos;t shown: no nutrition source is connected.</p>
                  {rangeControl}
                </More>
              </section>

              <section className="mb-section mb-card" data-area="load" aria-labelledby="mb-load">
                <div className="mb-section__head"><h2 id="mb-load" className="mb-section__title">Training load</h2><span className="mb-face__aside">Last 4 weeks</span></div>
                <LoadFace points={merged.strain} asOf={asOf} ratio={loadRun?.ratio ?? null} />
                <More>
                  {loadRun && <p className="mb-section__lede">{loadRun.line}</p>}
                  <LoadGfx points={series?.strain.points ?? []} ratio={loadRun?.ratio ?? null} fallback={<StrainBars points={series?.strain.points ?? []} />} />
                  <p className="mind-body__meta">Daily strain, with the 7-day line and the dashed 28-day line.</p>
                </More>
              </section>

              <section className="mb-section mb-card" data-area="compare" aria-labelledby="mb-compare">
                <div className="mb-section__head"><h2 id="mb-compare" className="mb-section__title">Week and month</h2><span className="mb-face__aside">vs the one before</span></div>
                <CompareFace series={merged} asOf={asOf} format={{ recovery: METRICS.recovery.format, sleep: METRICS.sleep.format, strain: METRICS.strain.format }} />
                <More label="Show the full table">
                  <table className="mb-table">
                    <thead><tr><th scope="col">Average</th><th scope="col">Week</th><th scope="col">Month</th><th scope="col">Quarter</th></tr></thead>
                    <tbody>
                      {COMPARE_ROWS.map((key) => {
                        const cell = (n: number) => { const value = windowAverage(merged[key], asOf, n); return value === null ? DASH : METRICS[key].format(value); };
                        return <tr key={key}><th scope="row">{METRICS[key].label}</th><td>{cell(7)}</td><td>{cell(30)}</td><td>{cell(90)}</td></tr>;
                      })}
                    </tbody>
                  </table>
                </More>
              </section>

              <section className="mb-section mb-card" data-area="also" aria-labelledby="mb-also">
                <div className="mb-section__head"><h2 id="mb-also" className="mb-section__title">Also that day</h2>{asOf && <span className="mb-face__aside">{shortDay(asOf)}</span>}</div>
                {known.length > 0 ? <AlsoFace rows={known.map(([label, value, format]) => [label, format(value as number)])} /> : <p className="mind-body__hint">Nothing else was recorded that day.</p>}
              </section>
            </>
          )}

          <section className="mb-section mb-card" data-area="drivers" aria-labelledby="mb-drivers">
            <div className="mb-section__head"><h2 id="mb-drivers" className="mb-section__title">Focus drivers</h2><span className="mb-face__aside">What moves your neuro focus</span></div>
            {loading ? <ChartBox state="loading" label="Focus drivers" /> : <DriversFace rows={driverRows} min={MIN_TREND_SESSIONS} />}
            <More label="Show the focus plot and session body context">
              <div className="mb-row">
                <div className="mb-row__head">
                  <h3>Correlation</h3>
                  <p className="mb-row__value">{r !== null ? `r = ${r.toFixed(2)}` : DASH}</p>
                  <p className="mb-row__usual">n = {points.length} matched sessions</p>
                </div>
                <div className="mb-plot">
                  <SegmentedControl label="Focus driver" size="small" value={driver} options={DRIVERS.map((d) => ({ value: d.key, label: d.label }))} onChange={(v) => setDriver(v as DriverKey)} />
                  {loading ? <ChartBox state="loading" label="Focus drivers" /> : <ScatterChart points={points} label={`Focus vs ${meta.noun}`} xUnit={meta.unit} />}
                  <p className="mind-body__trend" aria-live="polite">{trendText(points, meta.noun)}</p>
                  {points.length < MIN_TREND_SESSIONS && <p className="mind-body__meta">Correlation, not causation.</p>}
                </div>
              </div>
              <h3 id="mb-context" className="mb-more__h">Session body context</h3>
              <p className="mind-body__meta">{lastSession ? `Body state at the start of your ${tokyoDay(lastSession.start) ?? "last"} session` : "Body state at the start of each session"}</p>
              {ctx ? (
                <dl className="mb-also">
                  <div><dt>Recovery</dt><dd>{num(ctx.recovery)}%</dd></div>
                  <div><dt>HRV</dt><dd>{num(ctx.hrv_ms)} ms</dd></div>
                  <div><dt>Resting HR</dt><dd>{num(ctx.resting_hr)} bpm</dd></div>
                  <div><dt>Sleep</dt><dd>{typeof ctx.sleep_minutes === "number" ? hoursMinutes(ctx.sleep_minutes) : DASH}</dd></div>
                </dl>
              ) : <p className="mind-body__hint">{lastSession ? "No body context saved for this session. Sessions recorded before health sync was set up don't have one." : "No sessions yet."}</p>}
            </More>
          </section>
          </div>
        </>
      )}
      <p className="mind-body__disclaimer">{DISCLAIMER}</p>
      {state.status === "inactive" && <Button variant="secondary" size="small" onClick={refresh}>Check again</Button>}
    </div>
  );
}
