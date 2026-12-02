import { useCallback, useEffect, useMemo, useState } from "react";
import { MIN_TREND_SESSIONS, READINESS_COPY, matchDriver, pearson, readinessReading, shortDay, tokyoDay, trendText, type DriverKey, type DriverPoint } from "../lib/mindBody";
import { METRICS, driverSentence, drivers as rankDrivers, hoursMinutes, mergeSeries, metricReading, type MetricKey } from "../lib/mindBodyDeep";
import { NoopShapeError, isSnapshot, noopQueryBatch, parseBodyContext, parseMetricSeries, snapshotDays } from "../lib/noop";
import { shareSnapshot } from "../lib/noopSnapshot";
import type { NoopDayRow, NoopLatestNight, NoopMetricPoint, NoopMetricSeries, NoopSnapshotPayload, RecordedSession } from "../types";
import { Badge, Button, PageHero, SegmentedControl } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import type { Route } from "../app/routes";
import { LinkButton } from "../adds/Composer";
import { monotonePath } from "../ui/charts/chartMath";
import { ReadinessDrivers } from "./mindbody3d/ReadinessGfx";
import "./MindBodyScreen.css";

export const INVALID_PATH_STEPS = "The health reader or health store path in Settings isn't valid. Open Settings › Health data › WHOOP connection and set full paths that start with /.";
export const SANDBOX_STEPS = "Amara's health store isn't set up yet. Run a first sync from Settings › Health data, then check again.";
/** Fixed copy for binary_missing (the backend detail named a separate program and build steps). */
export const MISSING_STEPS = "Amara's health reader isn't set up on this Mac yet. Open Settings › Health data › WHOOP connection and check the paths, then come back here.";
export const DISCLAIMER = "Personal estimates, not medical data.";
const DASH = "—";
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
  try {
    const raw = (snap as { ok: true; value: unknown }).value;
    if (!isSnapshot(raw)) throw new NoopShapeError("health_snapshot");
    const drivers = Object.fromEntries(driverKeys.map(([name, key], i) => [name, parseMetricSeries(key, (series[i] as { ok: true; value: unknown }).value).points])) as DriverSeries;
    const optional = (key: "rhr" | "strain", read: typeof rhrRead) => { try { return read.ok ? parseMetricSeries(key, read.value).points : []; } catch { return []; } };
    return { status: "ready", series: seriesFromSnapshot(raw), drivers, days: snapshotDays(raw), night: raw.latestNight ?? null,
      long: { sleep: drivers.sleep, hrv: drivers.hrv, recovery: drivers.recovery, resting_hr: optional("rhr", rhrRead), strain: optional("strain", strainRead) } };
  } catch {
    console.warn("[console] noop_query returned an unexpected shape");
    return { status: "error" };
  }
}

const num = (v: number | null | undefined, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : DASH);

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

export function LineChart({ points, label, variant }: { points: NoopMetricPoint[]; label: string; variant: "hrv" | "load" }) {
  const vals = points.filter((p): p is { day: string; value: number } => typeof p.value === "number");
  if (vals.length < 2) return <ChartBox state="empty" label={label} />;
  const y = scale(vals.map((p) => p.value), CHART_TOP, CHART_BASE);
  const x = (i: number) => (i / (vals.length - 1)) * CHART_W;
  const d = vals.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  return (
    <ChartBox state="ready" label={label}>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="img" aria-label={`${label}, ${vals.length} days`} preserveAspectRatio="none">
        <Gridlines />
        <path d={`${d} L${CHART_W},${CHART_BASE} L0,${CHART_BASE} Z`} className="mind-body__area" />
        <path d={d} className="mind-body__line" data-series={variant} fill="none" />
      </svg>
    </ChartBox>
  );
}

