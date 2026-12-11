import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { goalRoute, type Route } from "../app/routes";
import { PageTake } from "../design1118/PageTake";
import { useStoresTick, type Invoke } from "../lib/localStores";
import { valueOf } from "../lib/sampleAdapters";
import { roadmapAdapter, type Roadmap } from "../goals/roadmap";
import { Badge, Button, Card, Meter, StatusText, TextField, Toggle, InsetGroup, ListRow, type MeterSegment } from "../ui";
import { LinkButton } from "../adds/Composer";
import { RecommendationCard } from "./RecommendationCard";
import { WeekPlanForm } from "./WeekPlan";
import { AmaraChanges } from "./AmaraChanges";
import { dayLabel, daysUntil, isHabit, mondayOf, statusOf, weekdayLabel, type Goal, type LifeData, type LifeInsight, type LifeWrites, type WeekPlan } from "./lifeApi";
import { comingUp, goalRows, habitRows, moneyGlance, numText, shortNum, todoItems, type ComingUp, type HabitRow, type MoneyGlance } from "./glance/model";
import { AreaChip, Big, Countdown, Empty, HabitMark, HabitStrip, PaceBadge, PaceBar, Streak, Unread } from "./glance/parts";

export type RoadmapOf = (goalId: string) => Roadmap | null;
const defaultRoadmap: RoadmapOf = (id) => valueOf(roadmapAdapter().roadmap(id)) ?? null;

/** The goal Overview calls "current focus": the week's priority goal if set, else the active goal with the nearest deadline. */
export function currentFocus(d: LifeData): { goal: Goal | null; why: string } {
  const open = d.goals.filter((g) => !isHabit(g) && statusOf(g) === "active");
  const pick = d.plan?.priorityGoalId ? d.goals.find((g) => g.id === d.plan?.priorityGoalId) : undefined;
  if (pick) return { goal: pick, why: "This week's priority" };
  const dated = open.filter((g) => g.deadline).sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""));
  if (dated[0]) return { goal: dated[0], why: `Nearest deadline · ${dayLabel(dated[0].deadline!.slice(0, 10))}` };
  return { goal: null, why: "" };
}

/** Upcoming deadlines: Life dates not done (today or later) plus goal deadlines, soonest first. */
export function upcoming(d: LifeData, n = 6) {
  const rows = [
    ...d.dates.filter((x) => !x.done && x.inDays >= 0).map((x) => ({ id: `d-${x.id}`, title: x.title, iso: x.date, inDays: x.inDays, kind: "Date" as const, goalId: null as string | null })),
    ...d.goals.filter((g) => !isHabit(g) && g.deadline && !["completed", "archived"].includes(statusOf(g))).map((g) => ({ id: `g-${g.id}`, title: g.title, iso: g.deadline!.slice(0, 10), inDays: daysUntil(g.deadline, d.today) ?? 0, kind: "Goal" as const, goalId: g.id }))
      .filter((x) => x.inDays >= 0),
  ];
  return rows.sort((a, b) => a.inDays - b.inDays).slice(0, n);
}

/** Today's planned actions: plan actions not yet ticked, each active goal's next action, and active personal tasks (TASKS.md).
 *  The same action in two sources shows once (a plan action wins over a goal's next action or a task with the same words). */
export function todaysActions(d: LifeData) {
  return todoItems(d).filter((t) => !t.done).map((t) => ({ id: t.key, text: t.text, from: t.from }));
}

const HELD: Record<string, string> = {
  quiet_hours: "Quiet hours are on, so Amara is holding new suggestions until they end.",
  daily_limit: "You've had today's suggestions. More come tomorrow if the evidence holds.",
  off: "Suggestions are off.",
  none: "Nothing well-supported to suggest right now. Amara only suggests from measured or self-recorded evidence.",
};

type Msg = { text: string; error?: boolean } | null;
/** Mock-up 11 card lengths: five plan rows, four dates, three goal tiles; the rest is one click away. */
const TODO_LIMIT = 5;
const DATES_SHOWN = 4;
const GOALS_SHOWN = 3;

/**
 * Life › Overview, "Life at a glance" (direction A, Taisun's pick on Dec 3 2026), laid out to the Round 3 mock-up 11 (decision 0078):
 * This week's plan beside Coming up, Goals beside Habits, then Money, Last week and Training as three tiles, and Amara's insight.
 * One screen of tiles. A one-line summary, then
 * Today (priority and to-do), Goals (bars with a pace tick), Habits (28-day strips and streaks), Coming up, Money this month,
 * Last week, Training and neuro, and Amara's insight. Every tile reads its own source from `loadLife`; one failing source
 * only blanks its own tile. Every feature appears once; the drill-downs are the other Life tabs.
 */
