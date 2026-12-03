import { Activity, BatteryMedium, HeartPulse, Inbox, Moon, RefreshCw, Sparkles, Wind } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { INITIAL_SNAPSHOT } from "../bridge";
import { EMPTY_DEVICE_ID } from "../lib/devices";
import { date, formatMinutes, number } from "../lib/format";
import type { NoopDailyMetric, NoopHealthInsight, NoopHealthSnapshot, SystemSnapshot } from "../types";
import { Badge, Button, Card, InsetGroup, ListRow, More, PageHero, SegmentedControl, StatTile, type Tone } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import { LinkButton } from "../adds/Composer";
import { LastFourteenDays } from "./FitnessTrends";
import { SleepCard } from "./SleepCard";
import { EffortCard, RecoveryCard } from "./FitnessRings";
import { effortModel, recoveryModel } from "./fitnessRingsModel";
import { sampleAdaptersEnabled } from "../lib/sampleAdapters";
import { inTauri, needsYouList } from "../lib/localStores";
import type { Route } from "../app/routes";
import { sleepCardModel } from "./sleepModel";
import { SleepDetailPanel } from "../fitness/SleepDetailPanel";
import { JournalPanel } from "../fitness/JournalPanel";
import { TrendsExplorer } from "../fitness/TrendsExplorer";
import { ComparePanel } from "../fitness/ComparePanel";
import { RhythmCard } from "../fitness/RhythmCard";
import { HrvReadingCard } from "../fitness/HrvReading";
import { LucidPracticeCard } from "../fitness/Lucid";
import { LiveConsole } from "../fitness/LiveConsole";
import { DayPage } from "../fitness/DayPage";
import { WeekReview } from "../fitness/WeekReview";
import { ExplorePanel, IntelligenceCard } from "../fitness/MorePages";
import { HealthMonitorPanel, JournalLogCard, LabBookPanel, StressPanel } from "../fitness/NoopPages";
import { TodayRow, type HealthGo } from "../fitness/HealthRound2";
import { DeepTimeline } from "../fitness/DeepTimeline";
import { LucidNights, NapsCard, SleepNeedCard } from "../fitness/SleepNaps";
import { TrainingPage } from "../fitness/Training";
import { TRAINING_SECTIONS, type TrainingSection } from "../workout/WorkoutView";
import { ConsistencyCard } from "../fitness/SleepRound2Cards";
import { BreatheStudio, HpCard, HpPage, MonitorScene, SleepScene, StressScene, TrendsScene } from "../fitness/Round3";
import { tabHeadline, useBodyHeadlineData, type HeadlineSection, type TabHeadline } from "../fitness/tabHeadline";
import "../fitness/fitness.css";
import "./HealthScreen.css";

const NOOP_COMMAND = "get_noop_health_snapshot";
const DASH = "—";
/** bridge EMPTY_NOOP default; an internal placeholder, not a real device name. */

type Band = { word: "High" | "Medium" | "Low"; color: string; tone: Tone };

export function recoveryBand(value: number | null | undefined): Band | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value >= 67) return { word: "High", color: "var(--data-recovery-high)", tone: "success" };
  if (value >= 34) return { word: "Medium", color: "var(--data-recovery-mid)", tone: "warning" };
  return { word: "Low", color: "var(--data-recovery-low)", tone: "danger" };
}

const STATUS_BADGE: Record<NoopHealthSnapshot["status"], { tone: Tone; text: string }> = {
  ready: { tone: "success", text: "Up to date" },
  stale: { tone: "warning", text: "Stale" },
  waiting_for_nightly_data: { tone: "warning", text: "Syncing overnight" },
  waiting_for_data: { tone: "neutral", text: "Waiting for data" },
  unavailable: { tone: "neutral", text: "No data" },
};

