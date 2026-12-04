import { RefreshCw } from "lucide-react";
import { HermesSubtitle } from "./agentLabels";
import { useEffect, useState, type ReactNode } from "react";
import { getSchedulerStatus, type SchedulerStatus } from "../legacy-core/terrance/system/scheduler";
import type { ConversationMessage } from "../app/conversation";
import { kbView } from "../app/statusViews";
import { INITIAL_SNAPSHOT } from "../bridge";
import { dateTime, time } from "../lib/format";
import type { ModuleId, SystemSnapshot, TerrenceAction } from "../types";
import { Badge, Button, Card, Meter, StatusDot, type Tone, PageHero } from "../ui";
import { recoveryBand } from "./HealthScreen";
import { personalAdapter, isTokyoSunday, PERSONAL_DEFAULTS } from "../personal/adapters";
import { CheckInSection } from "../personal/TodaySections";
import { NeedsYouToday, WeeklyReadyCard, useNeedsYou } from "../inbox/NeedsYouToday";
import type { Route } from "../app/routes";
import { useReadinessLine } from "../lib/useReadiness";
import { usualRange } from "../ui/charts/chartMath";
import { HrTodayCard } from "../hrTake/HrTakeCard";
import "./TerranceScreen.css";
import "./TodayR6.css";

const DASH = "—";
const HOUR = 3_600_000;
// SchedulerStatus.next*At (Decision 3) wins; last + interval is only the fallback when they are null.
const CONSOLIDATION_MS = 6 * HOUR;
const REASONING_MS = 12 * HOUR;

type SchedulerView = Pick<SchedulerStatus, "running" | "lastConsolidation" | "lastReasoning"> & {
  nextConsolidationAt?: number | null;
  nextReasoningAt?: number | null;
  nextDailySummaryAt?: number | null;
};

export function nextRuns(s: SchedulerView) {
  return {
    consolidation: s.nextConsolidationAt ?? (s.lastConsolidation != null ? s.lastConsolidation + CONSOLIDATION_MS : null),
    reasoning: s.nextReasoningAt ?? (s.lastReasoning != null ? s.lastReasoning + REASONING_MS : null),
  };
}

/** "in 2h 14m" / "now" / "3h 5m ago". */
export function relative(target: number | null, now: number) {
  if (target == null) return null;
  const diff = target - now;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / HOUR);
  const m = Math.round((abs % HOUR) / 60_000);
  const span = h > 0 ? `${h}h ${m}m` : `${m}m`;
  if (abs < 60_000) return "now";
  return diff > 0 ? `in ${span}` : `${span} ago`;
}

/** A next-run time: "in 2h 14m", or "due now" once it has passed (an overdue job has not run yet;
 *  it is never "2744h ago"). */
export function nextIn(target: number | null, now: number) {
  if (target == null) return null;
  return target - now < 60_000 ? "due now" : relative(target, now);
}