export function OverviewView({ data, writes, call, onOpen, roadmapOf = defaultRoadmap }: {
  data: LifeData; writes: LifeWrites | null; call: Invoke | null; onOpen?: (route: Route) => void; roadmapOf?: RoadmapOf;
}) {
  useStoresTick();
  const [insight, setInsight] = useState<LifeInsight | "failed" | null>(null);
  useEffect(() => {
    if (!writes) return;
    let live = true;
    writes.insight().then((r) => { if (live) setInsight(r); }, () => { if (live) setInsight("failed"); });
    return () => { live = false; };
    // One read when Overview opens: reading may bring a suggestion up (and records it as shown), so it is not part of
    // `loadLife`, which re-reads after every Life write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const failed = (cmd: string) => data.failed.includes(cmd);
  const goals = goalRows(data, roadmapOf);
  const focusId = currentFocus(data).goal?.id;
  const shownGoals = [...goals].sort((a, b) => Number(b.goal.id === focusId) - Number(a.goal.id === focusId) || Number(b.pace === "behind") - Number(a.pace === "behind") || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9)).slice(0, GOALS_SHOWN);
  const habits = habitRows(data);
  const due = habits.filter((h) => h.due && !h.paused);
  const doneToday = due.filter((h) => h.today === "done").length;
  const allDates = comingUp(data, 99);
  const dates = allDates.slice(0, DATES_SHOWN);
  const focus = currentFocus(data).goal;
  const paceKnown = data.brief != null;
  const onPace = goals.filter((g) => g.pace === "ahead" || g.pace === "on_pace").length;
  const open = (r: Route) => onOpen?.(r);
  const go = onOpen ? (view: string) => () => open({ id: "life", view }) : () => undefined;

  const goalPart = goals.length === 0 ? null : paceKnown ? `${onPace} of ${goals.length} goal${goals.length === 1 ? "" : "s"} on pace` : `${goals.length} active goal${goals.length === 1 ? "" : "s"}`;
  const habitPart = due.length === 0 ? null : `${doneToday} of ${due.length} habit${due.length === 1 ? "" : "s"} done today`;
  const statement = [goalPart, habitPart].filter(Boolean).join(" · ") || "Your life, at a glance";
  const next = dates[0];
  const detail = next ? `Next up: ${next.title}, ${next.inDays === 0 ? "today" : next.inDays === 1 ? "tomorrow" : `in ${next.inDays} days`}` : failed("life_date_list") ? undefined : "No dates coming up";

  return (
    <div className="v-page lf-page lg-page" id="overview" data-modern="">
      <header className="lg-hero">
        <div className="lg-hero__text">
          <span className="lg-hero__eyebrow">Life · Overview</span>
          <h1 className="lg-hero__title">Life</h1>
          <p className="lg-hero__line"><span>{statement}</span>{detail && <> · <span>{detail}</span></>}</p>
        </div>
      </header>
      <PageTake surface="goals" />
      <div className="lg-grid">
        <PlanTile data={data} writes={writes} focusTitle={focus && data.plan?.priorityGoalId === focus.id ? focus.title : null} />
        <Card className="lg-dates" title="Coming up" accessory={onOpen && dates.length > 0 && <LinkButton small onClick={go("dates")} label="Add a date in Dates & deadlines">+ Add a date</LinkButton>}>
          {failed("life_date_list") ? <Unread what="Your dates" /> : dates.length === 0 ? (
            <Empty title="Nothing dated coming up" action={onOpen && <LinkButton small onClick={go("dates")}>Add a date ›</LinkButton>}>
              Add rent, renewals, filings or anything with a hard date, and Amara reminds you ahead of time.
            </Empty>
          ) : <>
            <DatesLine items={dates} />
            {onOpen && allDates.length > dates.length && <div className="lg-foot"><LinkButton small onClick={go("dates")}>{allDates.length - dates.length} more in Dates &amp; deadlines ›</LinkButton></div>}
          </>}
        </Card>
        <Card className="lg-goalsT" title="Goals" accessory={onOpen && goals.length > 0 && <LinkButton small onClick={go("goals")}>All goals ›</LinkButton>}>
          {failed("read_goals") ? <Unread what="Your goals" /> : goals.length === 0 ? (
            <Empty title="No active goals yet" action={onOpen && <LinkButton small onClick={go("goals")}>Add a goal in Goals &amp; projects ›</LinkButton>}>
              A goal with a target and a deadline shows its progress, where you should be by now, and the days left.
            </Empty>
          ) : (
            <>
              <ul className="lg-goals" aria-label="Goal progress">
                {shownGoals.map((g) => (
                  <li key={g.goal.id} data-focus={focus?.id === g.goal.id || undefined}>
                    <span className="lg-goal__area">{g.areaName ?? "Goal"}</span>
                    <span className="lg-goal__name">
                      {onOpen ? <button type="button" className="v-link" onClick={() => open(goalRoute(g.goal.id))} aria-label={`Open goal: ${g.goal.title}`}>{g.goal.title}</button> : g.goal.title}
                    </span>
                    <Big value={g.pct == null ? "–" : g.pct} unit={g.pct == null ? undefined : "%"} />
                    <PaceBar pct={g.pct} expected={g.expected} pace={g.pace} label={`${g.goal.title} progress`} />
                    <div className="lg-goal__meta">
                      <PaceBadge pace={g.pace} />
                      <Countdown days={g.daysLeft} />
                    </div>
                    <span className="lg-goal__sub">{g.current == null && g.target == null ? "No progress recorded" : `${numText(g.current)} / ${numText(g.target)} ${g.unit}`.trim()}</span>
                    {g.next && <span className="lg-goal__sub lg-goal__ms">Next: {g.next.title}{g.next.dueAt ? ` · ${dayLabel(g.next.dueAt)}` : ""}</span>}
                  </li>
                ))}
              </ul>
              {goals.length > shownGoals.length && onOpen && <div className="lg-foot lg-foot--start"><LinkButton small onClick={go("goals")}>{goals.length - shownGoals.length} more in Goals &amp; projects ›</LinkButton></div>}
              {failed("life_progress") && <p className="lg-sub">Some progress numbers couldn&apos;t be read just now, so those bars are empty.</p>}
              {failed("briefing_daily_read") ? <p className="lg-sub">Pace couldn&apos;t be read just now (it comes from today&apos;s briefing).</p>
                : !paceKnown ? <p className="lg-sub">Pace shows once today&apos;s briefing is built.</p>
                : <p className="lg-sub">The tick on each bar is where the plan says you&apos;d be today.</p>}
            </>
          )}
        </Card>
        <HabitsTile data={data} habits={habits} writes={writes} onAdd={onOpen ? go("habits") : undefined} />
        <Card className="lg-moneyT lg-tile" title="Money, this month" accessory={<Badge tone="neutral">Read-only</Badge>}>
          {failed("money_summary_read") ? <Unread what="Your money summary" /> : <MoneyBlock m={moneyGlance(data.money, data.today)} imported={data.money != null} />}
          {onOpen && <div className="lg-foot"><LinkButton small onClick={go("money")}>Personal money ›</LinkButton></div>}
        </Card>
        <Card className="lg-week" title="Last week" accessory={onOpen && <LinkButton small onClick={go("weekly-review")}>Review ›</LinkButton>}>
          <LastWeek data={data} />
        </Card>
        <Card className="lg-trainT" title="Training and neuro" accessory={onOpen && <LinkButton small onClick={go("briefings")}>Briefing ›</LinkButton>}>
          {failed("briefing_daily_read") ? <Unread what="Today's briefing" /> : <TrainingBlock data={data} />}
        </Card>
        <InsightTile insight={insight} writes={writes} call={call} />
        <AmaraChanges />
      </div>
    </div>
  );
}

const EMPTY_PLAN = (monday: string): WeekPlan => ({ weekStart: monday, priority: null, priorityGoalId: null, actions: [], note: null, updatedAt: null });
const MAX_PLAN_ACTIONS = 5;

/** This week's plan (mock-up 11): the priority, a done bar for the plan's actions, the to-do rows, and an add bar that appends a
 *  plan action (`life_week_plan_set`, the plan holds five). Goal next actions and tasks show under the plan's own actions. */
function PlanTile({ data, writes, focusTitle }: { data: LifeData; writes: LifeWrites | null; focusTitle: string | null }) {
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const monday = mondayOf(data.today);
  const items = todoItems(data);
  const open = items.filter((t) => !t.done);
  const shown = all ? open : open.slice(0, TODO_LIMIT);
  const done = items.filter((t) => t.done).slice(0, all ? 2 : Math.max(0, TODO_LIMIT - shown.length));
  const planFailed = data.failed.includes("life_week_plan_get");
  const acts = data.plan?.actions ?? [];
  const actsDone = acts.filter((a) => a.done).length;
  const full = acts.length >= MAX_PLAN_ACTIONS;
  const tick = async (i: number) => {
    const plan = data.plan;
    if (!writes || !plan) return;
    const actions = plan.actions.map((a, k) => (k === i ? { ...a, done: !a.done } : a));
    setMsg(null);
    try { await writes.savePlan({ ...plan, actions }); setMsg({ text: actions[i].done ? `Ticked “${actions[i].text}”.` : `Unticked “${actions[i].text}”.` }); }
    catch { setMsg({ text: "That tick didn't save. Nothing was changed.", error: true }); }
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!writes || !text || full || busy) return;
    const base = data.plan ?? EMPTY_PLAN(monday);
    setBusy(true);
    setMsg(null);
    try { await writes.savePlan({ ...base, weekStart: monday, actions: [...base.actions, { text, goalId: null, done: false }] }); setDraft(""); setMsg({ text: `Added “${text}” to this week's plan.` }); }
    catch { setMsg({ text: "That didn't save. Nothing was changed.", error: true }); }
    finally { setBusy(false); }
  };
  // Taisun 2026-12-10: a goal's next action or a task showed a dim, untickable circle. It's a suggestion, not yet part of
  // the week, so it gets a + that adds it to the plan (with its goal); from then on it ticks like any plan action.
  const pull = async (t: { text: string; goalId?: string | null }) => {
    if (!writes || full || busy) return;
    const base = data.plan ?? EMPTY_PLAN(monday);
    setBusy(true);
    setMsg(null);
    try { await writes.savePlan({ ...base, weekStart: monday, actions: [...base.actions, { text: t.text, goalId: t.goalId ?? null, done: false }] }); setMsg({ text: `Added “${t.text}” to this week's plan.` }); }
    catch { setMsg({ text: "That didn't save. Nothing was changed.", error: true }); }
    finally { setBusy(false); }
  };
  const planLabel = data.plan?.updatedAt ? "Edit plan" : "Plan this week";
  return (
    <Card className="lg-today" title="This week's plan"
      accessory={!editing && !planFailed && <span className="lg-acc">{acts.length > 0 && <span className="lg-count">{actsDone} of {acts.length} done</span>}<Button size="small" variant="plain" disabled={!writes} onClick={() => { setEditing(true); setMsg(null); }}>{planLabel}</Button></span>}>
      {planFailed && <Unread what="This week's plan" />}
      {editing ? (
        <WeekPlanForm plan={data.plan} monday={monday} goals={data.goals} writes={writes} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); setMsg({ text: "Plan saved." }); }} />
      ) : <>
        {data.plan?.priority && (
          <p className="lg-priority"><small>Priority</small><span>{data.plan.priority}</span><AreaChip name={focusTitle} /></p>
        )}
        {acts.length > 0 && <div className="lg-planbar"><Meter label="This week's plan done" value={Math.round((actsDone / acts.length) * 100)} valueText={`${actsDone} of ${acts.length} planned actions done`} /></div>}
        {open.length === 0 && done.length === 0 && data.plan?.priority ? <p className="lg-sub">No actions yet. Add one below, up to five.</p>
        : open.length === 0 && done.length === 0 ? (
          <Empty title="Nothing planned yet">
            Add up to five actions for this week below, or set a priority with Plan this week. Goal next actions show here too.
          </Empty>
        ) : (
          <ul className="lg-todo" aria-label="To do">
            {shown.map((t) => <TodoRow key={t.key} t={t} writes={writes} onTick={tick} onPull={pull} full={full} />)}
            {done.map((t) => <TodoRow key={t.key} t={t} writes={writes} onTick={tick} onPull={pull} full={full} />)}
            {open.length > TODO_LIMIT && (
              <li className="lg-more"><Button size="small" variant="plain" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${open.length - TODO_LIMIT} more`}</Button></li>
            )}
          </ul>
        )}
        {!planFailed && (
          <form className="lg-add" onSubmit={(e) => { void add(e); }}>
            <TextField label="Add to this week" hideLabel value={draft} maxLength={200} disabled={!writes || full}
              placeholder={full ? "The plan holds five actions. Edit the plan to swap one." : "Add to this week…"} onChange={(e) => setDraft(e.target.value)} />
            <Button size="small" variant="primary" type="submit" disabled={!writes || full || busy || !draft.trim()}>Add</Button>
          </form>
        )}
      </>}
      {msg && <p className={msg.error ? "pk-note lf-err" : "pk-note"} role="status">{msg.text}</p>}
    </Card>
  );
}

/** A plan action ticks for real (`life_week_plan_set`). A goal's next action or a task is a suggestion: its + adds it to
 *  this week's plan (Taisun 2026-12-10), where it then ticks. With five actions planned the + says the plan is full. */
function TodoRow({ t, writes, onTick, onPull, full }: { t: ReturnType<typeof todoItems>[number]; writes: LifeWrites | null; onTick: (i: number) => void; onPull: (t: ReturnType<typeof todoItems>[number]) => void; full: boolean }) {
  const text = <span className="lg-todo__t">{t.text}<small>{t.done ? "Done" : t.from}</small></span>;
  if (t.planIndex != null) {
    const i = t.planIndex;
    return (
      <li data-done={t.done || undefined}>
        <label><input type="checkbox" className="lg-check" checked={t.done} disabled={!writes} aria-label={`${t.done ? "Untick" : "Tick"}: ${t.text}`} onChange={() => onTick(i)} />{text}</label>
      </li>
    );
  }
  const label = full ? `The plan holds five actions. Edit the plan to make room for “${t.text}”.` : `Add to this week's plan: ${t.text}`;
  return (
    <li data-done={t.done || undefined} data-suggested="">
      <button type="button" className="lg-todo__add" disabled={!writes || full} aria-label={label} title={label} onClick={() => onPull(t)}><Plus size={13} strokeWidth={2.4} aria-hidden="true" /></button>
      {text}
    </li>
  );
}

const WEEKDAY_INITIAL = ["S", "M", "T", "W", "T", "F", "S"];

function HabitsTile({ data, habits, writes, onAdd }: { data: LifeData; habits: HabitRow[]; writes: LifeWrites | null; onAdd?: () => void }) {
  const [msg, setMsg] = useState<Msg>(null);
  const histFailed = data.failed.includes("life_habit_history");
  const mark = async (h: Goal, done: boolean) => {
    if (!writes) return;
    setMsg(null);
    try { await writes.markHabit(h.id, data.today, done); setMsg({ text: done ? `Marked “${h.title}” done today.` : `Marked “${h.title}” not done today.` }); }
    catch { setMsg({ text: "That mark didn't save. Nothing was changed.", error: true }); }
  };
  const t0 = new Date(`${data.today}T00:00:00Z`).getUTCDay();
  const initials = Array.from({ length: 7 }, (_, i) => WEEKDAY_INITIAL[(t0 - 6 + i + 7) % 7]);
  return (
    <Card className="lg-habitsT" title="Habits" accessory={onAdd && habits.length > 0 && <LinkButton small onClick={onAdd} label="New habit, in Habits & routines">+ New habit</LinkButton>}>
      {data.failed.includes("read_goals") ? <Unread what="Your habits" /> : habits.length === 0 ? (
        <Empty title="No habits yet" action={onAdd && <LinkButton small onClick={onAdd}>Add your first habit ›</LinkButton>}>
          Start with one small thing you can do most days. Each habit shows the last week, a streak and a Done button here.
        </Empty>
      ) : <>
        {histFailed && <Unread what="Habit history" />}
        {!histFailed && <div className="lg-habit lg-habit--head" aria-hidden="true"><span /><span className="lg-days">{initials.map((d, i) => <i key={i}>{d}</i>)}</span><span>Run</span><span /></div>}
        <ul className="lg-habits" aria-label="Habits">
          {habits.map((r) => (
            <li key={r.habit.id} className="lg-habit">
              <span className="lg-habit__name">{r.habit.title}<small>{r.target != null ? `${r.thisWeek.done} of ${r.target} this week` : `${r.thisWeek.done} done this week`}</small></span>
              {histFailed ? <span /> : <HabitStrip days={r.last28.slice(-7)} label={`${r.habit.title}, last 7 days`} />}
              {histFailed ? <span /> : <Streak n={r.streak} capped={r.streakCapped} short />}
              <HabitMark row={r} disabled={!writes} onMark={(d) => { void mark(r.habit, d); }} />
            </li>
          ))}
        </ul>
        {!histFailed && <p className="lg-legend"><span><i data-s="done" /> done</span><span><i data-s="not_done" /> not done</span><span><i data-s="no_record" /> no record</span><span>A day with no record ends a streak.</span></p>}
      </>}
      {msg && <p className={msg.error ? "pk-note lf-err" : "pk-note"} role="status">{msg.text}</p>}
    </Card>
  );
}

const inWords = (n: number) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 14 ? `In ${n} days` : n < 90 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30)} months`);

/** Coming up as one timeline, closest first; three days or less is amber. */
function DatesLine({ items }: { items: ComingUp[] }) {
  return (
    <ol className="lg-line" aria-label="Coming up">
      {items.map((it) => (
        <li key={it.id} data-lane={it.lane} data-soon={it.inDays <= 3 || undefined}>
          <i className="lg-line__dot" aria-hidden="true" />
          <span className="lg-line__when">{inWords(it.inDays)} · {weekdayLabel(it.iso)} {dayLabel(it.iso)}</span>
          <span className="lg-line__t">{it.title}</span>
          {it.sub && <small>{it.sub}</small>}
        </li>
      ))}
    </ol>
  );
}

/** Spend so far against a usual month. Only fields with a source appear: bills, left-after-bills and categories have none yet. */
function MoneyBlock({ m, imported }: { m: MoneyGlance | null; imported: boolean }) {
  if (!m) {
    return imported
      ? <Empty title="No spending to show this month">Spending shows when this month&apos;s statement rows come from one personal account.</Empty>
      : <Empty title="No statement imported yet">Import a bank statement for one personal account in Personal money, and this month&apos;s spending shows here against a usual month.</Empty>;
  }
  const pace = m.usual != null && m.usedPct != null;
  return (
    <div className="lg-money">
      <div className="lg-money__top">
        {pace ? <Big value={Math.round(m.usedPct!)} unit="% of a usual month spent" /> : <Big value={shortNum(m.spent)} unit={`${m.currency} spent`} />}
      </div>
      {pace ? <>
        <div className="lg-pace lg-pace--lg">
          <Meter label="Spent vs a usual month" value={Math.min(100, m.usedPct!)} color={m.underPace ? "var(--accent)" : "var(--tone-warning)"} valueText={`${Math.round(m.usedPct!)}% of a usual month, ${Math.round(m.elapsedPct)}% of the month gone`} />
          <span className="lg-pace__tick" style={{ left: `${Math.min(100, m.elapsedPct)}%` }} title={`${Math.round(m.elapsedPct)}% of the month has passed`} aria-hidden="true" />
        </div>
        <p className="lg-sub">{shortNum(m.spent)} {m.currency} spent vs a usual month ({shortNum(m.usual!)} {m.currency}) · {Math.round(m.elapsedPct)}% of {m.monthName} gone. The line is where a usual month would be today.{m.underPace != null && <b className="lg-money__state" data-under={m.underPace || undefined}> {m.underPace ? "Under a usual month." : "Above a usual month."}</b>}</p>
      </> : <p className="lg-sub">No usual month yet: it needs three full months of statements.</p>}
      {(m.buffer != null || m.saved || m.recurring) && (
        <dl className="lg-kv">
          {m.buffer != null && <><dt>Buffer</dt><dd>{m.buffer.toFixed(1)} months</dd></>}
          {m.saved && <><dt>Saved</dt><dd>{Math.round(m.saved.pct)}%{m.saved.prev != null && <small> vs {Math.round(m.saved.prev)}%</small>}</dd></>}
          {m.recurring && <><dt>Recurring</dt><dd>{shortNum(m.recurring.total)}<small> {m.currency}/mo · {m.recurring.count}</small></dd></>}
        </dl>
      )}
    </div>
  );
}

const hm = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`; };

