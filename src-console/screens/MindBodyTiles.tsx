// Mind–Body › Overview readiness band (Round 3 mock-up 12, decision 0079): Recovery as one hero tile with your usual range
// shaded on a bar, then HRV, resting heart rate and breathing as three stat columns, each with its last 14 days drawn over
// the usual band. Real readings only: a missing value or baseline says so, nothing is drawn for it. No rings.
import { lean, type MetricDef, type MetricReading } from "../lib/mindBodyDeep";
import type { NoopMetricPoint } from "../types";

const DASH = "—";
const TREND_DAYS = 14;

/** Breathing has no backend metric def: it comes from the snapshot's day rows (respRateBpm). */
export const BREATHING_DEF = { key: "breathing", label: "Breathing", unit: "/min", higherIsBetter: null, format: (v: number) => `${v.toFixed(1)}/min` } as unknown as MetricDef;

type Tone = "up" | "down" | "flat";
const toneOf = (r: MetricReading): Tone => (r.def.higherIsBetter === null ? "flat" : lean(r));

/** The change from your usual, short (mock-up 12): "+9 ms", "−2 bpm", "Usual". */
function Delta({ r }: { r: MetricReading }) {
  if (r.value === null || !r.base) return <span className="mb-chip" data-tone="flat">No baseline yet</span>;
  const d = r.value - r.base.mean;
  const unit = r.def.unit === "%" ? " pts" : r.def.unit ? (r.def.unit.startsWith("/") ? r.def.unit : ` ${r.def.unit}`) : "";
  const digits = (r.def.key as string) === "breathing" ? 1 : 0;
  if (Math.abs(d) < (digits ? .05 : .5)) return <span className="mb-chip" data-tone="flat">Usual</span>;
  return <span className="mb-chip" data-tone={toneOf(r)}>{`${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(digits)}${unit}`}</span>;
}

/** The last 14 days as a line over the usual band (mean ± sd). Days without a value are skipped, never drawn as 0. */
export function MiniTrend({ points, reading, label, days = TREND_DAYS, compact = false }: { points: NoopMetricPoint[]; reading: MetricReading; label: string; days?: number; compact?: boolean }) {
  const pts = points.filter((p): p is { day: string; value: number } => typeof p.value === "number" && Number.isFinite(p.value)).slice(-days);
  if (pts.length < 2) return <p className="mb-tile__none">Not enough days to draw yet.</p>;
  const base = reading.base;
  const vals = pts.map((p) => p.value).concat(base ? [base.mean - base.sd, base.mean + base.sd] : []);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const W = 200, H = compact ? 34 : 55, pad = compact ? 3 : 5;
  const y = (v: number) => pad + (H - 2 * pad) * (1 - (v - lo) / span);
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg className="mb-spark" data-compact={compact || undefined} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}, last ${pts.length} days${base ? ", with your usual range shaded" : ""}`} data-tone={toneOf(reading)}>
      {base && <rect className="mb-spark__band" x="0" y={y(base.mean + base.sd)} width={W} height={Math.max(1, y(base.mean - base.sd) - y(base.mean + base.sd))} rx="4" />}
      <polyline className="mb-spark__line" points={line} />
      {!compact && <circle className="mb-spark__dot" cx={x(pts.length - 1)} cy={y(last.value)} r="4" />}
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
      <span className="mb-stat__usual">{r.base ? `Usual ${bare(r, r.base.mean - r.base.sd)} to ${bare(r, r.base.mean + r.base.sd)}` : "No baseline yet"}</span>
    </div>
  );
}

const bare = (r: MetricReading, v: number) => splitUnit(r.def.format(v))[0];
const splitUnit = (s: string): [string, string] => { const m = s.match(/^([−\d.,:hm\s+-]+?)\s?(ms|bpm|%|\/min)?$/); return m ? [m[1].trim(), m[2] ?? ""] : [s, ""]; };

/** Recovery hero + three stat columns. `recovery` drives the hero; `stats` are HRV, resting HR and breathing. */
export function ReadinessBand({ recovery, stats, tone }: {
  recovery: MetricReading;
  /** The readiness badge's tone (READINESS_COPY): success reads green, warning and danger copper. */
  tone: string;
  stats: Array<{ title: string; reading: MetricReading; points: NoopMetricPoint[] }>;
}) {
  const v = recovery.value, b = recovery.base;
  const pct = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  return (
    <div className="mb-band">
      <div className="mb-tile mb-tile--hero" data-tone={tone === "success" ? "up" : tone === "neutral" ? "flat" : "down"}>
        <div className="mb-stat__head"><span className="mb-stat__k">Recovery</span><span className="mb-chip" data-tone={toneOf(recovery)}>{recovery.value === null || !b ? "No baseline yet" : Math.abs(recovery.value - b.mean) < .5 ? "Usual" : recovery.value > b.mean ? "Above usual" : "Below usual"}</span></div>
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