const tokyo = (ms: number | string, opts: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", ...opts });
const clock = (ms: number | string | null | undefined) => (ms == null || Number.isNaN(new Date(ms).getTime()) ? DASH : time(ms));
const DATE_WITH_YEAR = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
/** A past run time: "1:54 PM" today (Tokyo), "Jul 6, 1:54 PM" on another day, with the year when it differs.
 *  Live check 2026-10-29: "Last: Reasoning 13:54" was July 6 and read like today. */
export function lastRunLabel(ms: number, now: number) {
  const day = (t: number) => tokyo(t, { year: "numeric", month: "2-digit", day: "2-digit" });
  if (day(ms) === day(now)) return time(ms);
  const sameYear = tokyo(ms, { year: "numeric" }) === tokyo(now, { year: "numeric" });
  return sameYear ? dateTime(ms) : `${DATE_WITH_YEAR.format(ms)}, ${time(ms)}`;
}
const exact = (ms: number | null) => (ms == null ? undefined : dateTime(ms));

export function greeting(now: number) {
  const hour = Number(tokyo(now, { hour: "2-digit", hour12: false }));
  return hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 18 ? "Good afternoon" : "Good evening";
}

/** Home subline date, e.g. "Thursday, Oct 29" (Asia/Tokyo; Decision 13). */
export function homeDate(now: number) {
  return new Date(now).toLocaleDateString("en-US", { timeZone: "Asia/Tokyo", weekday: "long", month: "short", day: "numeric" });
}

export type HomeSummary = { kind: "actions" | "priorities" | "clear"; text: string };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Second Home subline (screen-specs › Home › Greeting): the first that applies of
 * actions awaiting approval, priorities being tracked, or "All clear". Returns null when
 * the sources it would read are unavailable, so Home never claims "All clear" on missing data.
 */
export function homeSummary(data: SystemSnapshot): HomeSummary | null {
  const down = (command: string) => data.unavailableSources.some((s) => s.command === command);
  const waiting = data.actions.filter((a) => a.status === "awaiting_approval").length;
  if (waiting > 0) return { kind: "actions", text: `Amara has ${plural(waiting, "action", "actions")} waiting for approval` };
  const tracking = data.prioritySnapshot.items.length;
  if (tracking > 0) return { kind: "priorities", text: `Amara is tracking ${plural(tracking, "priority", "priorities")} today` };
  if (down("list_terrence_actions") || down("get_current_terrence_priority_snapshot")) return null;
  return { kind: "clear", text: "All clear. Amara is standing by." };
}

const STOPPED: SchedulerView = { running: false, lastConsolidation: null, lastReasoning: null };
/** A scheduler read must never take Home down (it is renderer-side module state). */
function readScheduler(): SchedulerView {
  try { return getSchedulerStatus(); } catch { return STOPPED; }
}

export function useSchedulerStatus(override?: SchedulerView): SchedulerView {
  // An override wins outright (derived, not mirrored into state); otherwise poll every 30s.
  const [polled, setPolled] = useState<SchedulerView>(() => override ?? readScheduler());
  useEffect(() => {
    if (override) return;
    const id = window.setInterval(() => setPolled(readScheduler()), 30_000);
    return () => window.clearInterval(id);
  }, [override]);
  return override ?? polled;
}

function useNow(fixed?: number) {
  const [now, setNow] = useState(() => fixed ?? Date.now());
  useEffect(() => {
    if (fixed != null) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [fixed]);
  return now;
}

/** "6 min ago" / "3 h ago" / "2 d ago" for the status strip. */
function ago(ms: number, now: number) {
  const min = Math.max(0, Math.round((now - ms) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** Background jobs live in Settings › General › About & Diagnostics. */
const SCHEDULER_ROUTE: Route = { id: "settings", view: "about" };

export interface StripSegment {
  key: "agents" | "scheduler" | "noop";
  text: string;
  tone: Tone;
  /** Live and healthy: the dot pulses. */
  live: boolean;
  /** Exact time for the title attribute. */
  title?: string;
  to: ModuleId;
  /** decision 0042: the exact section the segment is about; used instead of `to` when the screen can open routes. */
  route?: Route;
}

/** Home status strip (screen-specs › Command center feel): plain text segments, not Badges. */
/** A "ready" NOOP sync older than this shows the warning tone. */
export const NOOP_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

export function statusStrip(data: SystemSnapshot, scheduler: SchedulerView, now: number): StripSegment[] {
  const amaraOnline = data.hermes.status === "online";
  const agents: StripSegment = {
    key: "agents", to: "chat", tone: amaraOnline ? "success" : "danger", live: amaraOnline,
    text: `Amara ${amaraOnline ? "online" : "offline"}`,
  };

  const runs = nextRuns(scheduler);
  const next = ([["Consolidation", runs.consolidation], ["Reasoning", runs.reasoning], ["Daily summary", scheduler.nextDailySummaryAt ?? null]] as [string, number | null][])
    .filter((r): r is [string, number] => r[1] != null)
    .sort((a, b) => a[1] - b[1])[0];
  const sched: StripSegment = !scheduler.running
    ? { key: "scheduler", to: "settings", route: SCHEDULER_ROUTE, tone: "danger", live: false, text: "Background jobs stopped" }
    : next
      ? { key: "scheduler", to: "settings", route: SCHEDULER_ROUTE, tone: "success", live: true, text: `Next: ${next[0]} ${nextIn(next[1], now)}`, title: dateTime(next[1]) }
      : { key: "scheduler", to: "settings", route: SCHEDULER_ROUTE, tone: "neutral", live: false, text: "Background jobs running" };

  const noop = data.noop;
  const noopDown = data.unavailableSources.some((s) => s.command === "get_noop_health_snapshot") || noop.status === "unavailable";
  const synced = noop.generatedAt ? Date.parse(noop.generatedAt) : NaN;
  const syncedText = Number.isNaN(synced) ? null : `synced ${ago(synced, now)}`;
  const health: StripSegment = noopDown
    ? { key: "noop", to: "health", tone: "danger", live: false, text: "Health sync unavailable" }
    : noop.status === "stale"
      ? { key: "noop", to: "health", tone: "warning", live: false, text: `Health sync stale${syncedText ? ` · ${syncedText}` : ""}`, title: dateTime(synced) }
      : noop.status === "ready"
        // NOOP is a nightly sync, not a live feed: never pulses; an old sync reads as a warning.
        ? { key: "noop", to: "health", tone: !Number.isNaN(synced) && now - synced > NOOP_STALE_AFTER_MS ? "warning" : "success", live: false, text: `Health ${syncedText ?? "synced"}`, title: dateTime(synced) }
        : { key: "noop", to: "health", tone: "neutral", live: false, text: noop.status === "waiting_for_nightly_data" ? "Health sync waiting for tonight's data" : "Health sync waiting for data" };
  return [agents, sched, health];
}

/** Owns its own 30s tick so NOOP staleness (and "synced N ago") re-evaluates without re-rendering the screen. */

/** Owns its own 30s tick so NOOP staleness (and "synced N ago") re-evaluates without re-rendering the screen. */
function StatusStrip({ data, scheduler, fixedNow, onNavigate, onOpen }: { data: SystemSnapshot; scheduler: SchedulerView; fixedNow?: number; onNavigate?: (id: ModuleId) => void; onOpen?: (route: Route) => void }) {
  const now = useNow(fixedNow);
  const segments = statusStrip(data, scheduler, now);
  return (
    <div className="home__strip" role="group" aria-label="Status">
      {segments.map((s) => (
        <button key={s.key} type="button" className="home__strip-item" data-key={s.key} data-live={s.live || undefined}
          title={s.title} disabled={!onNavigate && !onOpen} onClick={() => { if (s.route && onOpen) onOpen(s.route); else onNavigate?.(s.to); }}>
          <StatusDot tone={s.tone}>{s.text}</StatusDot>
        </button>
      ))}
    </div>
  );
}

export type TerranceFieldProps = {
  data: SystemSnapshot;
  /** Navigates to another screen (Home cards deep-link). Links are hidden without it. */
  onNavigate?: (id: ModuleId) => void;
  /** design-1111v: opens a route (Needs you today rows, the Sunday card). Links are disabled without it. */
  onOpen?: (route: Route) => void;
  /** design-1111v: Today › To-dos (the folded Lists screen), rendered before the disclosure. */
  todos?: ReactNode;
  /** Re-runs the snapshot load. Retry buttons are hidden without it. */
  onRetry?: () => void;
  /** Overrides first-load detection (refreshedAt still equals INITIAL_SNAPSHOT's). */
  loading?: boolean;
  /** Test seams. */
  now?: number;
  scheduler?: SchedulerView;
  // Legacy chat props: the conversation moved to the Home chat (design-1110b A). Still accepted so App keeps compiling.
  messages?: ConversationMessage[];
  sending?: boolean;
  onSend?: (message: string) => Promise<void>;
  onNewConversation?: () => void;
  onOpenContext?: () => void;
  onApproveAction?: (action: TerrenceAction) => void;
  onRetryAction?: (action: TerrenceAction) => void;
  onCancelAction?: (action: TerrenceAction) => void;
  busy?: boolean;
};

function Unavailable({ label, onRetry }: { label: string; onRetry?: () => void }) {
  return (
    <div className="home__unavailable">
      <p>{label} unavailable</p>
      {onRetry && <Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Retry</Button>}
    </div>
  );
}

/** Unavailable + Retry with a tone: fixed copy only, never backend error text. */


export function TerranceField({ data, onNavigate, onOpen, todos, onRetry, loading, now: fixedNow, scheduler: schedulerOverride }: TerranceFieldProps) {
  const now = useNow(fixedNow);
  const readinessLine = useReadinessLine();
  // design-1111v: Today is short. Card C, the Sunday card, Needs you today, Check-in and To-dos; Goals, Dates and
  // Weekly review moved to Life, Revenue today to Enterprise, and Priorities became Needs you today rows.
  const personal = personalAdapter();
  const sunday = isTokyoSunday(new Date(now));
  const scheduler = useSchedulerStatus(schedulerOverride);
  const isLoading = loading ?? data.refreshedAt === INITIAL_SNAPSHOT.refreshedAt;
  const down = (command: string) => data.unavailableSources.some((s) => s.command === command);
  const unavailable = data.unavailableSources;
  const inbox = useNeedsYou(data, now);
  // Nothing to count until the first snapshot lands (no "0 things" flash while loading).
  const needCount = isLoading || (inbox.loading && inbox.count === 0) ? null : inbox.count;

  const header = (
    <PageHero title="Today" statement={`${greeting(now)}, Taisun`}
      detail={<span className="home__summary">
        <time dateTime={new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" })}>{homeDate(now)}</time>
        {needCount != null && <>{" · "}{onOpen && needCount > 0
          ? <button type="button" className="home__summary-link" onClick={() => onOpen({ id: "terrance", view: "needs-you" })}>{needCount} thing{needCount === 1 ? "" : "s"} need{needCount === 1 ? "s" : ""} you</button>
          : <span>{needCount === 0 ? "nothing needs you" : `${needCount} thing${needCount === 1 ? "" : "s"} need${needCount === 1 ? "s" : ""} you`}</span>}</>}
      </span>} />
  );
  const sourcesNote = unavailable.length > 0 && <span className="home__status" data-tone="warning" title={unavailable.map((s) => s.label).join(", ")}><i className="home__dot" aria-hidden="true" />{unavailable.length} source{unavailable.length === 1 ? "" : "s"} unavailable</span>;

  if (isLoading) {
    return (
      <div className="home" data-state="loading" aria-busy="true" aria-label="Loading Home">
        {header}
        <div className="home__top">{["Recovery & sleep", "Scheduler", "Latest insight"].map((t) => <Card key={t} title={t}><span className="home__skel" /></Card>)}</div>
        <Card title="Needs you today"><span className="home__skel home__skel--short" /></Card>
      </div>
    );
  }

  const noop = data.noop;
  const night = noop.latestNight ?? noop.latestSleep;
  const recovery = noop.today?.recovery ?? null;
  const band = recoveryBand(recovery);
  const sleepMin = night?.durationMin ?? noop.today?.totalSleepMin ?? null;
  const hrv = night?.avgHrv ?? noop.today?.avgHrv ?? null;
  const next = nextRuns(scheduler);
  const lastReasoning = scheduler.lastReasoning;
  const insight = noop.insights[0];
  const muse = data.sessions.find((s) => s.device_type === "muse");
  const hermes = data.hermes;
  const hermesOnline = hermes.status === "online";
  const kb = kbView(data.kb, down("kb_status"));
  const nextConsolidation = nextIn(next.consolidation, now);
  const nextReasoning = nextIn(next.reasoning, now);

  // design-1111u C: "vs usual" from the days before today (median of at least 5), never made up.
  const before = noop.recentDays.filter((d) => d.day !== noop.today?.day);
  const usualOf = (pick: (d: (typeof before)[number]) => number | null) => usualRange(before.map(pick))?.median ?? null;
  const vs = (value: number | null, usual: number | null, unit: string) => {
    if (value == null || usual == null) return null;
    const d = Math.round(value - usual);
    if (d === 0) return <span className="body-today__vs" data-dir="flat">≈ usual</span>;
    return <span className="body-today__vs" data-dir={d > 0 ? "up" : "down"}>{d > 0 ? "▲" : "▼"} {Math.abs(d)}{unit} vs usual</span>;
  };
  const sleepText = sleepMin == null ? DASH : `${Math.floor(sleepMin / 60)}h ${Math.round(sleepMin % 60)}m`;

  // Round 6 (mock-up 21): one page, two columns that line up.
  const sleepVs = vs(sleepMin, usualOf((d) => d.totalSleepMin), " min");
  const hrvVs = vs(hrv, usualOf((d) => d.avgHrv), " ms");
  const checkinDue = inbox.rows.some((r) => r.source === "checkin");
  const focusCheckIn = () => { const el = document.getElementById("checkin"); el?.scrollIntoView({ behavior: "smooth", block: "start" }); el?.querySelector<HTMLButtonElement>("[role=radio]")?.focus({ preventScroll: true }); };
  const focusAdd = () => { const el = document.getElementById("td-quick") ?? document.getElementById("lists-add"); el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus({ preventScroll: true }); };
  const greet = `${greeting(now)}, Taisun`;
  return (
    <div className="home td" data-state="ready" data-modern="">
      <header className="td-head">
        <div className="td-head__text">
          <span className="td-eyebrow">Home › Today</span>
          <h1 className="td-h1">{greet}</h1>
          <p className="td-row td-head__line">
            <span className="td-pill"><i aria-hidden="true" /><time dateTime={new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" })}>{homeDate(now)}</time></span>
            {needCount != null && (onOpen && needCount > 0
              ? <button type="button" className="td-lnk td-lnk--u" onClick={() => document.getElementById("needs-you")?.scrollIntoView({ behavior: "smooth", block: "start" })}>{needCount} thing{needCount === 1 ? "" : "s"} need{needCount === 1 ? "s" : ""} you</button>
              : <span className="td-k">{needCount === 0 ? "nothing needs you" : `${needCount} thing${needCount === 1 ? "" : "s"} need${needCount === 1 ? "s" : ""} you`}</span>)}
            <span className="td-k">{[recovery != null ? `recovery ${Math.round(recovery)}%` : null, checkinDue ? `check-in tonight at ${PERSONAL_DEFAULTS.checkInReminder.replace(/ JST$/, "")}` : null].filter(Boolean).map((x) => `· ${x}`).join(" ")}</span>
          </p>
        </div>
        <div className="td-row td-head__acts">
          <Button variant="secondary" onClick={focusCheckIn}>Check in now</Button>
          <Button variant="primary" onClick={focusAdd}>Add a to-do</Button>
        </div>
      </header>
      {sourcesNote}

      <div className="td-grid">
        <div className="td-c7"><NeedsYouToday inbox={inbox} onOpen={onOpen} variant="today" /></div>
        <section className="td-card td-c5 td-body" aria-labelledby="home-recovery-title">
          <div className="td-hd"><h2 id="home-recovery-title" className="td-h2l">Your body today</h2>{onNavigate && <button type="button" className="td-lnk" aria-label="Open Fitness" onClick={() => onNavigate("health")}>Open Fitness ›</button>}</div>
          {down("get_noop_health_snapshot") ? <Unavailable label="Health data" onRetry={onRetry} /> : <>
            <div className="td-rec">
              <div><span className="td-s">Recovery</span><div className="td-row"><span className="td-big">{recovery == null ? DASH : `${Math.round(recovery)}%`}</span>{band && <span className="td-pill" data-band={band.word.toLowerCase()}><i aria-hidden="true" />{band.word}</span>}</div></div>
              {vs(recovery, usualOf((d) => d.recovery), "")}
            </div>
            <Meter value={recovery} label="Recovery" color={band?.color} valueText={band ? `${recovery}%, ${band.word}` : undefined} size="sm" />
            <dl className="td-t3" aria-label="Last night">
              <div className="td-mini"><dt className="td-s">Sleep</dt><dd className="td-b">{sleepText}</dd><dd className="td-s">{sleepVs ?? "usual after 5 nights"}</dd></div>
              <div className="td-mini"><dt className="td-s">HRV</dt><dd className="td-b">{hrv == null ? DASH : `${Math.round(hrv)} ms`}</dd><dd className="td-s">{hrvVs ?? "usual after 5 nights"}</dd></div>
              {readinessLine ? (
                <div className="td-mini"><dt className="td-s">Mind–Body readiness{readinessLine.earlierDay ? `, ${readinessLine.earlierDay}` : ""}</dt>
                  <dd className="td-b"><button type="button" className="td-ready" disabled={!onNavigate} onClick={() => onNavigate?.("mindbody")} aria-label={`Open Mind–Body. Readiness ${readinessLine.score}, ${readinessLine.label}. ${readinessLine.reason}`}>{readinessLine.score} <Badge tone={readinessLine.tone}>{readinessLine.label}</Badge></button></dd>
                  <dd className="td-s">{readinessLine.reason}</dd></div>
              ) : <div className="td-mini"><dt className="td-s">Mind–Body readiness</dt><dd className="td-b">{DASH}</dd><dd className="td-s">Shows once recovery and sleep are in</dd></div>}
            </dl>
            {recovery == null && <p className="home__note">No recovery yet{noop.message ? ` · ${noop.message}` : ""}</p>}
          </>}
        </section>
      </div>

      {sunday && <WeeklyReadyCard onOpen={onOpen} />}

      <HrTodayCard onOpenDevices={onOpen ? () => onOpen({ id: "settings", view: "health-data" }) : onNavigate ? () => onNavigate("devices") : undefined} />

      <div className="td-grid">
        <div className="td-c7 td-todos-slot">{todos}</div>
        <div className="td-c5"><CheckInSection adapter={personal} variant="today" onOpenPatterns={onOpen ? () => onOpen({ id: "mindbody", view: "patterns" }) : undefined} /></div>
      </div>

      <div className="td-sec"><h2 className="td-h2l">Behind the scenes</h2><p className="td-k">Agents, schedule and insights · one line each, open any for detail</p>
        <span className="td-strip"><StatusStrip data={data} scheduler={scheduler} fixedNow={fixedNow} onNavigate={onNavigate} onOpen={onOpen} /></span></div>
      <div className="td-grid td-behind" id="home-more">
        <section className="td-mini td-c3" aria-label="Agents">
          <span className="td-row td-tile__k"><span className="td-s">Amara</span>{onNavigate && <button type="button" className="td-lnk td-tile__open" aria-label="Open Agents" onClick={() => onNavigate("chat")}>Open ›</button>}</span>
          {down("get_terrence_runtime_health") ? <><b className="td-b">Amara runtime unavailable</b>{onRetry && <button type="button" className="td-lnk" onClick={onRetry}>Retry</button>}</>
            : <span className="td-pill" data-tone={hermesOnline ? undefined : "lo"}><i aria-hidden="true" />{hermesOnline ? "Online" : hermes.status ? hermes.status.replace(/_/g, " ") : "Offline"}</span>}
          <span className="td-s"><HermesSubtitle model={hermes.model} /> · {hermes.telegramStatus ? `Telegram ${hermes.telegramStatus}` : "Telegram not set"} · checked {clock(hermes.checkedAt)}</span>
        </section>
        <section className="td-mini td-c3" aria-label="Scheduler">
          <span className="td-s">Scheduler</span>
          <b className="td-b" title={exact(next.consolidation)}>{!scheduler.running ? "Background jobs aren't running" : nextConsolidation ? `Next consolidation ${nextConsolidation}` : "Consolidation not scheduled yet"}</b>
          <span className="td-s" title={exact(lastReasoning)}>{lastReasoning == null ? "No reasoning run yet" : `Last reasoning ${lastRunLabel(lastReasoning, now)}`}{scheduler.running && nextReasoning ? ` · next reasoning ${nextReasoning.replace(/^in /, "in ")}` : ""}</span>
        </section>
        <section className="td-mini td-c3" aria-label="Latest insight">
          <span className="td-row td-tile__k"><span className="td-s">Latest insight</span>{onNavigate && <button type="button" className="td-lnk td-tile__open" aria-label="Open insights in Fitness" onClick={() => onNavigate("health")}>Open in Fitness ›</button>}</span>
          {down("get_noop_health_snapshot") ? <><b className="td-b">Health data unavailable</b>{onRetry && <button type="button" className="td-lnk" onClick={onRetry}>Retry</button>}</>
            : <b className="td-b">{insight ? insight.fact : "Insights appear after tonight's health sync."}</b>}
          <span className="td-s">{insight?.context ?? "From NOOP"}</span>
        </section>
        <section className="td-mini td-c3" aria-label="Neuro">
          <span className="td-row td-tile__k"><span className="td-s">Neuro · last session</span>{onNavigate && <button type="button" className="td-lnk td-tile__open" aria-label="Open Neuro" onClick={() => onNavigate("neuro")}>Open ›</button>}</span>
          <b className="td-b">{muse ? <>{Math.round(muse.duration_secs / 60)} min · calm {muse.summary.calm_pct == null ? DASH : `${Math.round(muse.summary.calm_pct)}%`} <Badge tone="neutral">Beta</Badge></> : "Your first completed session will appear here."}</b>
          <span className="td-s td-kb" role="status" data-tone={kb.tone} aria-label={`Knowledge base status: ${kb.label}`}>{kb.retry ? `Knowledge base: ${kb.body}` : `Knowledge base: ${kb.title ? `${kb.title} · ` : ""}${kb.body}`}{kb.retry && onRetry && <> <button type="button" className="td-lnk" onClick={onRetry}>Retry</button></>}</span>
        </section>
      </div>
    </div>
  );
}
