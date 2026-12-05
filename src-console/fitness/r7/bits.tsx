// Round 7 (mock-ups 22–26, decision 0084): the small shared pieces of the Fitness pages. Markup only; every
// number comes from the caller, which reads it from the same commands the earlier rounds used.
import type { CSSProperties, ReactNode } from "react";

export const css = (o: Record<string, string | number>) => o as CSSProperties;
export const fin = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export type Tone = "glow" | "copper" | "violet" | "blue" | undefined;

/** One glass card. `span` is its width on the 12-column grid; `big` uses the 21 px title. */
export function F7Card({ title, note, tone, span, big, hero, className, label, children, id, summary }: {
  title?: ReactNode; note?: ReactNode; tone?: Tone; span?: number; big?: boolean; hero?: boolean; className?: string; label?: string; children: ReactNode; id?: string; summary?: boolean;
}) {
  return (
    <section id={id} className={`f7-card${hero ? " f7-hero" : ""}${className ? ` ${className}` : ""}`} data-tone={tone} data-summary={summary ? "premium" : undefined} style={span ? css({ "--span": span }) : undefined}
      aria-label={label ?? (typeof title === "string" ? title : undefined)}>
      {(title || note) && <div className="f7-hd">{title ? <h3 className={big ? "f7-h2l" : "f7-h2"}>{title}</h3> : <span />}{note && <span className="f7-hd__note">{note}</span>}</div>}
      {children}
    </section>
  );
}

export function Grid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`f7-grid${className ? ` ${className}` : ""}`}>{children}</div>;
}

export function Pill({ tone, children, title }: { tone?: "mint" | "copper" | "violet" | "off" | "low"; children: ReactNode; title?: string }) {
  return <span className="f7-pill" data-tone={tone} title={title}><i aria-hidden="true" />{children}</span>;
}

/** A small figure: label, value (with unit) and an optional note. */
export function Tile({ k, v, unit, note, noteTone, children, className }: { k: ReactNode; v?: ReactNode; unit?: ReactNode; note?: ReactNode; noteTone?: "up" | "down"; children?: ReactNode; className?: string }) {
  return (
    <div className={`f7-tile${className ? ` ${className}` : ""}`}>
      <span className="f7-s">{k}</span>
      {v !== undefined && <b className="f7-tile__v">{v}{unit && <small> {unit}</small>}</b>}
      {children}
      {note && <span className="f7-s" data-tone={noteTone}>{note}</span>}
    </div>
  );
}

/** A score ring. `value` is 0–1. `band` draws a thin target arc just outside the ring (fractions of the same scale). */
export function Ring({ value, color, size = 144, stroke = 13, band, label, children, meter }: { value: number | null; color: string; size?: number; stroke?: number; band?: [number, number] | null; label: string; children: ReactNode;
  /** A score ring is a meter: name, value, range and the words a screen reader says. */
  meter?: { name: string; now: number; max: number; text: string } | null }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  const rb = r + stroke / 2 + 5;
  const cb = 2 * Math.PI * rb;
  const mid = size / 2;
  return (
    <div className="f7-ring" style={css({ width: size, height: size })} {...(meter ? { role: "meter", "aria-label": meter.name, "aria-valuenow": meter.now, "aria-valuemin": 0, "aria-valuemax": meter.max, "aria-valuetext": meter.text, title: label } : { role: "img", "aria-label": label })}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={mid} cy={mid} r={r} fill="none" className="f7-ring__track" strokeWidth={stroke} />
        {value != null && <circle cx={mid} cy={mid} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(c * v).toFixed(1)} ${c.toFixed(1)}`} transform={`rotate(-90 ${mid} ${mid})`} />}
        {band && <circle cx={mid} cy={mid} r={rb} fill="none" stroke={color} strokeOpacity={0.55} strokeWidth={3} strokeLinecap="round"
          strokeDasharray={`${(cb * (band[1] - band[0])).toFixed(1)} ${cb.toFixed(1)}`} strokeDashoffset={(-cb * band[0]).toFixed(1)} transform={`rotate(-90 ${mid} ${mid})`} />}
      </svg>
      <div className="f7-ring__in">{children}</div>
    </div>
  );
}

/** A sparkline with an optional dashed usual line and a soft fill. Nulls are skipped. */
export function Line({ values, color, h = 34, usual, fill = true, dot = true, label, w = 200 }: { values: Array<number | null>; color: string; h?: number; usual?: number | null; fill?: boolean; dot?: boolean; label?: string; w?: number }) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => fin(p[1]));
  if (pts.length < 2) return null;
  const all = [...pts.map((p) => p[1]), ...(fin(usual) ? [usual] : [])];
  const lo = Math.min(...all); const hi = Math.max(...all); const span = hi - lo || 1;
  const n = Math.max(1, values.length - 1);
  const xy = pts.map(([i, v]) => [(i / n) * w, h - 3 - ((v - lo) / span) * (h - 6)] as const);
  const d = "M" + xy.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");
  const uy = fin(usual) ? h - 3 - ((usual - lo) / span) * (h - 6) : null;
  const last = xy[xy.length - 1];
  return (
    <svg className="f7-line" viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {fill && <path d={`${d} L${xy[xy.length - 1][0].toFixed(1)} ${h} L${xy[0][0].toFixed(1)} ${h} Z`} fill={color} fillOpacity={0.12} />}
      {uy != null && <line x1={0} x2={w} y1={uy} y2={uy} className="f7-line__usual" vectorEffect="non-scaling-stroke" />}
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {dot && <circle cx={last[0]} cy={last[1]} r={3.5} fill={color} />}
    </svg>
  );
}

/** A thin range bar: the usual band shaded, today's dot on it. a, b, x are 0–1. */
export function RangeDot({ a, b, x, label, off }: { a: number; b: number; x: number; label: string; off?: boolean }) {
  return (
    <div className="f7-range" role="img" aria-label={label} style={css({ "--a": a, "--b": b, "--x": Math.max(0, Math.min(1, x)) })} data-off={off || undefined}>
      <span /><i />
    </div>
  );
}

export function Legend({ items }: { items: Array<{ label: ReactNode; color: string; value?: ReactNode }> }) {
  return <ul className="f7-legend" aria-hidden="true">{items.map((it, i) => <li key={i}><i style={{ background: it.color }} />{it.label}{it.value != null && <b> {it.value}</b>}</li>)}</ul>;
}

/** "1h 32m" from minutes. */
export const hm = (min: number) => { const m = Math.max(0, Math.round(min)); return `${Math.floor(m / 60)}h ${m % 60}m`; };
export const jstClock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
