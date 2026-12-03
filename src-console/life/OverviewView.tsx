import { useEffect, useState } from "react";
import { goalRoute, type Route } from "../app/routes";
import { useStoresTick, type Invoke } from "../lib/localStores";
import { valueOf } from "../lib/sampleAdapters";
import { roadmapAdapter, type Roadmap } from "../goals/roadmap";
import { Badge, Button, Card, Meter, PageHero, Sparkline, StatTile, StatusText, TextField, Toggle, InsetGroup, ListRow, type MeterSegment } from "../ui";
import { LinkButton } from "../adds/Composer";
import { RecommendationCard } from "./RecommendationCard";
import { WeekPlanForm } from "./WeekPlan";
import { dayLabel, daysUntil, isHabit, mondayOf, statusOf, weekdayLabel, type Goal, type LifeData, type LifeInsight, type LifeWrites } from "./lifeApi";
import { comingUp, goalRows, habitRows, moneyGlance, numText, shortNum, todoItems, type ComingUp, type HabitRow, type MoneyGlance } from "./glance/model";
import { AreaChip, Big, Countdown, Empty, HabitMark, HabitSpark, HabitStrip, PaceBadge, PaceBar, Streak, Unread } from "./glance/parts";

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
const TODO_LIMIT = 6;

/**
 * Life › Overview, "Life at a glance" (direction A, Taisun's pick on Dec 3 2026): one screen of tiles. A one-line summary, then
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
  const habits = habitRows(data);
  const due = habits.filter((h) => h.due && !h.paused);
  const doneToday = due.filter((h) => h.today === "done").length;
  const dates = comingUp(data, 7);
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
    <div className="v-page lf-page lg-page" id="overview">
      <PageHero title="Life" statement={statement} detail={detail} />
      <div className="lg-grid">
        <TodayTile data={data} writes={writes} focusTitle={focus && data.plan?.priorityGoalId === focus.id ? focus.title : null} />
        <Card className="lg-goalsT" title="Goals" accessory={onOpen && goals.length > 0 && <LinkButton small onClick={go("goals")}>All goals ›</LinkButton>}>
          {failed("read_goals") ? <Unread what="Your goals" /> : goals.length === 0 ? (
            <Empty title="No active goals yet" action={onOpen && <LinkButton small onClick={go("goals")}>Add a goal in Goals &amp; projects ›</LinkButton>}>
              A goal with a target and a deadline shows its progress, where you should be by now, and the days left.
            </Empty>
          ) : (
            <>
              <ul className="lg-goals" aria-label="Goal progress">
                {goals.map((g) => (
                  <li key={g.goal.id} data-focus={focus?.id === g.goal.id || undefined}>
                    <div className="lg-goal__top">
                      <span className="lg-goal__name">
                        {onOpen ? <button type="button" className="v-link" onClick={() => open(goalRoute(g.goal.id))} aria-label={`Open goal: ${g.goal.title}`}>{g.goal.title}</button> : g.goal.title}
                        <AreaChip name={g.areaName} />
                      </span>
                      <Big value={g.pct == null ? "–" : g.pct} unit={g.pct == null ? undefined : "%"} />
                    </div>
                    <PaceBar pct={g.pct} expected={g.expected} pace={g.pace} label={`${g.goal.title} progress`} />
                    <div className="lg-goal__meta">
                      <span>{g.current == null && g.target == null ? "No progress recorded" : `${numText(g.current)} / ${numText(g.target)} ${g.unit}`.trim()}</span>
                      <PaceBadge pace={g.pace} />
                      {g.next && <span className="lg-goal__ms">Next: {g.next.title}{g.next.dueAt ? ` · ${dayLabel(g.next.dueAt)}` : ""}</span>}
                      <span className="lg-goal__end"><Countdown days={g.daysLeft} /></span>
                    </div>
                  </li>
                ))}
              </ul>
              {failed("life_progress") && <p className="lg-sub">Some progress numbers couldn&apos;t be read just now, so those bars are empty.</p>}
              {failed("briefing_daily_read") ? <p className="lg-sub">Pace couldn&apos;t be read just now (it comes from today&apos;s briefing).</p>
                : !paceKnown ? <p className="lg-sub">Pace shows once today&apos;s briefing is built.</p>
                : <p className="lg-sub">The tick on each bar is where the plan says you&apos;d be today.</p>}
            </>
          )}
        </Card>
        <HabitsTile data={data} habits={habits} writes={writes} onAdd={onOpen ? go("habits") : undefined} />
        <Card className="lg-dates" title="Coming up" accessory={onOpen && dates.length > 0 && <LinkButton small onClick={go("dates")} label="Add a date in Dates & deadlines">+ Add a date</LinkButton>}>
          {failed("life_date_list") ? <Unread what="Your dates" /> : dates.length === 0 ? (
            <Empty title="Nothing dated coming up" action={onOpen && <LinkButton small onClick={go("dates")}>Add a date ›</LinkButton>}>
              Add rent, renewals, filings or anything with a hard date, and Amara reminds you ahead of time.
            </Empty>
          ) : <DatesRiver items={dates} />}
        </Card>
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
      </div>
    </div>
  );
}

function TodayTile({ data, writes, focusTitle }: { data: LifeData; writes: LifeWrites | null; focusTitle: string | null }) {
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const monday = mondayOf(data.today);
  const items = todoItems(data);
  const open = items.filter((t) => !t.done);
  const done = items.filter((t) => t.done).slice(0, 2);
  const shown = all ? open : open.slice(0, TODO_LIMIT);
  const planFailed = data.failed.includes("life_week_plan_get");
  const tick = async (i: number) => {
    const plan = data.plan;
    if (!writes || !plan) return;
    const actions = plan.actions.map((a, k) => (k === i ? { ...a, done: !a.done } : a));
    setMsg(null);
    try { await writes.savePlan({ ...plan, actions }); setMsg({ text: actions[i].done ? `Ticked “${actions[i].text}”.` : `Unticked “${actions[i].text}”.` }); }
    catch { setMsg({ text: "That tick didn't save. Nothing was changed.", error: true }); }
  };
  const planLabel = data.plan?.updatedAt ? "Edit plan" : "Plan this week";
  return (
    <Card className="lg-today" title="Today"
      accessory={!editing && !planFailed && (open.length > 0 || done.length > 0 || data.plan?.priority) && <Button size="small" variant="plain" disabled={!writes} onClick={() => { setEditing(true); setMsg(null); }}>{planLabel}</Button>}>
      {planFailed && <Unread what="This week's plan" />}
      {editing ? (
        <WeekPlanForm plan={data.plan} monday={monday} goals={data.goals} writes={writes} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); setMsg({ text: "Plan saved." }); }} />
      ) : <>
        {data.plan?.priority && (
          <p className="lg-priority"><small>This week&apos;s priority</small>{data.plan.priority}<AreaChip name={focusTitle} /></p>
        )}
        {open.length === 0 && done.length === 0 && data.plan?.priority ? <p className="lg-sub">No actions yet. Edit the plan to add up to five.</p>
        : open.length === 0 && done.length === 0 ? (
          <Empty title="Nothing planned yet" action={!planFailed && <Button size="small" variant="secondary" disabled={!writes} onClick={() => setEditing(true)}>Plan this week</Button>}>
            Set this week&apos;s priority and up to five actions, or give a goal a next action. They show here to tick off.
          </Empty>
        ) : (
          <ul className="lg-todo" aria-label="To do">
            {shown.map((t) => <TodoRow key={t.key} t={t} writes={writes} onTick={tick} />)}
            {done.map((t) => <TodoRow key={t.key} t={t} writes={writes} onTick={tick} />)}
            {open.length > TODO_LIMIT && (
              <li className="lg-more"><Button size="small" variant="plain" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${open.length - TODO_LIMIT} more`}</Button></li>
            )}
          </ul>
        )}
      </>}
      {msg && <p className={msg.error ? "pk-note lf-err" : "pk-note"} role="status">{msg.text}</p>}
    </Card>
  );
}

/** A plan action ticks for real (`life_week_plan_set`). A goal's next action or a task has no complete command here, so its circle is display-only. */
function TodoRow({ t, writes, onTick }: { t: ReturnType<typeof todoItems>[number]; writes: LifeWrites | null; onTick: (i: number) => void }) {
  const text = <span className="lg-todo__t">{t.text}<small>{t.done ? "Done" : t.from}</small></span>;
  if (t.planIndex != null) {
    const i = t.planIndex;
    return (
      <li data-done={t.done || undefined}>
        <label><input type="checkbox" className="lg-check" checked={t.done} disabled={!writes} aria-label={`${t.done ? "Untick" : "Tick"}: ${t.text}`} onChange={() => onTick(i)} />{text}</label>
      </li>
    );
  }
  return <li data-done={t.done || undefined}><span className="lg-todo__box" aria-hidden="true" />{text}</li>;
}

