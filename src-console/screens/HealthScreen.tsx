import { Activity, BarChart3, BatteryMedium, Heart, HeartPulse, Inbox, Moon, RefreshCw, Sparkles, Sun, Wind } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { INITIAL_SNAPSHOT } from "../bridge";
import { EMPTY_DEVICE_ID } from "../lib/devices";
import { date, formatMinutes, number } from "../lib/format";
import type { NoopDailyMetric, NoopHealthInsight, NoopHealthSnapshot, SystemSnapshot } from "../types";
import { Badge, Button, Card, InsetGroup, ListRow, More, PageHero, SegmentedControl, StatTile, type Tone } from "../ui";
import { effortModel, recoveryModel } from "./fitnessRingsModel";
import { sampleAdaptersEnabled } from "../lib/sampleAdapters";
import { inTauri, needsYouList } from "../lib/localStores";
import type { Route } from "../app/routes";
import { sleepCardModel } from "./sleepModel";
import type { HealthGo } from "../fitness/HealthRound2";
import { DeepTimeline } from "../fitness/DeepTimeline";
import { StrapSyncIndicator } from "../fitness/StrapSyncIndicator";
import { commands as bound } from "../bindings.gen";
import { LinkButton } from "../adds/Composer";
import { rememberSnapshotDays } from "../fitness/noopData";
import { tabHeadline, useBodyHeadlineData, type HeadlineSection, type TabHeadline } from "../fitness/tabHeadline";
import { Pill } from "../fitness/r7/bits";
import { TodayR7 } from "../fitness/r7/TodayR7";
import { SleepR7 } from "../fitness/r7/SleepR7";
import { TrainingR7 } from "../fitness/r7/TrainingR7";
import { BodyR7, type BodySection } from "../fitness/r7/BodyR7";
import { InsightsR7, type InsightSection } from "../fitness/r7/InsightsR7";
import "../fitness/fitness.css";
import "./HealthScreen.css";
import "../fitness/r7/r7.css";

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
  /** Neuro redesign N2: "fitness/resonance" opens Body › Breathe in Resonance (Find my pace), from Neuro's Biofeedback setup. */
  initialBreathe?: "resonance";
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

