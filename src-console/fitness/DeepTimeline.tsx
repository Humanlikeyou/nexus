// Mind–Body › Fitness › Deep Timeline (NOOP #575 FullDayChartView, "Every second of your day, zoomable."):
// one metric for one day, zoomed and panned from the whole day down to raw seconds. Opened from
// Today › Your day so far. The read layer (`noop_timeline_series`) picks the resolution; this view only
// draws what it returns, with last night's sleep and the day's workouts on top. Real data only.
import { ArrowLeft, ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { commands as bound } from "../bindings.gen";
import type { TimelineSeries_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, Card, SegmentedControl } from "../ui";
import {
  axisLabels, dayWord, formatValue, gapFor, isFullDay, linePath, panWindow, realPoints, resolutionLabel, shiftDay,
  spanPct, stats, TIMELINE_METRICS, valueRange, windowLabel, withUnit, zoomWindow, type TimelineMetric, type Window,
} from "./deepTimelineModel";
import "./deepTimeline.css";

const W = 1000;
const H = 220;
const TARGET_POINTS = 600;
const STROKE: Record<TimelineMetric, string> = {
  hr: "var(--tone-danger)", hrv: "var(--data-sleep-light)", spo2: "var(--data-sleep-light)", skinTemp: "var(--copper)",
  respiration: "var(--label-secondary)", motion: "var(--label-secondary)", bandSleepState: "var(--data-sleep-deep)",
};

type Read = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; value: TimelineSeries_Serialize };

export function DeepTimeline({ onBack }: { onBack: () => void }) {
  const [metric, setMetric] = useState<TimelineMetric>("hr");
  const [day, setDay] = useState<string | null>(null);
  const [win, setWin] = useState<Window | null>(null);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const last = read.state === "ready" ? read.value : null;
  const dayStart = last?.dayStart ?? null;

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

  const step = (delta: number) => { if (!last) return; setDay(shiftDay(last.day, delta)); setWin(null); };
  const atToday = !last || last.day >= last.today;
  const label = TIMELINE_METRICS.find((m) => m.value === metric)?.label ?? metric;

  return (
    <div className="hx-deep">
      <div className="hx-deep__bar">
        <Button size="small" variant="secondary" icon={ArrowLeft} onClick={onBack}>Today</Button>
        <span className="hx-sp" />
        <div className="hx-flex" role="group" aria-label="Day">
          <Button size="small" variant="secondary" icon={ChevronLeft} iconOnly aria-label="Previous day" onClick={() => step(-1)} disabled={!last} />
          <span className="hx-d hx-deep__day">{last ? dayWord(last.day, last.today) : "…"}</span>
          <Button size="small" variant="secondary" icon={ChevronRight} iconOnly aria-label="Next day" onClick={() => step(1)} disabled={atToday} />
        </div>
        <span className="hx-s">Source: {last?.source ?? "My WHOOP"}</span>
      </div>
      <SegmentedControl label="Timeline metric" size="small" value={metric} options={TIMELINE_METRICS} onChange={(m) => setMetric(m)} />
      <Card title={label} accessory={last ? <span className="hx-s">{resolutionLabel(last)}</span> : undefined}>
        {read.state === "error" ? (
          <div className="hx-deep__empty" role="alert"><p className="hx-k">{read.message}</p><Button size="small" variant="secondary" onClick={() => setTick((n) => n + 1)}>Try again</Button></div>
        ) : !last || dayStart == null ? (
          <p className="hx-k" role="status">Loading the day…</p>
        ) : (
          <Chart series={last} metric={metric} label={label} win={win ?? { start: last.dayStart, end: last.dayEnd }} setWin={setWin} dayStart={dayStart} />
        )}
      </Card>
    </div>
  );
}