function HabitsTile({ data, habits, writes, onAdd }: { data: LifeData; habits: HabitRow[]; writes: LifeWrites | null; onAdd?: () => void }) {
  const [msg, setMsg] = useState<Msg>(null);
  const histFailed = data.failed.includes("life_habit_history");
  const mark = async (h: Goal, done: boolean) => {
    if (!writes) return;
    setMsg(null);
    try { await writes.markHabit(h.id, data.today, done); setMsg({ text: done ? `Marked “${h.title}” done today.` : `Marked “${h.title}” not done today.` }); }
    catch { setMsg({ text: "That mark didn't save. Nothing was changed.", error: true }); }
  };
  return (
    <Card className="lg-habitsT" title="Habits" accessory={onAdd && habits.length > 0 && <LinkButton small onClick={onAdd} label="New habit, in Habits & routines">+ New habit</LinkButton>}>
      {data.failed.includes("read_goals") ? <Unread what="Your habits" /> : habits.length === 0 ? (
        <Empty title="No habits yet" action={onAdd && <LinkButton small onClick={onAdd}>Add your first habit ›</LinkButton>}>
          Start with one small thing you can do most days. Each habit shows the last four weeks, a streak and a Done button here.
        </Empty>
      ) : <>
        {histFailed && <Unread what="Habit history" />}
        <ul className="lg-habits" aria-label="Habits">
          {habits.map((r) => (
            <li key={r.habit.id}>
              <div className="lg-habit__top">
                <span className="lg-habit__name">{r.habit.title}<small>{r.target != null ? `${r.thisWeek.done} of ${r.target} this week` : `${r.thisWeek.done} done this week · no weekly target`}</small></span>
                {!histFailed && <Streak n={r.streak} capped={r.streakCapped} />}
                <HabitMark row={r} disabled={!writes} onMark={(d) => { void mark(r.habit, d); }} />
              </div>
              {!histFailed && (
                <div className="lg-habit__viz">
                  <HabitStrip days={r.last28} label={`${r.habit.title}, last 28 days`} />
                  <HabitSpark row={r} />
                </div>
              )}
            </li>
          ))}
        </ul>
        {!histFailed && <p className="lg-legend"><i data-s="done" />done <i data-s="not_done" />not done <i data-s="no_record" />no record · a day with no record ends a streak</p>}
      </>}
      {msg && <p className={msg.error ? "pk-note lf-err" : "pk-note"} role="status">{msg.text}</p>}
    </Card>
  );
}