export function HealthField({ data, onRetry, loading, onOpen, initialTab, initialBreathe }: HealthFieldProps) {
  const health = data.noop;
  const isLoading = loading ?? data.refreshedAt === INITIAL_SNAPSHOT.refreshedAt;
  const failed = data.unavailableSources.some((s) => s.command === NOOP_COMMAND);

  if (isLoading) return <FitnessSkeleton />;

  const status = STATUS_BADGE[health.status];
  // "Updated today at 07:30" reads as one fact; "Up to date · Updated 07:30 · 0d old" said it three times (P9.3).
  const dayWord = (age: number | null | undefined) => age === 0 ? "today at " : age === 1 ? "yesterday at " : age != null ? `${age} days ago at ` : "";
  const heroBand = recoveryBand(health.today?.recovery ?? null);
  // design-1202 round 2: Sleep, Body and Insights pass a headline of their own; Today keeps this hero as it was.
  const headerFor = (tabHero?: { statement: ReactNode; detail?: ReactNode } | TabHeadline | null, title: ReactNode = "Fitness") => (
    <>
      <PageHero title={title}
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

  return <FitnessReady health={health} headerFor={headerFor} onOpen={onOpen} initialTab={initialBreathe ? "body" : initialTab} initialBreathe={initialBreathe} />;
}

/** Round 7 (mock-ups 22–26, decision 0084, Taisun approved Dec 5): Today · Sleep · Training · Body · Insights, plus
 * no Mind tab (Taisun 2026-12-05: Neuro is its own Mind–Body tab). Body is Stress · Health · Heart · Breathe (Day folded into Today, Live and Rhythm into Heart);
 * Insights is Trends · What moves you · Lab Book (Week in review leads Trends); Training is one page. Every feature kept. */
const FITNESS_TABS = [{ value: "today", label: "Today", icon: Sun }, { value: "sleep", label: "Sleep", icon: Moon }, { value: "training", label: "Training", icon: Activity }, { value: "body", label: "Body", icon: Heart }, { value: "insights", label: "Insights", icon: BarChart3 }] as const;
export type FitnessTab = (typeof FITNESS_TABS)[number]["value"];
const BODY_SECTIONS = [{ value: "stress", label: "Stress" }, { value: "health", label: "Health" }, { value: "heart", label: "Heart" }, { value: "breathe", label: "Breathe" }] as const;
const INSIGHT_SECTIONS = [{ value: "trends", label: "Trends" }, { value: "moves", label: "What moves you" }, { value: "lab", label: "Lab Book" }] as const;
/** Older section names (Round 4 links, Needs you) land on their Round 7 home. */
const BODY_ALIAS: Record<string, BodySection> = { stress: "stress", health: "health", heart: "heart", live: "heart", breathe: "breathe" };
const INSIGHT_ALIAS: Record<string, InsightSection> = { trends: "trends", review: "trends", moves: "moves", lab: "lab" };

/** "A · b · c" → the first part as a pill, the rest as one line. */
function pillDetail(detail: string | undefined, tone?: "mint" | "copper" | "violet") {
  if (!detail) return undefined;
  const [first, ...rest] = detail.replace(/\.$/, "").split(" · ");
  return <><Pill tone={tone}>{first}</Pill>{rest.length > 0 && <span>· {rest.join(" · ")}</span>}</>;
}

function FitnessReady({ health, headerFor, onOpen, initialTab, initialBreathe }: { initialBreathe?: "resonance"; health: NoopHealthSnapshot; headerFor: (tabHero?: { statement: ReactNode; detail?: ReactNode } | null, title?: ReactNode) => ReactNode; onOpen?: (route: Route) => void; initialTab?: FitnessTab }) {
  const [tab, setTab] = useState<FitnessTab>(initialTab ?? "today");
  const [body, setBody] = useState<BodySection>(initialBreathe ? "breathe" : "stress");
  const [ins, setIns] = useState<InsightSection>("trends");
  // Today › Your day so far opens the Deep Timeline in place of the tab content (NOOP #575); any tab closes it.
  const [deep, setDeep] = useState(false);
  const pickTab = (t: FitnessTab) => { setDeep(false); setTab(t); };
  const go: HealthGo = (t, section) => {
    setDeep(false);
    if (t === "body" && section === "day") { setTab("today"); return; }
    setTab(t);
    if (t === "body" && section) setBody(BODY_ALIAS[section] ?? "stress");
    if (t === "insights" && section) setIns(INSIGHT_ALIAS[section] ?? "trends");
  };
  const today = health.today;
  const nightly = health.status === "waiting_for_nightly_data";
  const overnight = health.latestNight ?? health.latestSleep;
  const sleepMin = overnight?.durationMin ?? today?.totalSleepMin ?? null;
  const hrv = overnight?.avgHrv ?? today?.avgHrv ?? null;
  const rhr = overnight?.restingHr ?? today?.restingHr ?? null;
  const days = health.recentDays;
  const allDays = fitnessDays(health);
  rememberSnapshotDays(allDays);
  const todayDay = today?.day ?? health.latestDay ?? overnight?.day ?? "";
  const recoveryCardModel = recoveryModel({ day: todayDay, recovery: today?.recovery ?? null, hrv, rhr, nightly }, days);
  const hrOnly = useStrapHrOnly(recoveryCardModel.state === "pending");
  const effortCardModel = effortModel({ day: todayDay, effort: today?.strain ?? null, sampleZones: sampleAdaptersEnabled() }, days, clampEffort);
  const sleepModel = sleepCardModel({
    day: overnight?.day ?? today?.day ?? "", durationMin: sleepMin, efficiency: overnight?.efficiency ?? today?.efficiency ?? null,
    startedAt: overnight?.startedAt, endedAt: overnight?.endedAt,
    deepMin: overnight?.deepMin ?? today?.deepMin ?? null, remMin: overnight?.remMin ?? today?.remMin ?? null, lightMin: overnight?.lightMin ?? today?.lightMin ?? null, awakeMin: overnight?.awakeMin ?? null,
  }, days);
  const insights = buildInsights(health);
  const section: HeadlineSection = tab === "body" ? (body === "heart" ? "live" : body) : tab === "insights" ? (ins === "trends" ? "trends" : ins) : null;
  const bodyData = useBodyHeadlineData(tab === "body" ? section : null);
  const tabHero = tabHeadline(tab, section, { day: todayDay, days, today: today ?? null, sleepMin, hrv, rhr, ...bodyData });
  const openHealthData = onOpen ? () => onOpen({ id: "settings", view: "health-data" }) : undefined;
  const tabs = <SegmentedControl className="f7-ftabs" label="Fitness section" value={tab} options={FITNESS_TABS} onChange={pickTab} />;
  // One header and one tab bar for every tab (the bar never remounts, so focus stays on it); each tab fills the
  // header and the right side of the tab row through these two slots.
  const [headEl, setHeadEl] = useState<HTMLDivElement | null>(null);
  const [navEl, setNavEl] = useState<HTMLDivElement | null>(null);
  const frame = {
    header: (statement: ReactNode, detail: ReactNode) => (headEl ? createPortal(headerFor({ statement, detail }), headEl) : null),
    nav: (right?: ReactNode) => (right && navEl ? createPortal(right, navEl) : null),
  };
  const shell = (content: ReactNode, dataTab: string) => (
    <div className="fitness f7" data-state={health.status} data-tab={dataTab}>
      <div className="f7-head" ref={setHeadEl} />
      <div className="f7-nav">{tabs}<div className="f7-navend"><StrapSyncIndicator onOpen={openHealthData} /><div className="f7-navslot" ref={setNavEl} /></div></div>
      <ImportNotice onOpen={openHealthData} />
      {content}
    </div>
  );

  if (deep) {
    return shell(<>
      {frame.header("Deep Timeline", "Every second of your day, zoomable.")}
      <DeepTimeline onBack={() => setDeep(false)} />
    </>, "deep-timeline");
  }

  const bodyDetail = pillDetail(tabHero?.detail, body === "health" ? "mint" : "copper");

  return shell(<>
      {tab === "today" && <TodayR7 health={health} days={days} recovery={recoveryCardModel} effort={effortCardModel} sleep={nightly ? null : sleepModel} sleepPending={nightly ? "Arrives after the sleep record closes" : null}
        hrOnly={hrOnly} go={go} onOpenDeep={() => setDeep(true)} onOpenHealthData={openHealthData} frame={frame} />}
      {tab === "sleep" && <SleepR7 health={health} days={allDays} frame={frame} />}
      {tab === "training" && <TrainingR7 days={days} today={today ?? null} frame={frame} />}
      {tab === "body" && <BodyR7 section={body} breatheMode={initialBreathe} days={days} onBreathe={() => setBody("breathe")} onOpenHealthData={openHealthData} frame={frame}
        statement={tabHero?.statement ?? "Body"} detail={bodyDetail}
        right={<SegmentedControl className="f7-sub" label="Body section" size="small" value={body} options={BODY_SECTIONS} onChange={setBody} />} />}
      {tab === "insights" && <InsightsR7 section={ins} days={days} insights={insights} insightIcon={insightIcon} frame={frame}
        statement={tabHero?.statement ?? "Insights"} detail={pillDetail(tabHero?.detail, "mint")}
        right={<SegmentedControl className="f7-sub" label="Insights section" size="small" value={ins} options={INSIGHT_SECTIONS} onChange={setIns} />} />}
  </>, tab);
}

/** Round 7 fix: several Fitness cards (stress, the illness watch and health monitor, sleep extras and body clock,
 * heart-rate traces, Lab Book and the lift log, Intelligence) read Amara's own copy of NOOP's history, which is made
 * by "Import all history" in Settings › Health data (approval-gated, Taisun's click). Until it exists, say so once. */
function ImportNotice({ onOpen }: { onOpen?: () => void }) {
  const [state, setState] = useState<"unknown" | "missing" | "ok">("unknown");
  useEffect(() => {
    if (!inTauri() || sampleAdaptersEnabled()) return;
    let live = true;
    void Promise.resolve().then(() => bound.noopImportLast()).then((r) => { if (live) setState(r ? "ok" : "missing"); }, () => undefined);
    return () => { live = false; };
  }, []);
  if (state !== "missing") return null;
  return (
    <p className="f7-quiet" role="note">
      <Pill tone="copper">Import needed</Pill>
      Stress, the illness watch, health monitor, naps and body clock, heart-rate traces, Lab Book, the lift log and Intelligence read Amara&apos;s own copy of your NOOP history, which isn&apos;t imported yet.
      {onOpen ? <LinkButton small onClick={onOpen} label="Open Settings, Health data, to import NOOP history">Import in Settings › Health data ›</LinkButton> : " Import it in Settings › Health data."}
    </p>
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