function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "up" | "down" }) {
  return <div className="lg-stat"><span className="lg-stat__k">{label}</span><b className="lg-stat__v">{value}</b>{sub && <small data-tone={tone}>{sub}</small>}</div>;
}

function LastWeek({ data }: { data: LifeData }) {
  const rFail = data.failed.includes("weekly_review_read"), wFail = data.failed.includes("workout_week_summary");
  if (rFail && wFail) return <Unread what="Last week's review" />;
  const h = data.review?.health.state === "data" ? data.review.health : null;
  const w = data.workouts;
  const stats = h && (h.avgSleepH != null || h.avgRecovery != null || h.avgHrv != null);
  if (!stats && !w) {
    return <>
      {(rFail || wFail) && <Unread what={rFail ? "The weekly review" : "Last week's workouts"} />}
      <Empty title="Last week's review isn't ready yet">It&apos;s built every Sunday at 19:00 from your sleep, recovery and workouts.</Empty>
    </>;
  }
  const d = h?.sleepDeltaH;
  const dir = d == null ? null : d > 0.05 ? "up" : d < -0.05 ? "down" : "flat";
  const sleepSub = d == null || dir == null ? "average a night" : dir === "flat" ? "same as the week before" : `${d > 0 ? "+" : "−"}${hm(Math.abs(d)).replace(/^0h /, "")} vs the week before`;
  return (
    <>
      <div className="lg-stats">
        {h?.avgSleepH != null && <Stat label="Sleep" value={hm(h.avgSleepH)} sub={sleepSub} tone={dir === "up" ? "up" : dir === "down" ? "down" : undefined} />}
        {h?.avgRecovery != null && <Stat label="Recovery" value={`${Math.round(h.avgRecovery)}%`} sub="average" />}
        {h?.avgHrv != null && <Stat label="HRV" value={`${Math.round(h.avgHrv)} ms`} sub="average" />}
        {w && <Stat label="Workouts" value={w.sessions} sub={w.sessions ? `${w.completed} done` : undefined} />}
      </div>
      {(rFail || wFail) && <Unread what={rFail ? "The weekly review" : "Last week's workouts"} />}
    </>
  );
}

