// Mind–Body › Overview card faces, drawn as in Round 3 mock-up 12 (decision 0079 amendment, Taisun: "Mock-up exactly").
// Every number comes from the real readings; a value that isn't there is left out or says so, never invented. The detailed
// 0045 chart of each card sits under it behind "Show detailed chart" (`More`), so nothing from decision 0077 is lost.
import type { ReactNode } from "react";
import { hoursMinutes, inRange, lean, windowAverage, type MetricReading } from "../lib/mindBodyDeep";
import type { NoopMetricPoint } from "../types";
import { MiniTrend } from "./MindBodyTiles";

const DASH = "—";
type Tone = "up" | "down" | "flat";
const toneOf = (r: MetricReading): Tone => (r.def.higherIsBetter === null ? "flat" : lean(r));
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function Chip({ tone, children, label }: { tone: Tone; children: ReactNode; label?: string }) {
  return <span className="mb-chip" data-tone={tone} aria-label={label}>{children}</span>;
}

/** The card's detailed 0045 chart, one click away. */
export function More({ children, label = "Show detailed chart" }: { children: ReactNode; label?: string }) {
  return (
    <details className="mb-more">
      <summary>{label}</summary>
      <div className="mb-more__body">{children}</div>
    </details>
  );
}

/** Sleep: last night's total, the change from usual, one lane per stage (totals; NOOP stores no stage timing) and the key. */
export function SleepFace({ total, reading, stages, span, segments }: {
  total: number | null; reading: MetricReading; span: string | null;
  stages: Array<{ label: string; minutes: number; tone: string }>;
  /** The night's real stage segments (noop_hypnogram, epoch seconds). With them the lanes are a timeline across the night,
   *  as in mock-up 12; without them each lane shows the stage's total only, and says so. */
  segments?: Array<{ start: number; end: number; stage: "awake" | "light" | "deep" | "rem" }> | null;
}) {
  const max = Math.max(1, ...stages.map((s) => s.minutes));
  const delta = finite(total) && reading.base ? total - reading.base.mean : null;
  const deltaText = delta === null ? null : Math.abs(delta) < 5 ? "At your usual" : `${delta > 0 ? "+" : "−"}${hoursMinutes(Math.abs(delta)).replace(/^0h /, "")} vs usual`;
  const order = ["awake", "rem", "light", "deep"];
  const lanes = [...stages].sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
  const timeline = sleepTimeline(segments);
  return (
    <>
      {span && <p className="mb-face__aside">{span}</p>}
      <div className="mb-face__big">
        <span className="mb-big">{finite(total) ? hoursMinutes(total) : DASH}</span>
        {deltaText && <Chip tone={delta === null || Math.abs(delta) < 5 ? "flat" : toneOf(reading)}>{deltaText}</Chip>}
      </div>
      {lanes.length > 0 && (
        <>
          {timeline ? (
            <div className="mb-lanes" data-timeline="" role="img" aria-label={`Last night's stages across the night: ${lanes.map((s) => `${s.label} ${hoursMinutes(s.minutes)}`).join(", ")}`}>
              {LANES.map((tone) => (
                <div key={tone} className="mb-lanes__lane">
                  {timeline.filter((seg) => seg.tone === tone).map((seg, i) => <span key={i} data-tone={tone} style={{ left: `${seg.x}%`, width: `${Math.max(seg.w, 0.4)}%` }} />)}
                </div>
              ))}
            </div>
          ) : (
            <div className="mb-lanes" role="img" aria-label={`Last night by stage (totals; no stage timing for this night): ${lanes.map((s) => `${s.label} ${hoursMinutes(s.minutes)}`).join(", ")}`}>
              {lanes.map((s) => <div key={s.tone} className="mb-lanes__lane"><span data-tone={s.tone} style={{ width: `${(s.minutes / max) * 100}%` }} /></div>)}
            </div>
          )}
          <dl className="mb-key">
            {lanes.map((s) => <div key={s.tone}><dt><i data-tone={s.tone} aria-hidden="true" />{s.label}</dt><dd>{hoursMinutes(s.minutes)}</dd></div>)}
          </dl>
        </>
      )}
    </>
  );
}

const LANES = ["awake", "rem", "light", "deep"] as const;

/** Segments → lanes as percentages of the night (first start to last end). Null when there are no usable segments. */
export function sleepTimeline(segments?: Array<{ start: number; end: number; stage: string }> | null): Array<{ tone: string; x: number; w: number }> | null {
  const segs = (segments ?? []).filter((s) => finite(s.start) && finite(s.end) && s.end > s.start);
  if (segs.length === 0) return null;
  const t0 = Math.min(...segs.map((s) => s.start)), t1 = Math.max(...segs.map((s) => s.end));
  const span = t1 - t0;
  if (span <= 0) return null;
  return segs.map((s) => ({ tone: s.stage === "wake" ? "awake" : s.stage, x: ((s.start - t0) / span) * 100, w: ((s.end - s.start) / span) * 100 }));
}

/** Trends: one row per metric, the last 30 days drawn over your usual band, and which way it's going. */
export function TrendsFace({ rows }: { rows: Array<{ label: string; reading: MetricReading; points: NoopMetricPoint[] }> }) {
  const word = (r: MetricReading) => {
    const t = toneOf(r);
    if (r.value === null || !r.base) return { text: "No baseline", tone: "flat" as Tone };
    if (r.z !== null && Math.abs(r.z) < .25) return { text: "Usual", tone: "flat" as Tone };
    return { text: (r.delta ?? 0) > 0 ? "Up" : "Down", tone: t };
  };
  return (
    <>
      <ul className="mb-trows">
        {rows.map((row) => {
          const w = word(row.reading);
          return (
            <li key={row.label}>
              <span className="mb-trows__k">{row.label}</span>
              <MiniTrend points={row.points} reading={row.reading} label={`${row.label}, last 30 days`} days={30} compact />
              <Chip tone={w.tone}>{w.text}</Chip>
            </li>
          );
        })}
      </ul>
      <p className="mb-face__note">Shaded band = your usual range (the 28 days before).</p>
    </>
  );
}