function hm(minutes: number | null | undefined) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) return DASH;
  return `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}m`;
}
export function signed(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return DASH;
  // Zero is "0.0" (no sign); ± would read as a tolerance. U+2212 for negatives.
  const text = Math.abs(value).toFixed(1);
  if (Number(text) === 0) return "0.0";
  return `${value > 0 ? "+" : "−"}${text}`;
}
function clock(iso: string | null | undefined) {
  if (!iso) return DASH;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? DASH : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
}
/** "2026-09-20" → "Sep 20" (a calendar day, not an instant: no time, no UTC shift). */
export function dayLabel(day: string): string {
  const parsed = new Date(`${day}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? day : date(parsed);
}
/** Fitness keeps 24-hour times: "Oct 28, 13:38". */
const observed = (iso: string | null | undefined) => (iso ? `${date(iso)}, ${clock(iso)}` : "No record");


/** NOOP stores daily strain as "Effort" on its native 0–100 axis (StrainScorer.maxStrain = 100). */
const EFFORT_MAX = 100;
const clampEffort = (v: number) => Math.min(EFFORT_MAX, Math.max(0, v));


const INSIGHT_ICON: Array<[RegExp, LucideIcon]> = [
  [/sleep/, Moon], [/hrv|heart|overnight|rhr/, HeartPulse], [/battery/, BatteryMedium], [/resp/, Wind], [/recovery|strain|effort/, Activity],
];
const insightIcon = (metric: string) => INSIGHT_ICON.find(([re]) => re.test(metric))?.[1] ?? Sparkles;

/** Server insights first, then the local fallbacks, deduped by metric. */
export function buildInsights(health: NoopHealthSnapshot): NoopHealthInsight[] {
  const today = health.today;
  const overnight = health.latestNight ?? health.latestSleep;
  const sleepMin = overnight?.durationMin ?? today?.totalSleepMin ?? null;
  const hrv = overnight?.avgHrv ?? today?.avgHrv ?? null;
  const rhr = overnight?.restingHr ?? today?.restingHr ?? null;
  const stages = [
    { label: "light", minutes: overnight?.lightMin ?? 0 },
    { label: "deep", minutes: overnight?.deepMin ?? 0 },
    { label: "REM", minutes: overnight?.remMin ?? 0 },
  ].filter((s) => s.minutes > 0);
  const out: NoopHealthInsight[] = [];
  if (sleepMin != null) {
    out.push({
      metric: "latest_sleep",
      fact: `${hm(sleepMin)} of sleep`,
      context: overnight ? `Your WHOOP recorded the latest night from ${clock(overnight.startedAt)} to ${clock(overnight.endedAt)}.` : "Taken from the latest completed daily record.",
    });
  }
  if (stages.length > 0 && overnight) {
    out.push({
      metric: "sleep_stages",
      fact: stages.map((s) => `${formatMinutes(s.minutes)} ${s.label}`).join(", "),
      context: [
        overnight.sessionCount > 1 ? `Combined across ${overnight.sessionCount} sleep sessions.` : "From last night's sleep session.",
        overnight.awakeMin && overnight.awakeMin > 0 ? `${formatMinutes(overnight.awakeMin)} was staged awake within the sleep window.` : null,
      ].filter(Boolean).join(" "),
    });
  }
  if (hrv != null || rhr != null) {
    const readings = [hrv == null ? null : `HRV ${number(hrv)} ms`, rhr == null ? null : `resting heart rate ${number(rhr)} bpm`].filter(Boolean).join(", ");
    out.push({ metric: "overnight_signals", fact: readings.charAt(0).toUpperCase() + readings.slice(1), context: "These are measured overnight signals from the latest sleep record." });
  }
  if (health.battery) {
    out.push({
      // Internal id kept from the WHOOP era; user-facing copy says WHOOP.
      metric: "whoop_battery",
      fact: `WHOOP battery is ${number(health.battery.percentage)}%`,
      context: `${health.battery.charging === true ? "Charging" : health.battery.charging === false ? "On strap" : "Charge state unavailable"}; last observed ${observed(health.battery.observedAt)}.`,
    });
  }
  const visible = [...health.insights];
  for (const insight of out) if (!visible.some((e) => e.metric === insight.metric)) visible.push(insight);
  return visible;
}


export type HealthFieldProps = {
  data: SystemSnapshot;
  /** Re-runs the snapshot load (App's useSnapshot refresh). Retry is hidden without it. */
  onRetry?: () => void;
  /** Overrides the first-load detection (refreshedAt still equals INITIAL_SNAPSHOT's). */
  loading?: boolean;
  /** Opens a route (App's navigate); the Recovery card's link to Settings › Health data (where the strap sync is fixed) and the stale-data sync link. */
  onOpen?: (route: Route) => void;
  /** The tab to open on: the old Workout route (decision 0062) opens Training. */
  initialTab?: "today" | "sleep" | "training" | "body" | "insights";
};

/** 0035: true when Needs you holds the `strap-hr-only` pointer. Read-only; any failure means "no". */
function useStrapHrOnly(enabled: boolean): boolean {
  const [hrOnly, setHrOnly] = useState(false);
  useEffect(() => {
    if (!enabled || !inTauri() || sampleAdaptersEnabled()) return;
    let live = true;
    needsYouList().then((r) => { if (live) setHrOnly(r.some((x) => x.source === "strap" && x.state === "ok" && x.rows.some((p) => p.id === "strap-hr-only"))); }, () => { if (live) setHrOnly(false); });
    return () => { live = false; };
  }, [enabled]);
  return enabled && hrOnly;
}

export function HealthField({ data, onRetry, loading, onOpen, initialTab }: HealthFieldProps) {
  const health = data.noop;
  const isLoading = loading ?? data.refreshedAt === INITIAL_SNAPSHOT.refreshedAt;
  const failed = data.unavailableSources.some((s) => s.command === NOOP_COMMAND);

  if (isLoading) return <FitnessSkeleton />;

  const status = STATUS_BADGE[health.status];
  // "Updated today at 07:30" reads as one fact; "Up to date · Updated 07:30 · 0d old" said it three times (P9.3).
  const dayWord = (age: number | null | undefined) => age === 0 ? "today at " : age === 1 ? "yesterday at " : age != null ? `${age} days ago at ` : "";
  const heroBand = recoveryBand(health.today?.recovery ?? null);
  // design-1202 round 2: Sleep, Body and Insights pass a headline of their own; Today keeps this hero as it was.
  const headerFor = (tabHero?: TabHeadline | null) => (
    <>
      <PageHero title="Fitness"
        statement={tabHero ? tabHero.statement : failed ? "Out of reach" : heroBand ? `${heroBand.word} recovery` : status.text}
        detail={tabHero ? tabHero.detail : failed ? "Health data couldn't be read." : [heroBand && status.tone !== "warning" && status.tone !== "success" ? status.text : null, health.generatedAt ? `Updated ${dayWord(health.dataAgeDays)}${clock(health.generatedAt)}` : health.dataAgeDays != null ? `${health.dataAgeDays}d old` : null, health.deviceId && health.deviceId !== EMPTY_DEVICE_ID ? health.deviceId : null].filter(Boolean).join(" · ") || undefined} />
      <div className="fitness__header-trailing">
        {failed ? <Badge tone="danger">Unavailable</Badge> : heroBand && status.tone === "warning" && <Badge tone="warning">{status.text}</Badge>}
        {failed && onRetry && <Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Retry</Button>}
      </div>
    </>
  );
  const header = headerFor();

  if (failed || health.status === "unavailable" || health.status === "waiting_for_data") {
    return (
      <div className="fitness" data-state={failed ? "error" : "empty"}>
        {header}
        <Card className="fitness__empty" title={failed ? "Health sync is unavailable" : "Waiting for the first health record"} headingLevel={2}>
          <div className="fitness__empty-lead">
            <Inbox className="fitness__empty-icon" aria-hidden="true" />
            <p className="fitness__callout">{failed ? "Amara couldn't read the health store on this Mac. Try again in a moment." : health.message || "Health data is not available yet."}</p>
            {!failed && onRetry && <Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Check again</Button>}
          </div>
          <More label="Readiness">
          <div className="fitness__tiles fitness__tiles--3">
            <StatTile label="Recovery" value={null} />
            <StatTile label="HRV" value={null} unit="ms" />
            <StatTile label="Sleep" value={null} />
          </div>
          <InsetGroup title="Readiness" className="fitness__readiness">
            <ListRow icon={HeartPulse} title="Data access" subtitle="Amara has no daily health record to read yet." accessory={<Badge tone="neutral">Store missing</Badge>} />
            <ListRow icon={Sparkles} title="Morning briefing" subtitle="Amara stays quiet until a fresh sleep session is available." accessory={<Badge tone="neutral">Waiting</Badge>} />
            <ListRow icon={BatteryMedium} title="Battery watch" subtitle={health.battery ? "A current WHOOP reading is available." : "No WHOOP battery reading on this Mac yet."} accessory={<Badge tone="neutral">{health.battery ? `${number(health.battery.percentage)}%` : "No reading"}</Badge>} />
          </InsetGroup>
          </More>
        </Card>
      </div>
    );
  }

  return <FitnessReady health={health} headerFor={headerFor} onOpen={onOpen} initialTab={initialTab} />;
}

/** 0017 → design-1202 round 2 → round 4 (Taisun, Dec 2, picks 1a–6a): Today · Sleep · Training · Body · Insights,
 * plus Mind ↗ (the existing Neuro tab, not a copy). Every feature lives in one place: workouts in Training,
 * vitals in Body › Health monitor, trends and Last 14 days in Insights, the strap's battery in Settings › Health data. */
const FITNESS_TABS = [{ value: "today", label: "Today" }, { value: "sleep", label: "Sleep" }, { value: "training", label: "Training" }, { value: "body", label: "Body" }, { value: "insights", label: "Insights" }, { value: "mind", label: "Mind ↗" }] as const;
export type FitnessTab = (typeof FITNESS_TABS)[number]["value"];
const BODY_SECTIONS = [{ value: "stress", label: "Stress" }, { value: "health", label: "Health monitor" }, { value: "breathe", label: "Breathe" }, { value: "live", label: "Live" }, { value: "day", label: "Day" }] as const;
type BodySection = (typeof BODY_SECTIONS)[number]["value"];
const INSIGHT_SECTIONS = [{ value: "trends", label: "Trends" }, { value: "moves", label: "What moves you" }, { value: "lab", label: "Lab Book" }, { value: "review", label: "Week in review" }] as const;
type InsightSection = (typeof INSIGHT_SECTIONS)[number]["value"];
const TREND_MODES = [{ value: "one", label: "One metric" }, { value: "two", label: "Compare two" }, { value: "all", label: "Every metric" }] as const;
type TrendMode = (typeof TREND_MODES)[number]["value"];

function FitnessReady({ health, headerFor, onOpen, initialTab }: { health: NoopHealthSnapshot; headerFor: (tabHero?: TabHeadline | null) => ReactNode; onOpen?: (route: Route) => void; initialTab?: Exclude<FitnessTab, "mind"> }) {
  const [tab, setTab] = useState<Exclude<FitnessTab, "mind">>(initialTab ?? "today");
  const [training, setTraining] = useState<TrainingSection>("sessions");
  const [body, setBody] = useState<BodySection>("stress");
  const [ins, setIns] = useState<InsightSection>("trends");
  const [mode, setMode] = useState<TrendMode>("one");
  // Today › Your day so far opens the Deep Timeline in place of the tab content (NOOP #575); any tab closes it.
  const [deep, setDeep] = useState(false);
  const pickTab = (t: FitnessTab) => { setDeep(false); if (t === "mind") onOpen?.({ id: "mindbody", view: "neuro" }); else setTab(t); };
  const go: HealthGo = (t, section) => {
    setDeep(false);
    setTab(t);
    if (t === "training" && section) setTraining(section as TrainingSection);
    if (t === "body" && section) setBody(section as BodySection);
    if (t === "insights" && section) setIns(section as InsightSection);
  };
  const today = health.today;
  const nightly = health.status === "waiting_for_nightly_data";
  const overnight = health.latestNight ?? health.latestSleep;
  const sleepMin = overnight?.durationMin ?? today?.totalSleepMin ?? null;
  const hrv = overnight?.avgHrv ?? today?.avgHrv ?? null;
  const rhr = overnight?.restingHr ?? today?.restingHr ?? null;
  const days = health.recentDays;
  const todayDay = today?.day ?? health.latestDay ?? overnight?.day ?? "";
  const recoveryCardModel = recoveryModel({ day: todayDay, recovery: today?.recovery ?? null, hrv, rhr, nightly }, days);
  const hrOnly = useStrapHrOnly(recoveryCardModel.state === "pending");
  const effortCardModel = effortModel({ day: todayDay, effort: today?.strain ?? null, sampleZones: sampleAdaptersEnabled() }, days, clampEffort);
  const pending = "Arrives after the sleep record closes";
  const sleepModel = sleepCardModel({
    day: overnight?.day ?? today?.day ?? "", durationMin: sleepMin, efficiency: overnight?.efficiency ?? today?.efficiency ?? null,
    startedAt: overnight?.startedAt, endedAt: overnight?.endedAt,
    deepMin: overnight?.deepMin ?? today?.deepMin ?? null, remMin: overnight?.remMin ?? today?.remMin ?? null, lightMin: overnight?.lightMin ?? today?.lightMin ?? null, awakeMin: overnight?.awakeMin ?? null,
  }, days);
  const insights = buildInsights(health);
  const section: HeadlineSection = tab === "body" ? body : tab === "insights" ? ins : tab === "training" ? training : null;
  const bodyData = useBodyHeadlineData(tab === "body" ? body : null);
  const tabHero = tabHeadline(tab, section, { day: todayDay, days, today: today ?? null, sleepMin, hrv, rhr, ...bodyData });

  if (deep) {
    return (
      <div className="fitness" data-state={health.status} data-tab="deep-timeline">
        {headerFor({ statement: "Deep Timeline", detail: "Every second of your day, zoomable." })}
        <SegmentedControl label="Fitness section" size="small" value={tab} options={FITNESS_TABS} onChange={pickTab} />
        <DeepTimeline onBack={() => setDeep(false)} />
      </div>
    );
  }

  return (
    <div className="fitness" data-state={health.status} data-tab={tab}>
      {headerFor(tabHero)}
      <SegmentedControl label="Fitness section" size="small" value={tab} options={FITNESS_TABS} onChange={pickTab} />
      {tab === "training" && <SegmentedControl className="hx-sub" label="Training section" size="small" value={training} options={TRAINING_SECTIONS} onChange={setTraining} />}
      {tab === "body" && <SegmentedControl className="hx-sub" label="Body section" size="small" value={body} options={BODY_SECTIONS} onChange={setBody} />}
      {tab === "insights" && <SegmentedControl className="hx-sub" label="Insights section" size="small" value={ins} options={INSIGHT_SECTIONS} onChange={setIns} />}
      {/* Taisun (Dec 2): the Fitness take shows on Today only; the other tabs don't repeat it. */}
      {tab === "sleep" && <HpPage domain="sleep" label="Sleep">
        <SleepScene health={health} beside={<SleepNeedCard />} />
        <ConsistencyCard />
        <SleepDetailPanel days={fitnessDays(health)} />
        <div className="hp-row"><NapsCard /><LucidNights /></div>
        <LucidPracticeCard />
      </HpPage>}
      {tab === "training" && <TrainingPage days={days} section={training} />}
      {tab === "body" && body === "stress" && <HpPage domain="stress" label="Stress"><StressScene onBreathe={() => setBody("breathe")} /><StressPanel /></HpPage>}
      {tab === "body" && body === "health" && <HpPage domain="charge" label="Health monitor"><MonitorScene days={days} /><HealthMonitorPanel /><HrvReadingCard /><RhythmCard /></HpPage>}
      {tab === "body" && body === "breathe" && <BreatheStudio />}
      {tab === "body" && body === "live" && <HpPage domain="charge" label="Live"><LiveConsole onHrv={() => go("body", "health")} /></HpPage>}
      {tab === "body" && body === "day" && <HpPage domain="charge" label="Day"><DayPage today={today ?? null} sleepMin={sleepMin} /></HpPage>}
      {tab === "insights" && ins === "trends" && <HpPage domain="charge" label="Trends">
        <TrendsScene days={days} />
        <LastFourteenDays days={days} />
        <div className="hx-trends-mode"><SegmentedControl label="Trends mode" size="small" value={mode} options={TREND_MODES} onChange={setMode} /></div>
        {mode === "one" && <TrendsExplorer />}
        {mode === "two" && <ComparePanel />}
        {mode === "all" && <ExplorePanel />}
        <HpCard title="What the numbers say" note="From the latest sync">
          {insights.length === 0 ? <p className="hp-empty">Insights appear after tonight&apos;s health sync.</p> : (
            <ul className="hp-list" aria-label="Insights">{insights.map((i) => {
              const Icon = insightIcon(i.metric);
              return <li key={i.metric}><span className="hp-list__icon" aria-hidden="true"><Icon size={15} strokeWidth={1.75} /></span><div className="hp-list__main"><b>{i.fact}</b>{i.context && <span>{i.context}</span>}</div></li>;
            })}</ul>
          )}
        </HpCard>
      </HpPage>}
      {tab === "insights" && ins === "moves" && <HpPage domain="charge" label="What moves you"><JournalPanel /><JournalLogCard /><IntelligenceCard /></HpPage>}
      {tab === "insights" && ins === "lab" && <HpPage domain="charge" label="Lab Book"><LabBookPanel /></HpPage>}
      {tab === "insights" && ins === "review" && <HpPage domain="charge" label="Week in review"><WeekReview /></HpPage>}
      {tab === "today" && <>
      <AmaraTake page="fitness" className="fitness__take" />
      {health.status === "stale" && (
        <p className="fitness__callout" role="note">
          Last health data {health.latestDay ? dayLabel(health.latestDay) : "unknown"}. {onOpen ? <LinkButton small onClick={() => onOpen({ id: "settings", view: "health-data" })} label="Open Settings, Health data, to sync your health data">Sync from Settings › Health data</LinkButton> : <span className="fitness__hint">Sync from Settings › Health data.</span>}
        </p>
      )}

      {/* design-1202 round 4 (Taisun's pick 3b): the Summary cards in the premium look, gauges kept subtle. */}
      <div className="fitness__row fitness__row--today" data-summary="premium">
        <RecoveryCard m={recoveryCardModel} hrOnly={hrOnly} onOpenNote={onOpen ? () => onOpen({ id: "settings", view: "health-data" }) : undefined} />
        <EffortCard m={effortCardModel} max={EFFORT_MAX} />
        <SleepCard model={nightly ? null : sleepModel} pending={nightly ? pending : undefined} />
      </div>

      <TodayRow go={go} onOpenDeep={() => setDeep(true)} />
      </>}
    </div>
  );
}

/** recentDays plus today, ascending and deduped: what the Sleep detail tab lists nights from. */
function fitnessDays(health: NoopHealthSnapshot): NoopDailyMetric[] {
  const byDay = new Map(health.recentDays.map((d) => [d.day, d]));
  if (health.today) byDay.set(health.today.day, health.today);
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

function FitnessSkeleton() {
  return (
    <div className="fitness" data-state="loading" aria-busy="true" aria-label="Loading Fitness">
      <header className="fitness__header"><div className="fitness__heading"><h1>Fitness</h1><span className="fitness__skel fitness__skel--line" /></div></header>
      <div className="fitness__row fitness__row--today">
        {["Recovery", "Effort", "Sleep"].map((t) => (
          <Card key={t} title={t} className="fitness__ring-card"><div className="fitness__ring-body"><span className="fitness__skel fitness__skel--ring" /></div></Card>
        ))}
      </div>
      <div className="fitness__tiles">
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className="fitness__skel fitness__skel--tile" />)}
      </div>
    </div>
  );
}