const MUSCLE_COLORS = ["var(--accent)", "var(--tone-info)", "var(--tone-warning)", "var(--tone-success)", "var(--label-tertiary)"];
function TrainingBlock({ data }: { data: LifeData }) {
  const b = data.brief;
  if (!b) return <Empty title="Today's briefing isn't built yet">It&apos;s built each morning. Training sets and neuro time in target show here once it is.</Empty>;
  const t = b.training.sessions > 0 ? b.training : null;
  const n = b.neuro.sessions > 0 ? b.neuro : null;
  if (!t && !n) return <Empty title="No workouts or neuro sessions in the last 7 days">Log a workout or run a Neuro session and it shows here the next morning.</Empty>;
  const segs: MeterSegment[] = t ? Object.entries(t.setsByMuscle).sort((a, c) => c[1] - a[1]).map(([k, v], i) => ({ label: k, value: v, color: MUSCLE_COLORS[i % MUSCLE_COLORS.length] })) : [];
  return (
    <div className="lg-brief">
      {t && (
        <div>
          <p className="lg-brief__k"><b>{t.doneSets}</b> sets <small>· {t.sessions} session{t.sessions === 1 ? "" : "s"}{t.activeMin != null ? ` · ${Math.round(t.activeMin)} min` : ""}</small></p>
          {segs.length > 0 && <><Meter label="Sets by muscle group" segments={segs} /><p className="lg-sub">{segs.slice(0, 3).map((x) => `${x.label} ${x.value}`).join(" · ")}</p></>}
        </div>
      )}
      {n && (
        <div>
          <p className="lg-brief__k"><b>{n.medianTimeInTargetPct != null ? `${Math.round(n.medianTimeInTargetPct)}%` : "–"}</b> time in target <small>· {n.sessions} session{n.sessions === 1 ? "" : "s"}{n.minutes != null ? ` · ${Math.round(n.minutes)} min` : ""}</small></p>
          {n.medianTimeInTargetPct != null && <Meter label="Median time in target" value={n.medianTimeInTargetPct} color="var(--copper-text)" valueText={`${Math.round(n.medianTimeInTargetPct)}% of the session in target`} />}
          {n.trends[0] && <p className="lg-sub">{n.trends[0]}</p>}
        </div>
      )}
      <p className="lg-sub">Last 7 days, from today&apos;s briefing.</p>
    </div>
  );
}

