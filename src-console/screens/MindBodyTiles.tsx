// Mind–Body › Overview readiness band (Round 3 mock-up 12, decision 0079): Recovery as one hero tile with your usual range
// shaded on a bar, then HRV, resting heart rate and breathing as three stat columns, each with its last 14 days drawn over
// the usual band. Real readings only: a missing value or baseline says so, nothing is drawn for it. No rings.
import { lean, type MetricDef, type MetricReading } from "../lib/mindBodyDeep";
import type { NoopMetricPoint } from "../types";
import { deltaWords } from "../ui/charts/chartMath";
import { readingDelta } from "./MindBodyCharts";

const DASH = "—";
const TREND_DAYS = 14;

/** Breathing has no backend metric def: it comes from the snapshot's day rows (respRateBpm). */
export const BREATHING_DEF = { key: "breathing", label: "Breathing", unit: "/min", higherIsBetter: null, format: (v: number) => `${v.toFixed(1)}/min` } as unknown as MetricDef;

type Tone = "up" | "down" | "flat";
const toneOf = (r: MetricReading): Tone => (r.def.higherIsBetter === null ? "flat" : lean(r));

function Delta({ r }: { r: MetricReading }) {
  const d = (r.def.key as string) === "breathing" ? deltaWords(r.value, r.base?.mean ?? null, "/min", 1) : readingDelta(r);
  if (!d) return <span className="mb-chip" data-tone="flat">No baseline yet</span>;
  return <span className="mb-chip" data-tone={toneOf(r)}>{d.text.replace(/^[▲▼] /, d.dir === "up" ? "+" : d.dir === "down" ? "−" : "")}</span>;
}

/** The last 14 days as a line over the usual band (mean ± sd). Days without a value are skipped, never drawn as 0. */
export function MiniTrend({ points, reading, label }: { points: NoopMetricPoint[]; reading: MetricReading; label: string }) {
  const pts = points.filter((p): p is { day: string; value: number } => typeof p.value === "number" && Number.isFinite(p.value)).slice(-TREND_DAYS);
  if (pts.length < 2) return <p className="mb-tile__none">Not enough days to draw yet.</p>;
  const base = reading.base;
  const vals = pts.map((p) => p.value).concat(base ? [base.mean - base.sd, base.mean + base.sd] : []);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const W = 200, H = 55, pad = 5;
  const y = (v: number) => pad + (H - 2 * pad) * (1 - (v - lo) / span);
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg className="mb-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}, last ${pts.length} days${base ? ", with your usual range shaded" : ""}`} data-tone={toneOf(reading)}>
      {base && <rect className="mb-spark__band" x="0" y={y(base.mean + base.sd)} width={W} height={Math.max(1, y(base.mean - base.sd) - y(base.mean + base.sd))} rx="4" />}
      <polyline className="mb-spark__line" points={line} />
      <circle className="mb-spark__dot" cx={x(pts.length - 1)} cy={y(last.value)} r="4" />
    </svg>
  );
}

function Stat({ r, points, title }: { r: MetricReading; points: NoopMetricPoint[]; title: string }) {
  const [num, unit] = r.value === null ? [DASH, ""] : splitUnit(r.def.format(r.value));
  return (
    <div className="mb-stat">
      <div className="mb-stat__head"><span className="mb-stat__k">{title}</span>{r.value !== null && <Delta r={r} />}</div>
      <span className="mb-stat__v">{num}{unit && <small> {unit}</small>}</span>
      <MiniTrend points={points} reading={r} label={title} />
      <span className="mb-stat__usual">{r.base ? `Usual ${r.def.format(r.base.mean - r.base.sd)} to ${r.def.format(r.base.mean + r.base.sd)}` : "No baseline yet"}</span>
    </div>
  );
}

const splitUnit = (s: string): [string, string] => { const m = s.match(/^([−\d.,:hm\s+-]+?)\s?(ms|bpm|%|\/min)?$/); return m ? [m[1].trim(), m[2] ?? ""] : [s, ""]; };

/** Recovery hero + three stat columns. `recovery` drives the hero; `stats` are HRV, resting HR and breathing. */
export function ReadinessBand({ recovery, stats, label, tone }: {
  recovery: MetricReading;
  /** The readiness badge's tone (READINESS_COPY): success reads green, warning and danger copper. */
  tone: string;
  stats: Array<{ title: string; reading: MetricReading; points: NoopMetricPoint[] }>;
  label: string;
}) {
  const v = recovery.value, b = recovery.base;
  const pct = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  return (
    <div className="mb-band">
      <div className="mb-tile mb-tile--hero" data-tone={tone === "success" ? "up" : tone === "neutral" ? "flat" : "down"}>
        <div className="mb-stat__head"><span className="mb-stat__k">Recovery</span><span className="mb-chip" data-tone={tone === "success" ? "up" : tone === "neutral" ? "flat" : "down"} aria-label={`Readiness: ${label}`}>{label}</span></div>
        <span className="mb-hero-num" aria-label={v === null ? "No recovery reading" : `Recovery ${Math.round(v)}%`}>{v === null ? DASH : Math.round(v)}{v !== null && <small>%</small>}</span>
        <div className="mb-range-bar" role="img" aria-label={v === null ? "No recovery bar" : `Recovery on your usual range${b ? `, ${Math.round(b.mean - b.sd)} to ${Math.round(b.mean + b.sd)}` : ""}`}>
          {b && <span className="mb-range-bar__usual" style={{ left: pct(b.mean - b.sd), width: pct(2 * b.sd) }} />}
          {v !== null && <span className="mb-range-bar__you" style={{ left: pct(v) }} />}
        </div>
        <span className="mb-stat__usual">{b ? `Usual ${Math.round(b.mean - b.sd)} to ${Math.round(b.mean + b.sd)} · shaded` : "No baseline yet"}</span>
      </div>
      <div className="mb-tile mb-tile--stats">
        {stats.map((s) => <Stat key={s.title} r={s.reading} points={s.points} title={s.title} />)}
      </div>
    </div>
  );
}
