/**
 * Prompt 33: the small pieces every Neuro screen shares, drawn to the mock-ups: card, segmented control, the
 * step line, stat tiles, the band donut and the live band rings. Pure: they draw what they are given.
 */
import { useId, type ReactNode } from "react";
import "./nm.css";

export type Tint = "mint" | "blue" | "violet";
export function NmCard({ title, aside, tint, children, className, label, id, as = "section", ...rest }: {
  title?: ReactNode; aside?: ReactNode; tint?: Tint; children?: ReactNode; className?: string;
  /** aria-label when there is no visible title. */ label?: string; id?: string; as?: "section" | "aside" | "div";
} & Record<`data-${string}`, string | undefined>) {
  const Tag = as;
  const auto = useId();
  const hid = `${id ?? auto}-t`;
  return (
    <Tag className={`nm-card${className ? ` ${className}` : ""}`} data-tint={tint} aria-label={title ? undefined : label} aria-labelledby={title && hid ? hid : undefined} id={id} {...rest}>
      {(title || aside) && <div className="nm-card__head">{title ? <h2 id={hid} className="nm-card__title">{title}</h2> : <span />}{aside && <div className="nm-card__aside">{aside}</div>}</div>}
      {children}
    </Tag>
  );
}

export function NmSeg<T extends string | number>({ label, value, options, onChange, disabled, size }: { label: string; value: T; options: Array<{ value: T; label: ReactNode }>; onChange: (v: T) => void; disabled?: boolean; size?: "s" }) {
  return (
    <div className="nm-seg" data-size={size} role="group" aria-label={label}>
      {options.map((o) => <button key={String(o.value)} type="button" aria-pressed={o.value === value} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export type NmStepState = "done" | "now" | "next" | "off" | "skipped";
export type NmStep = { title: string; sub: string; state: NmStepState; tone?: "copper" | "mint" | "blue"; toggle?: { pressed: boolean; onToggle: () => void; label: string; disabled?: boolean } };
/** Calibrate › Train › Rest & compare (or Check › Breathe › Done): numbered circles joined by lines. */
export function NmSteps({ steps, label, bare }: { steps: NmStep[]; label: string; /** No inset box (the live bar). */ bare?: boolean }) {
  return (
    <ol className={bare ? "nm-steps nm-steps--bare" : "nm-steps"} aria-label={label}>
      {steps.map((s, i) => {
        const mark = s.state === "done" ? "✓" : s.state === "now" ? "" : String(i + 1);
        const body = <><span className="nm-step__n" aria-hidden="true">{mark}</span><span className="nm-step__t"><b>{s.title}</b><small>{s.sub}</small></span></>;
        return (
          <li key={s.title} className="nm-step-wrap" style={{ display: "contents" }}>
            {i > 0 && <span className="nm-steps__line" data-done={steps[i - 1].state === "done" ? "" : undefined} aria-hidden="true" />}
            <span className="nm-step" data-state={s.state} data-tone={s.tone} aria-current={s.state === "now" ? "step" : undefined}>
              {s.toggle ? <button type="button" aria-pressed={s.toggle.pressed} aria-label={s.toggle.label} disabled={s.toggle.disabled} onClick={s.toggle.onToggle}>{body}</button> : <div>{body}</div>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function NmStat({ k, v, note, tone, noteTone }: { k: string; v: ReactNode; note?: ReactNode; tone?: "mint" | "blue"; noteTone?: "mint" }) {
  return <div className="nm-stat"><span>{k}</span><b className="nm-num" data-tone={tone}>{v}</b>{note != null && <small data-tone={noteTone}>{note}</small>}</div>;
}

export const BAND_COLOR: Record<string, string> = { delta: "var(--nm-delta)", theta: "var(--nm-theta)", alpha: "var(--nm-alpha)", beta: "var(--nm-beta)", gamma: "var(--nm-gamma)" };
export const BAND_GLYPH: Record<string, string> = { delta: "δ", theta: "θ", alpha: "α", beta: "β", gamma: "γ" };
export const BAND_NAME: Record<string, string> = { delta: "Delta", theta: "Theta", alpha: "Alpha", beta: "Beta", gamma: "Gamma" };
export const BAND_ORDER = ["delta", "theta", "alpha", "beta", "gamma"] as const;
type Shares = Record<(typeof BAND_ORDER)[number], number>;
type Range = { lo: number; hi: number };

const polar = (cx: number, cy: number, r: number, a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, r1, a0), [x1, y1] = polar(cx, cy, r1, a1), [x2, y2] = polar(cx, cy, r0, a1), [x3, y3] = polar(cx, cy, r0, a0);
  return `M${x0} ${y0}A${r1} ${r1} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z`;
}

/** The last session's band shares as a donut, delta to gamma clockwise from the top; dots on the rim mark your usual share. */
export function BandDonut({ shares, usual, line1, line2, label }: { shares: Shares | null; usual: Record<string, Range> | null; line1: string; line2: string; label: string }) {
  const cx = 110, cy = 110, r0 = 66, r1 = 98;
  let a = 0;
  const gap = 0.025;
  return (
    <svg viewBox="0 0 220 220" role="img" aria-label={label}>
      <circle cx={cx} cy={cy} r={r0 - 6} fill="rgba(0,0,0,.22)" />
      {shares ? BAND_ORDER.map((k) => {
        const span = (Math.max(0, shares[k]) / 100) * Math.PI * 2;
        const a0 = a + gap, a1 = a + span - gap; a += span;
        const mid = (a0 + a1) / 2;
        const u = usual?.[k];
        const dot = u ? polar(cx, cy, r1 + 10, mid) : null;
        return <g key={k}>{a1 > a0 && <path d={arc(cx, cy, r0, r1, a0, a1)} fill={BAND_COLOR[k]} />}{dot && <circle cx={dot[0]} cy={dot[1]} r={2.6} fill={BAND_COLOR[k]} opacity={0.8} />}</g>;
      }) : <circle cx={cx} cy={cy} r={(r0 + r1) / 2} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth={r1 - r0} />}
      <text className="nm-ring__c1" x={cx} y={cy - 8} textAnchor="middle">{line1}</text>
      <text className="nm-ring__c2" x={cx} y={cy + 24} textAnchor="middle">{line2}</text>
    </svg>
  );
}

/** Live band power as concentric rings: one per band, thicker and brighter as its share grows. */
export function LiveRings({ bands, label }: { bands: Partial<Shares> | null; label: string }) {
  const cx = 90, cy = 90;
  const radii: Record<string, number> = { gamma: 82, beta: 74, alpha: 62, theta: 50, delta: 42 };
  const top = bands ? [...BAND_ORDER].sort((x, y) => (bands[y] ?? 0) - (bands[x] ?? 0))[0] : null;
  return (
    <svg viewBox="0 0 180 180" role="img" aria-label={label}>
      <circle cx={cx} cy={cy} r={34} fill="rgba(0,0,0,.25)" />
      {BAND_ORDER.map((k) => {
        const v = bands?.[k] ?? null;
        const w = v == null ? 1.5 : Math.max(1.5, Math.min(14, (v / 100) * 36));
        return <circle key={k} cx={cx} cy={cy} r={radii[k]} fill="none" stroke={BAND_COLOR[k]} strokeWidth={w} opacity={v == null ? 0.25 : 0.45 + Math.min(0.55, v / 60)} style={v != null && k === top ? { filter: "drop-shadow(0 0 6px rgba(79,214,169,.5))" } : undefined} />;
      })}
      <text className="nm-ring__l1" x={cx} y={cy - 5} textAnchor="middle">Now</text>
      <text className="nm-ring__l2" x={cx} y={cy + 15} textAnchor="middle">{bands && top ? `${BAND_NAME[top]} ${Math.round(bands[top] ?? 0)}%` : "at rest"}</text>
    </svg>
  );
}

/** Band shares as bars (mock-up 03, the live rings card). */
export function BandBars({ bands }: { bands: Partial<Shares> | null }) {
  return (
    <div className="nm-bandbars" role="list" aria-label="Band power now">
      {BAND_ORDER.map((k) => {
        const v = bands?.[k];
        return (
          <div key={k} className="nm-bandbar" role="listitem">
            <span>{BAND_GLYPH[k]} {BAND_NAME[k]}</span>
            <span className="nm-bandbar__track"><span style={{ width: `${v == null ? 0 : Math.min(100, (v / 40) * 100)}%`, background: BAND_COLOR[k] }} /></span>
            <em className="nm-num">{v == null ? "—" : `${Math.round(v)}%`}</em>
          </div>
        );
      })}
    </div>
  );
}

/** A thin line chart over a fixed box, for 0–100 style series. Gaps (null) break the line. */
export function linePath(values: Array<number | null>, w: number, h: number, lo: number, hi: number, pad = 4): string {
  const n = values.length;
  if (n < 2) return "";
  let d = "", pen = false;
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) { pen = false; return; }
    const x = (i / (n - 1)) * w, y = pad + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (h - 2 * pad);
    d += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; pen = true;
  });
  return d;
}