/** Amara's insight: the one evidence-based suggestion, with its real controls, and how often Amara may bring one up. */
function InsightTile({ insight, writes, call }: { insight: LifeInsight | "failed" | null; writes: LifeWrites | null; call: Invoke | null }) {
  const settings = call && <details className="lg-settings"><summary>Suggestion settings</summary><NudgeSettings call={call} /></details>;
  if (insight && insight !== "failed" && insight.recommendation && writes) {
    return <RecommendationCard rec={insight.recommendation} writes={writes} title="Amara's insight" className="lg-insight">{settings}</RecommendationCard>;
  }
  return (
    <Card className="lg-insight" title="Amara's insight">
      {insight === "failed" ? <Unread what="Amara's suggestion" /> : <p className="pk-note">{insight ? HELD[insight.held ?? "none"] ?? HELD.none : writes ? "Reading…" : HELD.none}</p>}
      {settings}
    </Card>
  );
}

type Nudges = { enabled: boolean; telegram: boolean; maxPerDay: number; quietFrom: string; quietTo: string };
type Settings = { nudges: Nudges } & Record<string, unknown>;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** How often Amara may bring a suggestion up (ProactiveSettings.nudges). Saves the whole settings object back, so check-in settings are kept. */
export function NudgeSettings({ call }: { call: Invoke }) {
  const [s, setS] = useState<Settings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [times, setTimes] = useState<{ quietFrom: string; quietTo: string; max: string } | null>(null);
  useEffect(() => {
    let live = true;
    call<Settings>("proactive_settings_get").then((v) => { if (live && v?.nudges) { setS(v); setTimes({ quietFrom: v.nudges.quietFrom, quietTo: v.nudges.quietTo, max: String(v.nudges.maxPerDay) }); } }, () => { if (live) setErr("Suggestion settings couldn't be read."); });
    return () => { live = false; };
  }, [call]);
  const save = async (patch: Partial<Nudges>) => {
    if (!s) return;
    setErr(null);
    try { const v = await call<Settings>("proactive_settings_set", { settings: { ...s, nudges: { ...s.nudges, ...patch } } }); setS(v); setTimes({ quietFrom: v.nudges.quietFrom, quietTo: v.nudges.quietTo, max: String(v.nudges.maxPerDay) }); }
    catch { setErr("Couldn't save that. Try again."); }
  };
  const n = s?.nudges;
  return (
    <InsetGroup title="Suggestions from Amara" footer={err ?? "Amara only suggests from measured or self-recorded evidence, never repeats one, and stays quiet for 30 days on anything like a suggestion you dismissed. Telegram messages hold while outbound sending is off."}>
      <ListRow title="Suggestions" subtitle="Bring one up in Overview when the evidence supports it"
        accessory={<Toggle aria-label="Suggestions" checked={n?.enabled ?? false} disabled={!n} disabledReason="Suggestion settings can't be read yet." onCheckedChange={(v) => { void save({ enabled: v }); }} />} />
      <ListRow title="Also on Telegram" subtitle="Sends the suggestion's title and action"
        accessory={<Toggle aria-label="Also on Telegram" checked={n?.telegram ?? false} disabled={!n} disabledReason="Suggestion settings can't be read yet." onCheckedChange={(v) => { void save({ telegram: v }); }} />} />
      <ListRow title="At most a day" subtitle="App and Telegram together"
        accessory={<TextField label="Suggestions a day" hideLabel type="number" min={0} max={10} value={times?.max ?? "2"} disabled={!n}
          onChange={(e) => { const v = e.target.value; setTimes((t) => (t ? { ...t, max: v } : t)); const k = Number(v); if (Number.isInteger(k) && k >= 0 && k <= 10 && k !== n?.maxPerDay) void save({ maxPerDay: k }); }} />} />
      <ListRow title="Quiet from" subtitle="Japan time"
        accessory={<TextField label="Quiet from" hideLabel type="time" value={times?.quietFrom ?? "22:00"} disabled={!n}
          onChange={(e) => { const v = e.target.value; setTimes((t) => (t ? { ...t, quietFrom: v } : t)); if (TIME.test(v) && v !== n?.quietFrom) void save({ quietFrom: v }); }} />} />
      <ListRow title="Quiet until" subtitle="Japan time"
        accessory={<TextField label="Quiet until" hideLabel type="time" value={times?.quietTo ?? "07:00"} disabled={!n}
          onChange={(e) => { const v = e.target.value; setTimes((t) => (t ? { ...t, quietTo: v } : t)); if (TIME.test(v) && v !== n?.quietTo) void save({ quietTo: v }); }} />} />
      {!n && !err && <ListRow title="Reading settings…" accessory={<StatusText kind="wait" />} />}
    </InsetGroup>
  );
}
