// Mind–Body › Fitness › Deep Timeline (NOOP #575 FullDayChartView, "Every second of your day, zoomable.").
// Round 8 (Taisun 2026-12-09: "more advanced and detailed"): every averaged point carries its spread (min–max
// band), a crosshair reads the exact time, value, spread and sleep stage under the pointer, the night's stages
// run under the chart, the window's low and high are marked, quick zooms go Day → 1 min, Shift-drag zooms to
// a selection, double-click zooms in, "All metrics" stacks every signal on one shared time axis, and today
// stays live (Amara catches up from NOOP and re-reads every minute). The read layer (`noop_timeline_series`)
// picks the resolution; this view only draws what it returns. Real data only.
import { ArrowLeft, ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject, type WheelEvent } from "react";
import { commands as bound } from "../bindings.gen";
import type { TimelineSeries_Serialize } from "../bindings.gen";
import { getHypnogram } from "../bridge";
import { friendlyError } from "../lib/friendlyError";
import { Button, Card, SegmentedControl } from "../ui";
import {
  axisLabels, bandPath, clockAt, coverage, dayWord, extremes, formatValue, gapFor, isFullDay, linePath, panWindow, pointAt, presetWindow, realPoints,
  resolutionLabel, selectionWindow, shiftDay, spanPct, stageAt, stats, STAGE_WORD, TIMELINE_METRICS, valueRange, windowLabel, withUnit, ZOOM_PRESETS, zoomWindow,
  type StageSpan, type TimelineMetric, type TimelinePoint, type Window,
} from "./deepTimelineModel";
import "./deepTimeline.css";

const W = 1000;
const H = 220;
const LANE_H = 84;
const TARGET_POINTS = 600;
const LANE_POINTS = 400;
export const LIVE_EVERY_MS = 60_000;
const STROKE: Record<TimelineMetric, string> = {
  hr: "var(--tone-danger)", hrv: "var(--data-sleep-light)", spo2: "var(--data-sleep-light)", skinTemp: "var(--copper)",
  respiration: "var(--label-secondary)", motion: "var(--label-secondary)", bandSleepState: "var(--data-sleep-deep)",
};
/** The lanes "All metrics" stacks (Band Sleep State is the stage strip underneath instead). */
export const LANES: TimelineMetric[] = ["hr", "hrv", "respiration", "skinTemp", "spo2", "motion"];
const STAGE_COLOR: Record<string, string> = { deep: "var(--data-sleep-deep)", rem: "var(--data-sleep)", light: "var(--data-sleep-light)", awake: "var(--data-sleep-awake)" };
const LAYOUTS = [{ value: "one", label: "One metric" }, { value: "all", label: "All metrics" }] as const;
type Layout = (typeof LAYOUTS)[number]["value"];

type Read = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; value: TimelineSeries_Serialize };
const nowS = () => Math.floor(Date.now() / 1000);
const labelOf = (m: TimelineMetric) => TIMELINE_METRICS.find((x) => x.value === m)?.label ?? m;

