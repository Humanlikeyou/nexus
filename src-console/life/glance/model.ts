/**
 * Life › Overview, "Life at a glance" (Taisun picked direction A, Dec 3 2026): the pure rules behind each tile.
 * Everything comes from `loadLife`. Nothing is invented: a missing source is null and its tile says so.
 */
import { addDays } from "../../personal/adapters";
import type { Roadmap } from "../../goals/roadmap";
import {
  daysOf, daysUntil, habitIsDue, isHabit, mondayOf, personalTasks, statusOf, weekCounts, weeklyTarget,
  type DayState, type Goal, type LifeData, type MoneySummary, type WeekCount, HISTORY_DAYS,
} from "../lifeApi";

/** The briefing's trajectory states, folded into the four the tile shows. */
export type Pace = "ahead" | "on_pace" | "behind" | "none";
export const PACE_LABEL: Record<Pace, string> = { ahead: "Ahead", on_pace: "On pace", behind: "Behind", none: "No pace yet" };
const toPace = (s: string | undefined): Pace => (s === "ahead" || s === "on_pace" || s === "behind" ? s : "none");

export type NextMilestone = { title: string; dueAt: string | null; from: "roadmap" | "project" };
export type GoalRow = {
  goal: Goal; pct: number | null; expected: number | null; pace: Pace; daysLeft: number | null; areaName: string | null;
  current: number | null; target: number | null; unit: string; next: NextMilestone | null;
};

const OPEN_MS = (s: string) => s !== "done" && s !== "completed" && s !== "cancelled";

/** A goal's next milestone: the first open step of Amara's roadmap; when there is none, the soonest open milestone with a due date
 *  in a project linked to the goal (a roadmap that is empty must not hide dated project milestones). */
export function nextMilestone(d: LifeData, goal: Goal, roadmap: Roadmap | null): NextMilestone | null {
  const step = roadmap?.steps.find((s) => !s.done);
  if (step) return { title: step.title, dueAt: null, from: "roadmap" };
  const ids = new Set((d.links[goal.id] ?? []).filter((l) => l.kind === "goal_project").map((l) => l.otherRef.replace(/^project:/, "")));
  const ms = d.projects.filter((p) => ids.has(p.id)).flatMap((p) => p.milestones ?? [])
    .filter((m) => m.dueAt && OPEN_MS(m.status))
    .sort((a, b) => (a.dueAt ?? "").localeCompare(b.dueAt ?? ""))[0];
  return ms ? { title: ms.title, dueAt: ms.dueAt!.slice(0, 10), from: "project" } : null;
}

/** Active goals, each with its bar, pace tick (from the daily briefing's trajectory) and countdown. */
export function goalRows(d: LifeData, roadmapOf: (goalId: string) => Roadmap | null = () => null): GoalRow[] {
  const traj = new Map((d.brief?.trajectories ?? []).map((t) => [t.goalId, t]));
  const areaName = (id: string | null | undefined) => (id ? d.areas.find((a) => a.id === id && a.status === "active")?.name ?? null : null);
  return d.goals.filter((g) => !isHabit(g) && statusOf(g) === "active").map((goal) => {
    const p = d.progress[goal.id];
    const t = traj.get(goal.id);
    const raw = p?.fraction != null ? p.fraction * 100 : t?.progressPct ?? null;
    return {
      goal,
      pct: raw == null ? null : Math.max(0, Math.min(100, Math.round(raw))),
      expected: t?.expectedPct != null ? Math.max(0, Math.min(100, Math.round(t.expectedPct))) : null,
      pace: toPace(t?.state),
      daysLeft: daysUntil(goal.deadline, d.today),
      areaName: areaName(goal.life?.areaId),
      current: p ? p.current : goal.current, target: p ? p.target : goal.target, unit: p?.unit ?? goal.unit,
      next: nextMilestone(d, goal, roadmapOf(goal.id)),
    };
  });
}

export type Cell = DayState | "future";
export type HabitRow = {
  habit: Goal; target: number | null; thisWeek: WeekCount; weeks: WeekCount[]; last28: Cell[]; streak: number; streakCapped: boolean;
  today: DayState; due: boolean; paused: boolean;
};

/**
 * Days in a row marked done, from the 84-day history `loadLife` reads. Today counts once it is marked done; while today is still
 * unmarked the count runs to yesterday. A day with no record is treated as not done and ends the streak (open question for Taisun:
 * whether an unrecorded day should break a streak; no rule beyond this was invented). Capped at the history window.
 */
export function streakOf(byDay: Map<string, DayState>, today: string): { n: number; capped: boolean } {
  let n = 0;
  const start = byDay.get(today) === "done" ? 0 : 1;
  for (let i = start; i < HISTORY_DAYS; i++) {
    if (byDay.get(addDays(today, -i)) === "done") n++; else return { n, capped: false };
  }
  return { n, capped: true };
}

