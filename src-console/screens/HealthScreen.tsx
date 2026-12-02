import { Activity, BatteryCharging, BatteryLow, BatteryMedium, HeartPulse, Inbox, Moon, RefreshCw, Sparkles, Wind } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { INITIAL_SNAPSHOT } from "../bridge";
import { EMPTY_DEVICE_ID } from "../lib/devices";
import { date, formatMinutes, number } from "../lib/format";
import type { NoopDailyMetric, NoopHealthInsight, NoopHealthSnapshot, SystemSnapshot } from "../types";
import { Badge, Button, Card, InsetGroup, ListRow, Meter, More, PageHero, SegmentedControl, StatTile, type Tone } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import { ChartHeader, TrendChart } from "../ui/charts/TrendChart";
import { LinkButton } from "../adds/Composer";
import { LastFourteenDays } from "./FitnessTrends";
import { calendarDays, deltaWords, usualRange } from "../ui/charts/chartMath";
import { SleepCard } from "./SleepCard";
import { EffortCard, RecoveryCard } from "./FitnessRings";
import { effortModel, recoveryModel } from "./fitnessRingsModel";
import { sampleAdaptersEnabled } from "../lib/sampleAdapters";
import { inTauri, needsYouList } from "../lib/localStores";
import type { Route } from "../app/routes";
import { sleepCardModel } from "./sleepModel";
import { WorkoutsPanel } from "../fitness/WorkoutsPanel";
import { SleepDetailPanel } from "../fitness/SleepDetailPanel";
import { JournalPanel } from "../fitness/JournalPanel";
import { LucidPanel } from "../fitness/LucidPanel";
import { TrendsExplorer } from "../fitness/TrendsExplorer";
import { ComparePanel } from "../fitness/ComparePanel";
import { ExplorePanel, IntelligenceCard, NapForm } from "../fitness/MorePages";
import { AddWorkoutCard, HealthMonitorPanel, JournalLogCard, LabBookPanel, StressPanel } from "../fitness/NoopPages";
import { NapsCard, SleepRows, TodayRow, type HealthGo } from "../fitness/HealthRound2";
import { ConsistencyCard } from "../fitness/SleepRound2Cards";
import { BreatheStudio, HpPage, MonitorScene, SleepScene, StressScene, TrendsScene, WorkoutsScene } from "../fitness/Round3";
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
function fmt(value: number | null | undefined, digits = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : DASH;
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

/** StatTile renders null as a tertiary "—" and hides the unit. */
const nullable = (text: string) => (text === DASH ? null : text);

/** NOOP stores daily strain as "Effort" on its native 0–100 axis (StrainScorer.maxStrain = 100). */
const EFFORT_MAX = 100;
const clampEffort = (v: number) => Math.min(EFFORT_MAX, Math.max(0, v));

type TrendKey = "recovery" | "sleep" | "hrv" | "rhr" | "strain" | "skin" | "resp";
const TRENDS: Record<TrendKey, { label: string; unit: string; digits: number; color: string; pick: (d: NoopDailyMetric) => number | null }> = {
  recovery: { label: "Recovery", unit: "%", digits: 0, color: "var(--data-recovery-high)", pick: (d) => d.recovery },
  sleep: { label: "Sleep", unit: "h", digits: 1, color: "var(--data-sleep)", pick: (d) => (d.totalSleepMin == null ? null : d.totalSleepMin / 60) },
  hrv: { label: "HRV", unit: "ms", digits: 0, color: "var(--data-hrv)", pick: (d) => d.avgHrv },
  rhr: { label: "RHR", unit: "bpm", digits: 0, color: "var(--sys-red)", pick: (d) => d.restingHr },
  strain: { label: "Effort", unit: "", digits: 0, color: "var(--data-strain)", pick: (d) => (d.strain == null ? null : clampEffort(d.strain)) },
  skin: { label: "Skin temp", unit: "°C", digits: 1, color: "var(--sys-orange)", pick: (d) => d.skinTempDevC },
  resp: { label: "Resp", unit: "br/min", digits: 1, color: "var(--sys-teal)", pick: (d) => d.respRateBpm },
};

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

/** Sentence-case status text with a battery glyph (badges are for 1–2 word tags). */
function BatteryStatus({ battery }: { battery: NoopHealthSnapshot["battery"] }) {
  if (!battery) return <span className="fitness__status"><BatteryMedium className="fitness__status-icon" aria-hidden="true" />WHOOP · no reading</span>;
  const state = battery.charging === true ? "Charging" : battery.charging === false ? "On strap" : "Charge state unknown";
  const low = battery.percentage <= 15 && battery.charging !== true;
  const Icon = battery.charging === true ? BatteryCharging : low ? BatteryLow : BatteryMedium;
  return (
    <span className="fitness__status" data-tone={low ? "danger" : undefined} title={`Observed ${observed(battery.observedAt)}`}>
      <Icon className="fitness__status-icon" aria-hidden="true" />WHOOP {number(battery.percentage)}% · {state}
    </span>
  );
}

export type HealthFieldProps = {
  data: SystemSnapshot;
  /** Re-runs the snapshot load (App's useSnapshot refresh). Retry is hidden without it. */
  onRetry?: () => void;
  /** Overrides the first-load detection (refreshedAt still equals INITIAL_SNAPSHOT's). */
  loading?: boolean;
  /** Opens a route (App's navigate); the Recovery card's link to Settings › Devices (where the strap sync is fixed) and the stale-data sync link. */
  onOpen?: (route: Route) => void;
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

export function HealthField({ data, onRetry, loading, onOpen }: HealthFieldProps) {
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
        {/* Decision 0062: the one entry to the Workout engine; the Fitness page itself is unchanged. */}
        {onOpen && <Button variant="secondary" size="small" onClick={() => onOpen({ id: "mindbody", view: "fitness/workout" })}>Workout</Button>}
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

  return <FitnessReady health={health} headerFor={headerFor} onOpen={onOpen} />;
}

/** 0017 → design-1202 round 2 (Taisun approved from the images, Dec 2): NOOP's 15 flat tabs grouped into
 * Today · Sleep · Body · Insights, plus Mind ↗, which opens the existing Neuro tab (not a copy). Today is the
 * Summary exactly as it was, with one new row between the Summary cards and Last 14 days. */
const FITNESS_TABS = [{ value: "today", label: "Today" }, { value: "sleep", label: "Sleep" }, { value: "body", label: "Body" }, { value: "insights", label: "Insights" }, { value: "mind", label: "Mind ↗" }] as const;
type FitnessTab = (typeof FITNESS_TABS)[number]["value"];
const BODY_SECTIONS = [{ value: "workouts", label: "Workouts" }, { value: "stress", label: "Stress" }, { value: "health", label: "Health monitor" }, { value: "breathe", label: "Breathe" }] as const;
type BodySection = (typeof BODY_SECTIONS)[number]["value"];
const INSIGHT_SECTIONS = [{ value: "trends", label: "Trends" }, { value: "moves", label: "What moves you" }, { value: "lab", label: "Lab Book" }] as const;
type InsightSection = (typeof INSIGHT_SECTIONS)[number]["value"];
const TREND_MODES = [{ value: "one", label: "One metric" }, { value: "two", label: "Compare two" }, { value: "all", label: "All metrics" }] as const;
type TrendMode = (typeof TREND_MODES)[number]["value"];

function FitnessReady({ health, headerFor, onOpen }: { health: NoopHealthSnapshot; headerFor: (tabHero?: TabHeadline | null) => ReactNode; onOpen?: (route: Route) => void }) {
  const [tab, setTab] = useState<Exclude<FitnessTab, "mind">>("today");
  const [body, setBody] = useState<BodySection>("workouts");
  const [ins, setIns] = useState<InsightSection>("trends");
  const [mode, setMode] = useState<TrendMode>("one");
  const pickTab = (t: FitnessTab) => { if (t === "mind") onOpen?.({ id: "mindbody", view: "neuro" }); else setTab(t); };
  const go: HealthGo = (t, section) => {
    setTab(t);
    if (t === "body" && section) setBody(section as BodySection);
    if (t === "insights" && section) setIns(section as InsightSection);
  };
  const [metric, setMetric] = useState<TrendKey>("strain");
  const today = health.today;
  const nightly = health.status === "waiting_for_nightly_data";
  const overnight = health.latestNight ?? health.latestSleep;
  const sleepMin = overnight?.durationMin ?? today?.totalSleepMin ?? null;
  const hrv = overnight?.avgHrv ?? today?.avgHrv ?? null;
  const rhr = overnight?.restingHr ?? today?.restingHr ?? null;
  const days = health.recentDays;
  const todayDay = today?.day ?? health.latestDay ?? overnight?.day ?? "";
  // design-1111r B "Horizon": the Sleep tile is left out (the Sleep card is next to it).
  const recoveryCardModel = recoveryModel({ day: todayDay, recovery: today?.recovery ?? null, hrv, rhr, nightly }, days);
  const hrOnly = useStrapHrOnly(recoveryCardModel.state === "pending");
  const effortCardModel = effortModel({ day: todayDay, effort: today?.strain ?? null, sampleZones: sampleAdaptersEnabled() }, days, clampEffort);
  const everNull = (pick: (d: NoopDailyMetric) => number | null) => days.every((d) => pick(d) == null) && (today == null || pick(today) == null);
  const pending = "Arrives after the sleep record closes";
  const sleepModel = sleepCardModel({
    day: overnight?.day ?? today?.day ?? "", durationMin: sleepMin, efficiency: overnight?.efficiency ?? today?.efficiency ?? null,
    startedAt: overnight?.startedAt, endedAt: overnight?.endedAt,
    deepMin: overnight?.deepMin ?? today?.deepMin ?? null, remMin: overnight?.remMin ?? today?.remMin ?? null, lightMin: overnight?.lightMin ?? today?.lightMin ?? null, awakeMin: overnight?.awakeMin ?? null,
  }, days);
  const extraTiles = [
    !everNull((d) => d.spo2Pct) && <StatTile key="spo2" label="SpO₂" value={nullable(fmt(today?.spo2Pct, 1))} unit="%" />,
    !everNull((d) => d.skinTempDevC) && <StatTile key="skin" label="Skin temp" value={nullable(signed(today?.skinTempDevC))} unit="°C vs baseline" />,
    !everNull((d) => d.respRateBpm) && <StatTile key="resp" label="Respiratory" value={nullable(fmt(today?.respRateBpm, 1))} unit="br/min" />,
  ].filter(Boolean);

  // Decision 0057: a stage NOOP didn't report is left out, never drawn as 0 minutes.
  const known = <T extends { value: number | null | undefined }>(xs: T[]) => xs.filter((x): x is T & { value: number } => typeof x.value === "number");
  const stages = known([
    { label: "Deep", value: overnight?.deepMin ?? today?.deepMin, color: "var(--data-sleep-deep)" },
    { label: "REM", value: overnight?.remMin ?? today?.remMin, color: "var(--data-sleep-rem)" },
    { label: "Light", value: overnight?.lightMin ?? today?.lightMin, color: "var(--data-sleep-light)" },
  ]);
  const nightStages = [...stages, ...known([{ label: "Awake", value: overnight?.awakeMin, color: "var(--data-sleep-awake)" }])];

  // design-1110c C11: recovery, HRV, resting HR and sleep are in the "Last 14 days" grid; the rest stay here.
  const trendOptions = (Object.keys(TRENDS) as TrendKey[])
    .filter((k) => !["recovery", "hrv", "rhr", "sleep"].includes(k))
    .filter((k) => !((k === "skin" || k === "resp") && everNull(TRENDS[k].pick)))
    .map((k) => ({ value: k, label: TRENDS[k].label }));
  const trend = TRENDS[metric];
  // Calendar slots from the first to the last day, so a missing day is a gap and x follows real time.
  const span = days.length ? Math.min(90, Math.round((Date.parse(`${days[days.length - 1].day}T00:00:00Z`) - Date.parse(`${days[0].day}T00:00:00Z`)) / 86_400_000) + 1) : 0;
  const slots = calendarDays(days, (d) => d.day, span);
  const series = slots.map(({ item }) => (item ? trend.pick(item) : null));
  const points = series.filter((v): v is number => v != null && Number.isFinite(v));
  const mean = points.length ? points.reduce((a, b) => a + b, 0) / points.length : null;
  const f = (v: number) => `${v.toFixed(trend.digits)}${trend.unit && trend.unit !== "%" ? ` ${trend.unit}` : trend.unit}`;
  const insights = buildInsights(health);
  const section: HeadlineSection = tab === "body" ? body : tab === "insights" ? ins : null;
  const bodyData = useBodyHeadlineData(tab === "body" ? body : null);
  const tabHero = tabHeadline(tab, section, { day: todayDay, days, today: today ?? null, sleepMin, hrv, rhr, ...bodyData });

  return (
    <div className="fitness" data-state={health.status}>
      {headerFor(tabHero)}
      <SegmentedControl label="Fitness section" size="small" value={tab} options={FITNESS_TABS} onChange={pickTab} />
      {tab === "body" && <SegmentedControl className="hx-sub" label="Body section" size="small" value={body} options={BODY_SECTIONS} onChange={setBody} />}
      {tab === "insights" && <SegmentedControl className="hx-sub" label="Insights section" size="small" value={ins} options={INSIGHT_SECTIONS} onChange={setIns} />}
      {/* Taisun (Dec 2): the Fitness take shows on Today only; Sleep, Body and Insights don't repeat it. */}
      {/* design-1202 round 3 (Taisun approved, Dec 2): a premium scene leads each page; the panels under it are unchanged. */}
      {tab === "sleep" && <HpPage domain="sleep" label="Sleep">
        <SleepScene health={health} />
        <SleepDetailPanel days={fitnessDays(health)} extras={false} />
        <SleepRows />
        <ConsistencyCard />
        <div className="hx-row hx-row--g2"><NapsCard><NapForm /></NapsCard><LucidPanel /></div>
      </HpPage>}
      {tab === "body" && body === "workouts" && <HpPage domain="effort" label="Workouts"><WorkoutsScene days={days} /><WorkoutsPanel /><AddWorkoutCard /></HpPage>}
      {tab === "body" && body === "stress" && <HpPage domain="stress" label="Stress"><StressScene onBreathe={() => setBody("breathe")} /><StressPanel /></HpPage>}
      {tab === "body" && body === "health" && <HpPage domain="charge" label="Health monitor"><MonitorScene days={days} /><HealthMonitorPanel /></HpPage>}
      {tab === "body" && body === "breathe" && <BreatheStudio />}
      {tab === "insights" && ins === "trends" && <HpPage domain="charge" label="Trends">
        <TrendsScene days={days} />
        <SegmentedControl label="Trends mode" size="small" value={mode} options={TREND_MODES} onChange={setMode} />
        {mode === "one" && <TrendsExplorer />}
        {mode === "two" && <ComparePanel />}
        {mode === "all" && <ExplorePanel />}
      </HpPage>}
      {tab === "insights" && ins === "moves" && <><JournalPanel /><JournalLogCard /><IntelligenceCard /></>}
      {tab === "insights" && ins === "lab" && <LabBookPanel />}
      {tab === "today" && <>
      <AmaraTake page="fitness" className="fitness__take" />
      {health.status === "stale" && (
        <p className="fitness__callout" role="note">
          Last health data {health.latestDay ? dayLabel(health.latestDay) : "unknown"}. {onOpen ? <LinkButton small onClick={() => onOpen({ id: "settings", view: "devices" })} label="Open Settings, Devices, to sync your health data">Sync from Settings › Devices</LinkButton> : <span className="fitness__hint">Sync from Settings › Devices.</span>}
        </p>
      )}

      <div className="fitness__row fitness__row--today">
        <RecoveryCard m={recoveryCardModel} hrOnly={hrOnly} onOpenNote={onOpen ? () => onOpen({ id: "settings", view: "devices" }) : undefined} />
        <EffortCard m={effortCardModel} max={EFFORT_MAX} />
        <SleepCard model={nightly ? null : sleepModel} pending={nightly ? pending : undefined} />
      </div>

      {/* design-1202 round 2: the one new row, between the Summary cards and Last 14 days (Taisun's pick 2). */}
      <TodayRow go={go} />

      <LastFourteenDays days={days} />

      <More label="Last night, trends and insights">
      <BatteryStatus battery={health.battery} />
      {/* Row 2: only signals not shown elsewhere (RHR/HRV live in Last night); hidden when all are null. */}
      {extraTiles.length > 0 && <div className="fitness__tiles">{extraTiles}</div>}

      {!nightly && overnight && (
        <Card title="Last night" accessory={overnight.sessionCount > 1 ? <Badge tone="info">{overnight.sessionCount} sessions merged</Badge> : undefined}>
          <InsetGroup>
            <ListRow icon={Moon} title={<span className="fitness__num">{clock(overnight.startedAt)} → {clock(overnight.endedAt)}</span>} subtitle={overnight.day} />
          </InsetGroup>
          <Meter className="fitness__night-meter" label="Last night stages" segments={nightStages} format={(v) => formatMinutes(v)} />
          <ul className="fitness__legend" aria-hidden="true">
            {nightStages.map((s) => <li key={s.label}><i style={{ background: s.color }} />{s.label} <span className="fitness__num">{formatMinutes(s.value)}</span></li>)}
          </ul>
          {/* Duration and efficiency already lead the Sleep card; keep the overnight signals only, at Title1. */}
          <div className="fitness__tiles fitness__tiles--2 fitness__tiles--compact">
            <StatTile label="Resting HR" value={nullable(fmt(overnight.restingHr ?? rhr))} unit="bpm" />
            <StatTile label="HRV" value={nullable(fmt(overnight.avgHrv ?? hrv))} unit="ms" />
          </div>
        </Card>
      )}

      {days.length > 0 && (
        <Card title="More trends">
          <SegmentedControl label="Trend metric" size="small" value={metric} options={trendOptions} onChange={setMetric} />
          {points.length < 2
            ? <p className="fitness__pending">Trend appears after 2+ days of data.</p>
            : (
              <figure className="fitness__trend">
                {/* design-1110c C11: the shared header, curve and usual band. */}
                <ChartHeader title={trend.label} value={f(points[points.length - 1])} delta={deltaWords(points[points.length - 1], mean, trend.unit === "%" ? "%" : trend.unit ? ` ${trend.unit}` : "", trend.digits)} usual={`usual ${f(mean as number)}`} />
                <TrendChart
                  values={series.map((v) => (v != null && Number.isFinite(v) ? v : null))}
                  labels={slots.map((d) => d.day.slice(5))}
                  lastLabel={slots[slots.length - 1].day.slice(5)}
                  label={`${trend.label}, last ${slots.length} days: min ${f(Math.min(...points))}, max ${f(Math.max(...points))}, last ${f(points[points.length - 1])}`}
                  format={(v) => v.toFixed(Number.isInteger(v) ? 0 : trend.digits)}
                  unit={trend.unit || undefined}
                  usual={usualRange(series)}
                  height={132}
                />
                <figcaption className="fitness__caption">Mean {f(mean as number)} · Min {f(Math.min(...points))} · Max {f(Math.max(...points))}</figcaption>
              </figure>
            )}
        </Card>
      )}

      {insights.length > 0 && (
        <InsetGroup title="Insights">
          {insights.map((i) => <ListRow key={i.metric} icon={insightIcon(i.metric)} title={i.fact} subtitle={i.context ?? undefined} />)}
        </InsetGroup>
      )}
      {insights.length === 0 && <p className="fitness__pending">Insights appear after tonight&apos;s health sync.</p>}
      </More>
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