export function DeepTimeline({ onBack }: { onBack: () => void }) {
  const [layout, setLayout] = useState<Layout>("one");
  const [metric, setMetric] = useState<TimelineMetric>("hr");
  const [day, setDay] = useState<string | null>(null);
  const [win, setWin] = useState<Window | null>(null);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [stages, setStages] = useState<StageSpan[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const last = read.state === "ready" ? read.value : null;
  const dayStart = last?.dayStart ?? null;
  const isToday = !!last && last.day >= last.today;

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void Promise.resolve()
        .then(() => bound.noopTimelineSeries(day, metric, win?.start ?? null, win?.end ?? null, TARGET_POINTS))
        .then((value) => {
          if (!live) return;
          setRead({ state: "ready", value });
          if (day == null) setDay(value.day);
        }, (e) => { if (live) setRead({ state: "error", message: friendlyError(e, "The timeline couldn't be read. Try again in a moment.", "deep timeline") }); });
    }, win ? 150 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [day, metric, win, tick]);

  // The nights that touch this day: the one ending this morning and the one starting this evening.
  const shownDay = last?.day ?? null;
  useEffect(() => {
    if (!shownDay) return;
    let live = true;
    void Promise.all([shownDay, shiftDay(shownDay, 1)].map((d) => getHypnogram(d).catch(() => null))).then((hs) => {
      if (!live) return;
      const seen = new Set<string>();
      const segs: StageSpan[] = [];
      for (const h of hs) for (const s of Array.isArray(h?.segments) ? h!.segments : []) { const k = `${s.start}-${s.stage}`; if (!seen.has(k)) { seen.add(k); segs.push(s); } }
      setStages(segs.sort((a, b) => a.start - b.start));
    });
    return () => { live = false; };
  }, [shownDay]);

  // Today stays live: bring NOOP's newest rows over (no-op once Amara owns the strap), then re-read.
  useEffect(() => {
    if (!isToday) return;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      void bound.whoopTodayTail().catch(() => 0).then(() => { setTick((n) => n + 1); setUpdatedAt(nowS()); });
    }, LIVE_EVERY_MS);
    return () => window.clearInterval(t);
  }, [isToday]);

  const step = (delta: number) => { if (!last) return; setDay(shiftDay(last.day, delta)); setWin(null); setHover(null); };
  const label = labelOf(metric);
  const shownWin = last ? (win ?? { start: last.dayStart, end: last.dayEnd }) : null;
  const apply = (w: Window) => { if (dayStart != null) setWin(isFullDay(w, dayStart) ? null : w); };
  const center = () => (shownWin ? (hover ?? (isToday && !win ? Math.min(nowS(), shownWin.end) : (shownWin.start + shownWin.end) / 2)) : 0);

  return (
    <div className="hx-deep">
      <div className="hx-deep__bar">
        <Button size="small" variant="secondary" icon={ArrowLeft} onClick={onBack}>Today</Button>
        <span className="hx-sp" />
        <div className="hx-flex" role="group" aria-label="Day">
          <Button size="small" variant="secondary" icon={ChevronLeft} iconOnly aria-label="Previous day" onClick={() => step(-1)} disabled={!last} />
          <span className="hx-d hx-deep__day">{last ? dayWord(last.day, last.today) : "…"}</span>
          <Button size="small" variant="secondary" icon={ChevronRight} iconOnly aria-label="Next day" onClick={() => step(1)} disabled={!last || isToday} />
        </div>
        {isToday && <span className="hx-deep__live" aria-live="polite">Live{updatedAt ? ` · updated ${clockAt(updatedAt, { start: 0, end: 86_400 })}` : ""}</span>}
        <span className="hx-s">Source: {last?.source ?? "My WHOOP"}</span>
      </div>
      <div className="hx-deep__bar">
        <SegmentedControl label="Timeline layout" size="small" value={layout} options={LAYOUTS} onChange={(l) => { setLayout(l); setHover(null); }} />
        {layout === "one" && <SegmentedControl label="Timeline metric" size="small" value={metric} options={TIMELINE_METRICS} onChange={(m) => setMetric(m)} />}
      </div>
      <Card title={layout === "one" ? label : "All metrics"} accessory={last ? <span className="hx-s">{resolutionLabel(last)}</span> : undefined}>
        {read.state === "error" ? (
          <div className="hx-deep__empty" role="alert"><p className="hx-k">{read.message}</p><Button size="small" variant="secondary" onClick={() => setTick((n) => n + 1)}>Try again</Button></div>
        ) : !last || dayStart == null || !shownWin ? (
          <p className="hx-k" role="status">Loading the day…</p>
        ) : (
          <div className="hx-deep__chart">
            <div className="hx-flex hx-deep__tools">
              <span className="hx-s">{isFullDay(shownWin, dayStart) ? "Scroll to zoom · drag to pan · Shift-drag to zoom to a stretch" : `Zoomed in to ${windowLabel(shownWin)}. Drag to pan`}</span>
              <span className="hx-sp" />
              <div className="hx-flex hx-deep__presets" role="group" aria-label="Quick zoom">
                {ZOOM_PRESETS.map((p) => (
                  <Button key={p.label} size="small" variant={Math.abs(shownWin.end - shownWin.start - p.span) < 1 ? "primary" : "secondary"} onClick={() => apply(p.span >= 86_400 ? { start: dayStart, end: dayStart + 86_400 } : presetWindow(p.span, center(), dayStart))}>{p.label}</Button>
                ))}
              </div>
              <Button size="small" variant="secondary" icon={ZoomIn} iconOnly aria-label="Zoom in" onClick={() => apply(zoomWindow(shownWin, 0.5, 0.5, dayStart))} disabled={shownWin.end - shownWin.start <= 60} />
              <Button size="small" variant="secondary" icon={ZoomOut} iconOnly aria-label="Zoom out" onClick={() => apply(zoomWindow(shownWin, 2, 0.5, dayStart))} disabled={isFullDay(shownWin, dayStart)} />
              {!isFullDay(shownWin, dayStart) && <Button size="small" variant="secondary" onClick={() => setWin(null)}>Reset</Button>}
            </div>
            {layout === "one"
              ? <Chart series={last} metric={metric} label={label} win={shownWin} apply={apply} reset={() => setWin(null)} dayStart={dayStart} stages={stages} hover={hover} setHover={setHover} />
              : <Lanes day={last.day} win={shownWin} apply={apply} reset={() => setWin(null)} dayStart={dayStart} stages={stages} hover={hover} setHover={setHover} tick={tick} workouts={last.workouts} />}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Pointer, wheel and key handling shared by the big chart and every lane. Shift-drag selects a stretch. */
function useGestures(box: RefObject<HTMLDivElement | null>, win: Window, apply: (w: Window) => void, reset: () => void, dayStart: number, setHover: (ts: number | null) => void) {
  const drag = useRef<{ x: number; w: Window } | null>(null);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const share = (clientX: number) => { const r = box.current?.getBoundingClientRect(); return r && r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0.5; };
  const tsAt = (clientX: number) => win.start + (win.end - win.start) * share(clientX);
  return {
    sel,
    handlers: {
      onWheel: (e: WheelEvent<HTMLDivElement>) => { if (e.deltaY === 0) return; apply(zoomWindow(win, e.deltaY > 0 ? 1.25 : 0.8, share(e.clientX), dayStart)); },
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        if (e.shiftKey) { const a = share(e.clientX); setSel({ a, b: a }); } else drag.current = { x: e.clientX, w: win };
      },
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        if (sel) { setSel({ a: sel.a, b: share(e.clientX) }); return; }
        const d = drag.current; const r = box.current?.getBoundingClientRect();
        if (d && r && r.width > 0) { apply(panWindow(d.w, -(e.clientX - d.x) / r.width, dayStart)); return; }
        setHover(Math.round(tsAt(e.clientX)));
      },
      onPointerUp: () => {
        drag.current = null;
        if (sel) { if (Math.abs(sel.b - sel.a) > 0.01) apply(selectionWindow(win, sel.a, sel.b, dayStart)); setSel(null); }
      },
      onPointerCancel: () => { drag.current = null; setSel(null); },
      onPointerLeave: () => { if (!drag.current) setHover(null); },
      onDoubleClick: (e: MouseEvent<HTMLDivElement>) => apply(zoomWindow(win, 0.5, share(e.clientX), dayStart)),
      onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
        const k: Record<string, () => Window> = { "+": () => zoomWindow(win, 0.5, 0.5, dayStart), "=": () => zoomWindow(win, 0.5, 0.5, dayStart), "-": () => zoomWindow(win, 2, 0.5, dayStart), ArrowLeft: () => panWindow(win, -0.25, dayStart), ArrowRight: () => panWindow(win, 0.25, dayStart) };
        if (k[e.key]) { e.preventDefault(); apply(k[e.key]()); } else if (e.key === "Escape" && !isFullDay(win, dayStart)) { e.preventDefault(); reset(); }
      },
    },
  };
}

