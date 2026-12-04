// Life › Overview tiles: small glanceable visuals built from the round 4 primitives (Meter, Badge, Button, Sparkline) and tokens only.
// Bars, strips and numbers; no rings.
import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import { Badge, Button, Meter, Sparkline, type Tone } from "../../ui";
import { PACE_LABEL, weekRatios, type Cell, type HabitRow, type Pace } from "./model";
import "./glance.css";

const PACE_TONE: Record<Pace, Tone> = { ahead: "success", on_pace: "success", behind: "warning", none: "neutral" };
const PACE_COLOR: Record<Pace, string> = { ahead: "var(--tone-success)", on_pace: "var(--accent)", behind: "var(--tone-warning)", none: "var(--label-tertiary)" };

/** Goal bar with a tick where the plan says you'd be today (the briefing's expected %). */
export function PaceBar({ pct, expected, pace, label }: { pct: number | null; expected: number | null; pace: Pace; label: string }) {
  return (
    <div className="lg-pace">
      <Meter label={label} value={pct} color={PACE_COLOR[pace]} valueText={pct == null ? "no percentage yet" : `${pct}%${expected != null ? `, plan says ${expected}% by today` : ""}`} />
      {expected != null && <span className="lg-pace__tick" style={{ left: `${expected}%` }} title={`Where the plan says you'd be today: ${expected}%`} aria-hidden="true" />}
    </div>
  );
}
export const PaceBadge = ({ pace }: { pace: Pace }) => (pace === "none" ? null : <Badge tone={PACE_TONE[pace]}>{PACE_LABEL[pace]}</Badge>);

/** "3d", "Today", "5 wk": the colour says how soon and the text says it too. */
export function Countdown({ days }: { days: number | null }) {
  if (days == null) return null;
  if (days < 0) return <Badge tone="danger" title={`${-days} day${days === -1 ? "" : "s"} ago`}>Past due</Badge>;
  const tone: Tone = days <= 3 ? "danger" : days <= 14 ? "warning" : days <= 45 ? "info" : "neutral";
  const text = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 14 ? `${days}d` : days < 90 ? `${Math.round(days / 7)} wk` : `${Math.round(days / 30)} mo`;
  return <Badge tone={tone} title={`In ${days} day${days === 1 ? "" : "s"}`}>{text}</Badge>;
}

const CELL_LABEL: Record<Cell, string> = { done: "done", not_done: "not done", no_record: "no record", future: "upcoming" };
/** 28 days, oldest to newest. */
export function HabitStrip({ days, label }: { days: Cell[]; label: string }) {
  const done = days.filter((s) => s === "done").length;
  const none = days.filter((s) => s === "no_record").length;
  return (
    <ul className="lg-strip" aria-label={`${label}: ${done} done${none ? `, ${none} with no record` : ""}`}>
      {days.map((s, i) => <li key={i} data-s={s} title={CELL_LABEL[s]} />)}
    </ul>
  );
}

export const HabitSpark = ({ row }: { row: HabitRow }) => (
  <Sparkline values={weekRatios(row.weeks)} label={`${row.habit.title}, share of the weekly target met, last 12 weeks`} format={(v) => `${Math.round(v)}%`} size="sm" />
);

/** `short` (Overview's habit rows, mock-up 11): "6 days"; otherwise "6 days in a row". */
export function Streak({ n, capped, short = false }: { n: number; capped: boolean; short?: boolean }) {
  return <span className="lg-streak" data-zero={n === 0 || undefined} title={short ? `${n} ${n === 1 ? "day" : "days"} in a row` : undefined}><b>{n}{capped ? "+" : ""}</b><small>{n === 1 ? "day" : "days"}{short ? "" : " in a row"}</small></span>;
}

/** Done / Not today for today's record (`habit_mark`), as two small icon buttons so a habit fits on one row (mock-up 11).
 *  The marked one is filled and pressed; the other choice stays one click away. */
export function HabitMark({ row, disabled, onMark }: { row: HabitRow; disabled: boolean; onMark: (done: boolean) => void }) {
  if (row.paused) return <Badge tone="neutral">Paused</Badge>;
  const t = row.habit.title;
  return (
    <span className="lg-mark">
      <Button size="small" iconOnly icon={Check} variant={row.today === "done" ? "primary" : "secondary"} aria-pressed={row.today === "done"} disabled={disabled}
        aria-label={`${row.today === "done" ? "Marked done today" : "Done today"}: ${t}`} onClick={() => onMark(true)} />
      <Button size="small" iconOnly icon={X} variant={row.today === "not_done" ? "primary" : "plain"} aria-pressed={row.today === "not_done"} disabled={disabled}
        aria-label={`${row.today === "not_done" ? "Marked not today" : "Not today"}: ${t}`} onClick={() => onMark(false)} />
    </span>
  );
}

export const AreaChip = ({ name }: { name: string | null }) => (name ? <span className="lg-area">{name}</span> : null);

export const Big = ({ value, unit }: { value: ReactNode; unit?: ReactNode }) => (
  <span className="lg-big"><b>{value}</b>{unit != null && unit !== "" && <small>{unit}</small>}</span>
);

/** A tile's plain-language empty state: what's missing, and where to fill it in. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="lg-empty">
      <p className="lg-empty__t">{title}</p>
      {children && <p className="lg-empty__b">{children}</p>}
      {action && <div className="lg-empty__a">{action}</div>}
    </div>
  );
}

/** A tile whose source couldn't be read: says so, and nothing else in the tile is guessed. */
export const Unread = ({ what }: { what: string }) => <p className="pk-note lf-err" role="status">{what} couldn&apos;t be read just now. Nothing here is guessed; it fills in on the next refresh.</p>;