function DatesRiver({ items }: { items: ComingUp[] }) {
  const monthOf = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  return (
    <ol className="lg-river" aria-label="Coming up">
      {items.map((it, i) => {
        const m = monthOf(it.iso);
        const head = i === 0 || monthOf(items[i - 1].iso) !== m;
        return (
          <li key={it.id} data-lane={it.lane}>
            {head && <p className="lg-river__month">{m}</p>}
            <div className="lg-river__row">
              <span className="lg-river__day"><b>{Number(it.iso.slice(8, 10))}</b><small>{weekdayLabel(it.iso)}</small></span>
              <i className="lg-river__dot" aria-hidden="true" />
              <span className="lg-river__t">{it.title}{it.sub && <small>{it.sub}</small>}</span>
              <Countdown days={it.inDays} />
            </div>
          </li>
        );
      })}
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
  const real = m.series.filter((v) => v != null).length;
  return (
    <div className="lg-money">
      <div className="lg-money__top">
        <Big value={shortNum(m.spent)} unit={`${m.currency} spent`} />
        {m.underPace != null && <Badge tone={m.underPace ? "success" : "warning"}>{m.underPace ? "Under a usual month" : "Above a usual month"}</Badge>}
      </div>
      {m.usual != null && m.usedPct != null ? <>
        <div className="lg-pace">
          <Meter label="Spent vs a usual month" value={Math.min(100, m.usedPct)} color={m.underPace ? "var(--accent)" : "var(--tone-warning)"} valueText={`${Math.round(m.usedPct)}% of a usual month, ${Math.round(m.elapsedPct)}% of the month gone`} />
          <span className="lg-pace__tick" style={{ left: `${Math.min(100, m.elapsedPct)}%` }} title={`${Math.round(m.elapsedPct)}% of the month has passed`} aria-hidden="true" />
        </div>
        <p className="lg-sub">{Math.round(m.usedPct)}% vs a usual month ({shortNum(m.usual)} {m.currency}) · {Math.round(m.elapsedPct)}% of {m.monthName} gone</p>
      </> : <p className="lg-sub">No usual month yet: it needs three full months of statements.</p>}
      {real >= 3 && <Sparkline values={m.series} label="Spending by month, earlier months and this one so far" format={(v) => `${shortNum(v)} ${m.currency}`} showMean size="lg" />}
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
  return (
    <>
      <div className="lg-stats">
        {h?.avgSleepH != null && <StatTile label="Sleep" value={h.avgSleepH.toFixed(1)} unit="h"
          trend={dir && d != null ? { direction: dir, value: `${d > 0 ? "+" : ""}${d.toFixed(1)} h`, label: dir === "flat" ? "About the same as the week before" : `${d > 0 ? "Up" : "Down"} ${Math.abs(d).toFixed(1)} hours on the week before`, sentiment: dir === "flat" ? "neutral" : d > 0 ? "positive" : "negative" } : undefined} />}
        {h?.avgRecovery != null && <StatTile label="Recovery" value={Math.round(h.avgRecovery)} unit="%" />}
        {h?.avgHrv != null && <StatTile label="HRV" value={Math.round(h.avgHrv)} unit="ms" />}
        {w && <StatTile label="Workouts" value={w.sessions} unit={w.sessions ? `· ${w.completed} done` : undefined} />}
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
          {n.medianTimeInTargetPct != null && <Meter label="Median time in target" value={n.medianTimeInTargetPct} color="var(--tone-info)" valueText={`${Math.round(n.medianTimeInTargetPct)}% of the session in target`} />}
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