const topPct = (v: number, range: [number, number]) => (1 - (v - range[0]) / Math.max(1e-9, range[1] - range[0])) * 100;
const leftPct = (ts: number, w: Window) => ((ts - w.start) / Math.max(1, w.end - w.start)) * 100;

type ChartProps = { series: TimelineSeries_Serialize; metric: TimelineMetric; label: string; win: Window; apply: (w: Window) => void; reset: () => void; dayStart: number; stages: StageSpan[]; hover: number | null; setHover: (ts: number | null) => void };

function Chart({ series, metric, label, win, apply, reset, dayStart, stages, hover, setHover }: ChartProps) {
  const points = useMemo(() => realPoints(series.points), [series.points]);
  const range = useMemo(() => valueRange(points, metric), [points, metric]);
  const gap = gapFor(series);
  const stepped = metric === "bandSleepState";
  const path = useMemo(() => linePath(points, win, range, W, H, gap, stepped), [points, win, range, gap, stepped]);
  const band = useMemo(() => (stepped ? "" : bandPath(points, win, range, W, H, gap)), [points, win, range, gap, stepped]);
  const s = stats(points);
  const ext = extremes(points);
  const cov = coverage(points, win, series.isRaw ? 1 : series.bucketSeconds);
  const box = useRef<HTMLDivElement>(null);
  const { sel, handlers } = useGestures(box, win, apply, reset, dayStart, setHover);
  const sleep = series.sleep ? spanPct(series.sleep, win) : null;
  const labels = axisLabels(win);
  const latest = points.length ? points[points.length - 1] : null;
  const at = hover != null ? pointAt(points, hover, gap) : null;
  const stageNow = hover != null ? stageAt(stages, hover) : null;

  return (
    <>
      <div className="hx-flex">
        <span className="hx-sp" />
        {latest && <span className="hx-d">{withUnit(metric, latest.value, series.unit)}</span>}
      </div>
      {/* A keyboard- and pointer-driven chart (like the sidebar resizer in shell/Sidebar.tsx): focusable so +/−
          zoom and the arrow keys pan; the Zoom in/out and Reset buttons above do the same for pointer-free use. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div ref={box} className="hx-deep__plot" tabIndex={0} role="application" aria-roledescription="zoomable chart" {...handlers}
        aria-label={s ? `${label}, ${windowLabel(win)}: minimum ${withUnit(metric, s.min, series.unit)}, average ${withUnit(metric, s.avg, series.unit)}, maximum ${withUnit(metric, s.max, series.unit)}. Plus and minus zoom, arrow keys pan.` : `${label}, ${windowLabel(win)}: no data.`}>
        {sleep && stages.length === 0 && <i className="hx-deep__sleep" style={{ left: `${sleep.left}%`, width: `${sleep.width}%` }} title={`Sleep ${series.sleep?.label}`} />}
        {series.workouts.map((wk) => { const p = spanPct(wk, win); return p ? <i key={`${wk.start}-${wk.label}`} className="hx-deep__workout" style={{ left: `${p.left}%`, width: `${Math.max(p.width, 0.4)}%` }} title={wk.label} /> : null; })}
        {points.length === 0 ? (
          <div className="hx-deep__empty"><p className="hx-k">No {label.toLowerCase()} here</p><p className="hx-s">{series.emptyReason ?? "Nothing offloaded for this window yet."}</p></div>
        ) : (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              {band && <path d={band} className="hx-deep__band" style={{ fill: STROKE[metric] }} />}
              <path d={path} className="hx-deep__line" style={{ stroke: STROKE[metric] }} />
            </svg>
            {ext && !stepped && ext.max.ts >= win.start && ext.max.ts <= win.end && <Marker p={ext.max} win={win} range={range} text={`High ${formatValue(metric, ext.max.value)} · ${clockAt(ext.max.ts, win)}`} up />}
            {ext && !stepped && ext.min.ts !== ext.max.ts && ext.min.ts >= win.start && ext.min.ts <= win.end && <Marker p={ext.min} win={win} range={range} text={`Low ${formatValue(metric, ext.min.value)} · ${clockAt(ext.min.ts, win)}`} />}
          </>
        )}
        {hover != null && hover >= win.start && hover <= win.end && (
          <>
            <i className="hx-deep__cross" style={{ left: `${leftPct(hover, win)}%` }} />
            {at && <i className="hx-deep__dot" style={{ left: `${leftPct(at.ts, win)}%`, top: `${topPct(at.value, range)}%`, background: STROKE[metric] }} />}
            <div className="hx-deep__tip" style={leftPct(hover, win) > 70 ? { right: `${100 - leftPct(hover, win)}%` } : { left: `${leftPct(hover, win)}%` }}>
              <b>{clockAt(at?.ts ?? hover, win)}</b>
              <span>{at ? withUnit(metric, at.value, series.unit) : "No reading"}</span>
              {at?.lo != null && at.hi != null && at.hi > at.lo && <span className="hx-s">range {formatValue(metric, at.lo)}–{formatValue(metric, at.hi)}</span>}
              {stageNow && <span className="hx-s">Asleep · {STAGE_WORD[stageNow] ?? stageNow}</span>}
            </div>
          </>
        )}
        {sel && <i className="hx-deep__sel" style={{ left: `${Math.min(sel.a, sel.b) * 100}%`, width: `${Math.abs(sel.b - sel.a) * 100}%` }} />}
      </div>
      <StageStrip stages={stages} win={win} />
      <div className="hx-axis" aria-hidden="true">{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
      <p className="hx-deep__readout" aria-live="polite">{hover != null ? `${clockAt(at?.ts ?? hover, win)}: ${at ? withUnit(metric, at.value, series.unit) : "no reading"}${at?.lo != null && at.hi != null && at.hi > at.lo ? `, range ${formatValue(metric, at.lo)} to ${formatValue(metric, at.hi)}` : ""}${stageNow ? `, ${STAGE_WORD[stageNow] ?? stageNow} sleep` : ""}` : ""}</p>
      <ul className="hx-legend" aria-label="On the chart">
        {series.sleep && <li><i style={{ background: "var(--data-sleep)" }} />Sleep {series.sleep.label}</li>}
        {series.workouts.map((wk) => <li key={`${wk.start}-${wk.label}`}><i style={{ background: "var(--copper)" }} />{wk.label}</li>)}
        {s && ext && <>
          <li>Min <b>{formatValue(metric, s.min)}</b> at {clockAt(ext.min.ts, win)}</li>
          <li>Avg <b>{formatValue(metric, s.avg)}</b></li>
          <li>Max <b>{formatValue(metric, s.max)}</b> at {clockAt(ext.max.ts, win)}</li>
          <li>Coverage <b>{Math.round(cov * 100)}%</b></li>
          <li>{points.length.toLocaleString("en-US")} {series.isRaw ? "readings" : "averages"}</li>
        </>}
        {!series.isRaw && points.some((p) => p.lo != null) && <li><i style={{ background: STROKE[metric], opacity: 0.3 }} />Shaded: low to high inside each average</li>}
        {metric === "hrv" && series.hrvWindowSeconds != null && <li>rMSSD over a trailing {Math.round(series.hrvWindowSeconds / 60)}-minute window</li>}
        {metric === "spo2" && points.length > 0 && <li>Red/IR optical ratio, not a calibrated %</li>}
        {metric === "respiration" && points.length > 0 && <li>The strap&apos;s raw respiration signal, not breaths per minute</li>}
        {metric === "skinTemp" && points.length > 0 && <li>Wrist skin, anchored to your strap like NOOP; gaps are loose or off-wrist stretches</li>}
      </ul>
    </>
  );
}

function Marker({ p, win, range, text, up }: { p: TimelinePoint; win: Window; range: [number, number]; text: string; up?: boolean }) {
  return <span className="hx-deep__mark" data-up={up ? "" : undefined} style={{ left: `${leftPct(p.ts, win)}%`, top: `${topPct(p.value, range)}%` }}><i /><em>{text}</em></span>;
}

function StageStrip({ stages, win }: { stages: StageSpan[]; win: Window }) {
  const shown = stages.flatMap((s) => { const p = spanPct(s, win); return p ? [{ ...s, ...p }] : []; });
  if (shown.length === 0) return null;
  const kinds = [...new Set(shown.map((s) => s.stage))];
  return (
    <div className="hx-deep__stages-wrap">
      <div className="hx-deep__stages" role="img" aria-label={`Sleep stages in this window: ${kinds.map((k) => STAGE_WORD[k] ?? k).join(", ")}`}>
        {shown.map((s) => <i key={`${s.start}-${s.stage}`} data-stage={s.stage} style={{ left: `${s.left}%`, width: `${Math.max(s.width, 0.15)}%`, background: STAGE_COLOR[s.stage] ?? "var(--data-sleep)" }} />)}
      </div>
      <ul className="hx-legend" aria-label="Sleep stages">{(["deep", "rem", "light", "awake"] as const).filter((k) => kinds.includes(k)).map((k) => <li key={k}><i style={{ background: STAGE_COLOR[k] }} />{STAGE_WORD[k]}</li>)}</ul>
    </div>
  );
}

// ── All metrics: one lane per signal on the shared window and crosshair ──
function Lanes({ day, win, apply, reset, dayStart, stages, hover, setHover, tick, workouts }: { day: string; win: Window; apply: (w: Window) => void; reset: () => void; dayStart: number; stages: StageSpan[]; hover: number | null; setHover: (ts: number | null) => void; tick: number; workouts: TimelineSeries_Serialize["workouts"] }) {
  const box = useRef<HTMLDivElement>(null);
  const { sel, handlers } = useGestures(box, win, apply, reset, dayStart, setHover);
  const full = isFullDay(win, dayStart);
  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div ref={box} className="hx-deep__lanes" tabIndex={0} role="application" aria-roledescription="zoomable chart" aria-label={`Every metric, ${windowLabel(win)}. Plus and minus zoom, arrow keys pan.`} {...handlers}>
        {LANES.map((m) => <Lane key={m} day={day} metric={m} win={win} full={full} hover={hover} tick={tick} />)}
        {workouts.map((wk) => { const p = spanPct(wk, win); return p ? <i key={`${wk.start}-${wk.label}`} className="hx-deep__lanewk" style={{ left: `${p.left}%`, width: `${Math.max(p.width, 0.4)}%` }} title={wk.label} /> : null; })}
        {hover != null && hover >= win.start && hover <= win.end && <i className="hx-deep__cross" style={{ left: `${leftPct(hover, win)}%` }} />}
        {sel && <i className="hx-deep__sel" style={{ left: `${Math.min(sel.a, sel.b) * 100}%`, width: `${Math.abs(sel.b - sel.a) * 100}%` }} />}
      </div>
      <StageStrip stages={stages} win={win} />
      <div className="hx-axis" aria-hidden="true">{axisLabels(win).map((l, i) => <span key={i}>{l}</span>)}</div>
      <p className="hx-deep__readout" aria-live="polite">{hover != null ? `${clockAt(hover, win)}${stageAt(stages, hover) ? ` · ${STAGE_WORD[stageAt(stages, hover)!] ?? stageAt(stages, hover)} sleep` : ""}` : "Point at the chart to read every metric at that moment."}</p>
    </>
  );
}

function Lane({ day, metric, win, full, hover, tick }: { day: string; metric: TimelineMetric; win: Window; full: boolean; hover: number | null; tick: number }) {
  const [s, setS] = useState<TimelineSeries_Serialize | null | "error">(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void Promise.resolve().then(() => bound.noopTimelineSeries(day, metric, full ? null : win.start, full ? null : win.end, LANE_POINTS))
        .then((v) => { if (live) setS(v); }, () => { if (live) setS("error"); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [day, metric, win.start, win.end, full, tick]);
  const series = s && s !== "error" ? s : null;
  const points = useMemo(() => (series ? realPoints(series.points) : []), [series]);
  const range = useMemo(() => valueRange(points, metric), [points, metric]);
  const gap = series ? gapFor(series) : 120;
  const label = labelOf(metric);
  const at = hover != null ? pointAt(points, hover, gap) : null;
  const shown = at ?? (points.length ? points[points.length - 1] : null);
  const st = stats(points);
  return (
    <div className="hx-deep__lane">
      <div className="hx-deep__lanehd">
        <b>{label}</b>
        <span className="hx-d">{shown && series ? withUnit(metric, shown.value, series.unit) : s === "error" ? "couldn't read" : series ? "—" : "…"}</span>
        {st && series && <span className="hx-s">{formatValue(metric, st.min)}–{formatValue(metric, st.max)}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${LANE_H}`} preserveAspectRatio="none" aria-hidden="true">
        {points.length > 0 && <>
          <path d={bandPath(points, win, range, W, LANE_H, gap)} className="hx-deep__band" style={{ fill: STROKE[metric] }} />
          <path d={linePath(points, win, range, W, LANE_H, gap)} className="hx-deep__line" style={{ stroke: STROKE[metric] }} />
        </>}
      </svg>
      {series && points.length === 0 && <span className="hx-s hx-deep__laneempty">{series.emptyReason ?? "No readings here."}</span>}
      {at && <i className="hx-deep__dot" style={{ left: `${leftPct(at.ts, win)}%`, top: `calc(22px + ${topPct(at.value, range) / 100} * ${LANE_H}px)`, background: STROKE[metric] }} />}
    </div>
  );
}