function Chart({ series, metric, label, win, setWin, dayStart }: { series: TimelineSeries_Serialize; metric: TimelineMetric; label: string; win: Window; setWin: (w: Window | null) => void; dayStart: number }) {
  const points = useMemo(() => realPoints(series.points), [series.points]);
  const range = useMemo(() => valueRange(points, metric), [points, metric]);
  const path = useMemo(() => linePath(points, win, range, W, H, gapFor(series), metric === "bandSleepState"), [points, win, range, series, metric]);
  const s = stats(points);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; w: Window } | null>(null);
  const full = isFullDay(win, dayStart);
  const apply = (w: Window) => setWin(isFullDay(w, dayStart) ? null : w);
  const anchorOf = (clientX: number) => { const r = box.current?.getBoundingClientRect(); return r && r.width > 0 ? (clientX - r.left) / r.width : 0.5; };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => { if (e.deltaY === 0) return; apply(zoomWindow(win, e.deltaY > 0 ? 1.25 : 0.8, anchorOf(e.clientX), dayStart)); };
  const onDown = (e: PointerEvent<HTMLDivElement>) => { drag.current = { x: e.clientX, w: win }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current; const r = box.current?.getBoundingClientRect();
    if (!d || !r || r.width <= 0) return;
    apply(panWindow(d.w, -(e.clientX - d.x) / r.width, dayStart));
  };
  const onUp = () => { drag.current = null; };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const k: Record<string, () => Window> = { "+": () => zoomWindow(win, 0.5, 0.5, dayStart), "=": () => zoomWindow(win, 0.5, 0.5, dayStart), "-": () => zoomWindow(win, 2, 0.5, dayStart), ArrowLeft: () => panWindow(win, -0.25, dayStart), ArrowRight: () => panWindow(win, 0.25, dayStart) };
    if (k[e.key]) { e.preventDefault(); apply(k[e.key]()); } else if (e.key === "Escape" && !full) { e.preventDefault(); setWin(null); }
  };
  const sleep = series.sleep ? spanPct(series.sleep, win) : null;
  const labels = axisLabels(win);
  const latest = points.length ? points[points.length - 1] : null;

  return (
    <div className="hx-deep__chart">
      <div className="hx-flex hx-deep__tools">
        <span className="hx-s">{full ? "Scroll to zoom · drag to pan" : `Zoomed in to ${windowLabel(win)}. Drag to pan`}</span>
        <span className="hx-sp" />
        {latest && <span className="hx-d">{withUnit(metric, latest.value, series.unit)}</span>}
        <Button size="small" variant="secondary" icon={ZoomIn} iconOnly aria-label="Zoom in" onClick={() => apply(zoomWindow(win, 0.5, 0.5, dayStart))} disabled={win.end - win.start <= 60} />
        <Button size="small" variant="secondary" icon={ZoomOut} iconOnly aria-label="Zoom out" onClick={() => apply(zoomWindow(win, 2, 0.5, dayStart))} disabled={full} />
        {!full && <Button size="small" variant="secondary" onClick={() => setWin(null)}>Reset</Button>}
      </div>
      {/* A keyboard- and pointer-driven chart (like the sidebar resizer in shell/Sidebar.tsx): focusable so +/−
          zoom and the arrow keys pan; the Zoom in/out and Reset buttons above do the same for pointer-free use. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div ref={box} className="hx-deep__plot" tabIndex={0} role="application" aria-roledescription="zoomable chart" onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
        aria-label={s ? `${label}, ${windowLabel(win)}: minimum ${withUnit(metric, s.min, series.unit)}, average ${withUnit(metric, s.avg, series.unit)}, maximum ${withUnit(metric, s.max, series.unit)}. Plus and minus zoom, arrow keys pan.` : `${label}, ${windowLabel(win)}: no data.`}>
        {sleep && <i className="hx-deep__sleep" style={{ left: `${sleep.left}%`, width: `${sleep.width}%` }} title={`Sleep ${series.sleep?.label}`} />}
        {series.workouts.map((wk) => { const p = spanPct(wk, win); return p ? <i key={`${wk.start}-${wk.label}`} className="hx-deep__workout" style={{ left: `${p.left}%`, width: `${Math.max(p.width, 0.4)}%` }} title={wk.label} /> : null; })}
        {points.length === 0 ? (
          <div className="hx-deep__empty"><p className="hx-k">No {label.toLowerCase()} here</p><p className="hx-s">{series.emptyReason ?? "Nothing offloaded for this window yet."}</p></div>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><path d={path} className="hx-deep__line" style={{ stroke: STROKE[metric] }} /></svg>
        )}
      </div>
      <div className="hx-axis" aria-hidden="true">{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
      <ul className="hx-legend" aria-label="On the chart">
        {series.sleep && <li><i style={{ background: "var(--data-sleep)" }} />Sleep {series.sleep.label}</li>}
        {series.workouts.map((wk) => <li key={`${wk.start}-${wk.label}`}><i style={{ background: "var(--copper)" }} />{wk.label}</li>)}
        {s && <><li>Min <b>{formatValue(metric, s.min)}</b></li><li>Avg <b>{formatValue(metric, s.avg)}</b></li><li>Max <b>{formatValue(metric, s.max)}</b></li></>}
        {metric === "hrv" && series.hrvWindowSeconds != null && <li>rMSSD over a trailing {Math.round(series.hrvWindowSeconds / 60)}-minute window</li>}
        {metric === "spo2" && points.length > 0 && <li>Red/IR optical ratio, not a calibrated %</li>}
      </ul>
    </div>
  );
}