/** Training load: the last 28 days of strain as bars (last week brightest), and this week ÷ the last four on a zone bar. */
export function LoadFace({ points, asOf, ratio }: { points: NoopMetricPoint[]; asOf: string | null; ratio: number | null }) {
  const days = inRange(points, asOf, 28);
  const vals = days.map((p) => (finite(p.value) ? p.value : null));
  const max = Math.max(1, ...vals.filter(finite));
  const peak = vals.reduce<number>((best, v, i) => (finite(v) && v > (vals[best] ?? -1) ? i : best), 0);
  const LO = 0.5, HI = 1.8;
  const at = ratio === null ? null : Math.max(0, Math.min(100, ((ratio - LO) / (HI - LO)) * 100));
  const zone = ratio === null ? null : ratio < 0.8 ? "Easy" : ratio <= 1.3 ? "Building" : "Too much";
  return (
    <div className="mb-load">
      <div className="mb-load__bars" role="img" aria-label={`Daily strain for the last ${days.length} days`}>
        {vals.map((v, i) => <span key={i} data-week={i >= vals.length - 7 || undefined} data-peak={(finite(v) && i === peak) || undefined} data-none={!finite(v) || undefined} style={{ height: `${finite(v) ? Math.max(4, (v / max) * 100) : 4}%` }} />)}
      </div>
      <div className="mb-load__ratio">
        <span className="mb-face__k">This week vs last 4</span>
        <span className="mb-big">{ratio === null ? DASH : ratio.toFixed(2)}</span>
        <div className="mb-zone" role="img" aria-label={ratio === null ? "No ratio yet" : `Ratio ${ratio.toFixed(2)}: ${zone}. Building is 0.8 to 1.3.`}>
          {at !== null && <span className="mb-zone__at" style={{ left: `${at}%` }} />}
        </div>
        <div className="mb-zone__labels"><span>Easy</span><span>Building</span><span>Too much</span></div>
      </div>
    </div>
  );
}

const shiftDay = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Week and month: four averages, each against the window before it. */
export function CompareFace({ series, asOf, format }: {
  series: { recovery: NoopMetricPoint[]; sleep: NoopMetricPoint[]; strain: NoopMetricPoint[] };
  asOf: string | null;
  format: { recovery: (v: number) => string; sleep: (v: number) => string; strain: (v: number) => string };
}) {
  const tile = (label: string, pts: NoopMetricPoint[], n: number, f: (v: number) => string, higherIsBetter: boolean | null, unit: (d: number) => string) => {
    const now = windowAverage(pts, asOf, n);
    const before = asOf ? windowAverage(pts, shiftDay(asOf, -n), n) : null;
    const d = finite(now) && finite(before) ? now - before : null;
    const tone: Tone = d === null || higherIsBetter === null || Math.abs(d) < 0.5 ? "flat" : (d > 0) === higherIsBetter ? "up" : "down";
    return (
      <div className="mb-ctile" key={label}>
        <span className="mb-face__k">{label}</span>
        <span className="mb-mid">{finite(now) ? f(now) : DASH}</span>
        {d !== null && <Chip tone={tone}>{`${d > 0 ? "+" : d < 0 ? "−" : ""}${unit(Math.abs(d))}`}</Chip>}
      </div>
    );
  };
  return (
    <div className="mb-ctiles">
      {tile("Recovery · week", series.recovery, 7, format.recovery, true, (d) => `${Math.round(d)}`)}
      {tile("Recovery · month", series.recovery, 30, format.recovery, true, (d) => `${Math.round(d)}`)}
      {tile("Sleep · week", series.sleep, 7, format.sleep, true, (d) => (d < 60 ? `${Math.round(d)}m` : hoursMinutes(d)))}
      {tile("Strain · week", series.strain, 7, format.strain, null, (d) => d.toFixed(1))}
    </div>
  );
}

/** Also that day: the day's other readings as rows. */
export function AlsoFace({ rows }: { rows: Array<[string, string]> }) {
  return (
    <ul className="mb-lrows">
      {rows.map(([label, value]) => <li key={label}><span>{label}</span><span className="mb-lrows__v">{value}</span></li>)}
    </ul>
  );
}

/** Focus drivers: how strongly each body reading lines up with your neuro focus (Pearson r over matched sessions). */
export function DriversFace({ rows, min }: { rows: Array<{ label: string; r: number | null; n: number }>; min: number }) {
  return (
    <>
      <ul className="mb-drows">
        {rows.map((row) => (
          <li key={row.label}>
            <span>{row.label}</span>
            <span className="mb-drows__bar" role="img" aria-label={row.r === null ? `${row.label}: not enough sessions yet` : `${row.label}: r = ${row.r.toFixed(2)} over ${row.n} sessions`}>
              {row.r !== null && <span data-tone={row.r >= 0 ? "up" : "down"} style={{ width: `${Math.min(100, Math.abs(row.r) * 100)}%` }} />}
            </span>
            <span className="mb-drows__v">{row.r === null ? `n = ${row.n}` : `${row.r >= 0 ? "+" : "−"}${Math.abs(row.r).toFixed(2)}`}</span>
          </li>
        ))}
      </ul>
      <p className="mb-face__note">{rows.some((row) => row.n >= min) ? "Correlation with your session focus, not causation." : `Collecting data: needs ${min} sessions with body data for a trend.`}</p>
    </>
  );
}