const BAR_GAP = 2;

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
  // design-1110c C1: the load lines are monotone curves, so they never overshoot a day.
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
export function clearMindBodyCache(): void { mindBodyCache = null; }
/** Runs `load`, keeping the cache in step: ready is stored, a transient error keeps what was shown. */
async function loadAndCache(load: () => Promise<MindBodyState>, shown: ReadyState | null): Promise<MindBodyState> {
  const day = cacheDay();
  let s: MindBodyState;
  try { s = await load(); } catch { s = { status: "inactive", steps: null }; }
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

  const series = state.status === "ready" ? state.series : null;
  // Today's row is empty until the night syncs: read the latest day that has values, and say which.
  const reading = useMemo(() => series ? readinessReading({ hrv: series.hrv.points, recovery: series.recovery.points, sleep: series.sleep.points }) : null, [series]);
  const asOf = reading?.asOf ?? null;
  const ready = reading?.ready ?? null;
  const recovery = reading?.recovery ?? null;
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
  const stale = series !== null && asOf === null;
  const lastDay = merged ? [...merged.recovery, ...merged.hrv, ...merged.sleep].filter((p) => typeof p.value === "number").map((p) => p.day).sort().pop() ?? null : null;
  const r = pearson(points);

  const statement = state.status === "loading" ? "Reading your data"
    : ready && ready.level !== "none" ? <span className="mind-body__hero"><span className="mind-body__score" aria-label={`Recovery ${num(recovery)}%`}>{num(recovery)}</span><Badge tone={copy.tone} aria-label={`Readiness: ${copy.label}`}>{copy.label}</Badge></span>
      : stale ? "No recent reading" : "How your body lines up with focus";

  return (
    <div className="mind-body page-inset">
      <PageHero title="Mind–Body" statement={statement} detail={ready && ready.level !== "none" ? copy.help : stale && lastDay ? (onOpen ? <>The last reading was {shortDay(lastDay)}. <LinkButton small onClick={() => onOpen(HEALTH_DATA_ROUTE)} label="Open Settings, Health data, to sync your health data">Sync from Settings › Health data</LinkButton></> : `The last reading was ${shortDay(lastDay)}. Sync from Settings › Health data.`) : undefined} />
      {state.status === "inactive" ? <Inactive steps={state.steps} onOpen={onOpen} /> : state.status === "error" ? <ChartBox state="error" label="Mind–Body" onRetry={refresh} /> : (
        <>
          {!loading && <p className="mind-body__meta mb-reading">{asOf ? `Reading for ${shortDay(asOf)}${earlier ? ", the latest with data" : ""}` : "No reading day yet"} · Compared with your own 28-day baseline</p>}
          {/* Taisun t411u: put the Overview take back. Same card, same spot as before round 4 (under the reading line, above Readiness). The slim layout stays. */}
          {!loading && <AmaraTake page="mindBody" className="mb-take" />}

          <section className="mb-section" aria-labelledby="mb-readiness">
            <div className="mb-section__head">
              <h2 id="mb-readiness" className="mb-section__title">Readiness</h2>
              {onOpen && <Button variant="plain" size="small" onClick={() => onOpen({ id: "health", view: "fitness" })}>Open Fitness ›</Button>}
            </div>
            {loading ? <ChartBox state="loading" label="Readiness" /> : (
              <>
                <p className="mb-section__lede">{driverSentence(readings) ?? "Today's score needs a week of baseline first."}</p>
                <ReadinessDrivers items={[...rankDrivers(readings), ...readings.filter((item) => !rankDrivers(readings).includes(item))]} />
              </>
            )}
          </section>

          <section className="mb-section" aria-labelledby="mb-drivers">
            <h2 id="mb-drivers" className="mb-section__title">Focus drivers</h2>
            <p className="mb-section__lede">How your neuro sessions line up with your body.</p>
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
          </section>

          <section className="mb-section" aria-labelledby="mb-context">
            <h2 id="mb-context" className="mb-section__title">Session body context</h2>
            <p className="mind-body__meta">{lastSession ? `Body state at the start of your ${tokyoDay(lastSession.start) ?? "last"} session` : "Body state at the start of each session"}</p>
            {ctx ? (
              <dl className="mb-also">
                <div><dt>Recovery</dt><dd>{num(ctx.recovery)}%</dd></div>
                <div><dt>HRV</dt><dd>{num(ctx.hrv_ms)} ms</dd></div>
                <div><dt>Resting HR</dt><dd>{num(ctx.resting_hr)} bpm</dd></div>
                <div><dt>Sleep</dt><dd>{typeof ctx.sleep_minutes === "number" ? hoursMinutes(ctx.sleep_minutes) : DASH}</dd></div>
              </dl>
            ) : <p className="mind-body__hint">{lastSession ? "No body context saved for this session. Sessions recorded before health sync was set up don't have one." : "No sessions yet."}</p>}
          </section>
        </>
      )}
      <p className="mind-body__disclaimer">{DISCLAIMER}</p>
      {state.status === "inactive" && <Button variant="secondary" size="small" onClick={refresh}>Check again</Button>}
    </div>
  );
}