/** Habits that aren't archived or completed, with this week's count, a 28-day strip, the 12-week trend and the streak. */
export function habitRows(d: LifeData): HabitRow[] {
  return d.goals.filter((h) => isHabit(h) && !["archived", "completed"].includes(statusOf(h))).map((habit) => {
    const days = d.history[habit.id] ?? [];
    const byDay = new Map(days.map((x) => [x.day, x.state as DayState]));
    const at = (iso: string): Cell => (iso > d.today ? "future" : byDay.get(iso) ?? "no_record");
    const target = weeklyTarget(habit);
    const weeks = weekCounts(days, target, d.today, 12);
    const s = streakOf(byDay, d.today);
    return {
      habit, target, weeks, thisWeek: weeks[weeks.length - 1], last28: daysOf(addDays(d.today, -27), 28).map(at),
      streak: s.n, streakCapped: s.capped, today: byDay.get(d.today) ?? "no_record", due: habitIsDue(habit),
      paused: habit.paused || statusOf(habit) === "paused",
    };
  });
}

/** Share of the weekly target met, per week (null for a week with no record, or a habit without a target). */
export const weekRatios = (weeks: WeekCount[]) => weeks.map((w) => (w.done + w.notDone === 0 || !w.target ? null : Math.min(1, w.done / w.target) * 100));

/** `goalId`: the goal a row moves (a plan action's own goal, or the goal whose next action it is). */
export type Todo = { key: string; text: string; from: string; done: boolean; planIndex: number | null; goalId?: string | null };
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Today's to-do: this week's plan actions (tickable, `life_week_plan_set`), each active goal's next action and active personal
 * tasks. The same action from two sources shows once: a plan action wins over a goal's next action or a task with the same words.
 */
export function todoItems(d: LifeData): Todo[] {
  const seen = new Set<string>();
  const out: Todo[] = [];
  const push = (t: Todo) => { const k = norm(t.text); if (!k || seen.has(k)) return; seen.add(k); out.push(t); };
  (d.plan?.actions ?? []).forEach((a, i) => push({ key: `p-${i}`, text: a.text, from: "This week's plan", done: a.done, planIndex: i, goalId: a.goalId }));
  d.goals.filter((g) => !isHabit(g) && statusOf(g) === "active" && g.life?.nextAction)
    .forEach((g) => push({ key: `n-${g.id}`, text: g.life!.nextAction!, from: g.title, done: false, planIndex: null, goalId: g.id }));
  personalTasks(d.tasks).filter((t) => t.status === "active").forEach((t, i) => push({ key: `t-${i}`, text: t.title, from: "Tasks", done: false, planIndex: null }));
  return out;
}

export type ComingUp = { id: string; title: string; iso: string; inDays: number; lane: string; sub: string | null };
/** Life dates still open, today or later, soonest first. A goal's deadline shows once, as the countdown on its goal. */
export function comingUp(d: LifeData, n = 7): ComingUp[] {
  return d.dates.filter((x) => !x.done && x.inDays >= 0)
    .map((x) => ({ id: x.id, title: x.title, iso: x.date.slice(0, 10), inDays: x.inDays, lane: x.lane, sub: x.sub || null }))
    .sort((a, b) => a.inDays - b.inDays || a.iso.localeCompare(b.iso)).slice(0, n);
}

export type MoneyGlance = {
  currency: string; spent: number; usual: number | null; usedPct: number | null; elapsedPct: number; underPace: boolean | null;
  monthName: string; series: Array<number | null>; buffer: number | null; saved: { pct: number; prev: number | null } | null;
  recurring: { total: number; count: number } | null;
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const daysInMonth = (iso: string) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();

/** This month's spend against a usual month (the backend's median of the last 3 full months), only from fields that have a source.
 *  Null when no spend is known this month. Bills, left-after-bills and categories have no source, so they never appear here. */
export function moneyGlance(m: MoneySummary | null, today: string): MoneyGlance | null {
  if (!m || m.current_spend == null) return null;
  const usual = m.usual_monthly_spend ?? null;
  const usedPct = usual ? (m.current_spend / usual) * 100 : null;
  const sameMonth = m.current_month === today.slice(0, 7);
  const elapsedPct = sameMonth ? (Number(today.slice(8, 10)) / daysInMonth(today)) * 100 : 100;
  const rec = m.recurring ?? [];
  return {
    currency: m.currency, spent: m.current_spend, usual, usedPct, elapsedPct,
    underPace: usedPct == null ? null : usedPct <= elapsedPct,
    monthName: MONTHS[Number(m.current_month.slice(5, 7)) - 1] ?? m.current_month,
    series: [...(m.months ?? []).map((x) => x.spend), m.current_spend],
    buffer: m.buffer_months ?? null,
    saved: m.savings_rate?.pct != null ? { pct: m.savings_rate.pct, prev: m.savings_rate.prev_pct ?? null } : null,
    recurring: rec.length ? { total: rec.reduce((s, r) => s + (r.amount ?? 0), 0), count: rec.length } : null,
  };
}

/** "187k", "1.2M": short money for a glance (the unit is always written beside it). */
export const shortNum = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (a >= 10_000) return `${Math.round(n / 1000)}k`;
  return Math.round(n).toLocaleString("en-US");
};
export const numText = (v: number | null | undefined) => (v == null ? "–" : shortNum(v));

export { mondayOf };
