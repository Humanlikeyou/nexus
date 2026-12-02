/**
 * Fitness › Training (design-1202 round 4, Taisun Dec 2 "why are there two workout pages", pick 1a).
 * One home for every workout: Sessions (strap, your plans and lifting imports in one list, the zones and the
 * training load), Plans (your workouts, Amara's, the builder) and Library. The engine is workout/WorkoutView's.
 */
import { CalendarPlus, Dumbbell, FileUp, Watch } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import { commands as bound, type LiftEntry_Serialize } from "../bindings.gen";
import type { NoopDailyMetric } from "../types";
import { formatMinutes } from "../lib/format";
import { sampleAdaptersEnabled } from "../lib/sampleAdapters";
import { loadRatio } from "../lib/mindBodyDeep";
import { Button, More, SegmentedControl, Sheet } from "../ui";
import { TrainingView, type EngineSessions, type TrainingSection } from "../workout/WorkoutView";
import { liveWorkoutCalls, type WorkoutCalls } from "../workout/workoutApi";
import { WorkoutHrTrace } from "./MorePages";
import { failureState, loadWorkouts, useLoad, type Load } from "./noopData";
import { PanelState, SampleTag } from "./PanelState";
import { WorkoutForm } from "./NoopPages";
import { HpCard, HpPage, Spark, Tube, WorkoutsScene } from "./Round3";
import { ZONE_TOKENS } from "./round3Model";
import { SOURCE_LABEL, ZONE_NAMES, unifiedSessions, workoutRows, workoutSummary, type SessionSource, type TrainingRow } from "./workoutsModel";

const css = (o: Record<string, string | number>) => o as CSSProperties;
const RANGE = [{ value: "7", label: "Week" }, { value: "14", label: "2 weeks" }, { value: "30", label: "Month" }, { value: "90", label: "3 months" }] as const;
type Range = (typeof RANGE)[number]["value"];
type Filter = "all" | SessionSource;
const SOURCE_ICON = { strap: Watch, plan: Dumbbell, import: FileUp } as const;

async function loadLifts(days: number): Promise<Load<LiftEntry_Serialize[]>> {
  if (sampleAdaptersEnabled()) return { state: "empty" };
  try {
    const since = Date.now() / 1000 - days * 86400;
    const rows = (await bound.noopLiftLog()).filter((r) => r.startTs >= since);
    return rows.length ? { state: "live", value: rows } : { state: "empty" };
  } catch (e) { return { state: failureState(e) }; }
}

function ZoneStack({ zones, label }: { zones: number[]; label: string }) {
  return (
    <div className="hp-stack" role="img" aria-label={`${label}: ${zones.map((z, i) => `${ZONE_NAMES[i]} ${formatMinutes(z)}`).join(", ")}`}>
      {zones.map((z, i) => z > 0 && <i key={i} style={css({ "--f": z, "--c": ZONE_TOKENS[i] })} />)}
    </div>
  );
}

function SessionRow({ r, hr }: { r: TrainingRow; hr: boolean }) {
  const Icon = SOURCE_ICON[r.sources[0]];
  return (
    <li className="hp-session" data-source={r.sources.join(" ")}>
      <span className="hp-session__icon" aria-hidden="true"><Icon size={15} strokeWidth={1.75} /></span>
      <div className="hp-session__main">
        <div className="hp-session__title"><h4>{r.title}</h4>{r.sources.map((s) => <span key={s} className="hp-session__src">{SOURCE_LABEL[s]}</span>)}</div>
        <span className="hp-session__when">{r.when}{r.facts ? ` · ${r.facts}` : ""}</span>
        {r.link && <span className="hp-session__link">{r.link}</span>}
        {r.zones && <ZoneStack zones={r.zones} label={`${r.title} heart-rate zones`} />}
        {hr && r.startTs != null && r.endTs != null && <More label="Heart rate during this workout"><WorkoutHrTrace startTs={r.startTs} endTs={r.endTs} /></More>}
      </div>
      <div className="hp-session__nums">
        {r.minutes != null && <span><b>{Math.round(r.minutes)}</b> min</span>}
        {r.strain != null && <span><b>{r.strain.toFixed(1)}</b> effort</span>}
      </div>
    </li>
  );
}

/** Training › Sessions: every session once, newest first, from every source. */
export function TrainingSessions({ plans, links, days }: EngineSessions & { days: readonly NoopDailyMetric[] }) {
  const [range, setRange] = useState<Range>("14");
  const [filter, setFilter] = useState<Filter>("all");
  const [sheet, setSheet] = useState(false);
  const [strapLoad, retryStrap] = useLoad(() => loadWorkouts(Number(range)), `t-workouts-${range}`);
  const [liftLoad] = useLoad(() => loadLifts(Number(range)), `t-lifts-${range}`);
  const strap = useMemo(() => (strapLoad.state === "live" || strapLoad.state === "sample" ? workoutRows(strapLoad.value) : []), [strapLoad]);
  const lifts = useMemo(() => (liftLoad.state === "live" ? liftLoad.value : []), [liftLoad]);
  const [now] = useState(() => Date.now() / 1000);
  const since = now - Number(range) * 86400;
  const rows = useMemo(() => unifiedSessions(strap, plans, links, lifts.map((l) => ({ startTs: l.startTs, endTs: l.endTs, sport: l.sport, source: l.source, sets: l.sets, volumeKg: l.volumeKg }))).filter((r) => r.sources.includes("strap") || r.ts >= since), [strap, plans, links, lifts, since]);
  const shown = filter === "all" ? rows : rows.filter((r) => r.sources.includes(filter));
  const count = (f: Filter) => (f === "all" ? rows.length : rows.filter((r) => r.sources.includes(f)).length);
  const sum = workoutSummary(strap);
  const minutes = rows.reduce((n, r) => n + (r.minutes ?? 0), 0);
  const rangeWord = RANGE.find((r) => r.value === range)?.label.toLowerCase() ?? "";
  const strain = days.filter((d) => d.strain != null).map((d) => ({ day: d.day, value: d.strain as number }));
  const lr = loadRatio(strain, days.length ? days[days.length - 1].day : null);
  const last28 = strain.slice(-28).map((p) => p.value);
  return (
    <>
      <HpCard title="Sessions" label="Sessions" domain="effort" className="hp-sessions-card"
        note={<>{strapLoad.state === "sample" && <SampleTag />}<SegmentedControl label="Session range" size="small" value={range} options={RANGE} onChange={setRange} /></>}>
        <div className="hp-sessions-bar">
          <SegmentedControl label="Session source" size="small" value={filter} onChange={setFilter}
            options={[{ value: "all", label: `All ${count("all")}` }, { value: "strap", label: `Strap ${count("strap")}` }, { value: "plan", label: `Your plans ${count("plan")}` }, { value: "import", label: `Imported ${count("import")}` }]} />
          <span className="hp-sessions-bar__sum">{rows.length ? `${rows.length} ${rows.length === 1 ? "session" : "sessions"} · ${formatMinutes(minutes)}${sum.withZones ? ` · ${formatMinutes(sum.zoneTotals[3] + sum.zoneTotals[4])} in zones 4–5` : ""}` : ""}</span>
        </div>
        {shown.length > 0 ? <ul className="hp-sessions" aria-label="Sessions">{shown.map((r) => <SessionRow key={r.key} r={r} hr={strapLoad.state === "live"} />)}</ul>
          : rows.length > 0 ? <p className="hp-empty hp-empty--row" role="status">No {SOURCE_LABEL[filter as SessionSource].toLowerCase()} sessions in the last {rangeWord}.</p>
          : <PanelState load={strapLoad.state === "live" || strapLoad.state === "sample" ? { state: "empty" } : strapLoad} what="workouts" emptyHint={`No sessions in the last ${rangeWord}. Workouts your strap detects show up after a sync.`} onRetry={retryStrap} />}
        <div className="hp-card-foot">
          <Button size="small" variant="secondary" icon={CalendarPlus} onClick={() => setSheet(true)}>Log a workout</Button>
          <span className="hp-card-foot__note">Hevy, Strong and Liftosaur imports come in from Settings › Health data.</span>
        </div>
      </HpCard>
      <div className="hp-row">
        <HpCard title="Time in each zone" note={sum.withZones ? `${sum.withZones} ${sum.withZones === 1 ? "session" : "sessions"} · ${rangeWord}` : rangeWord} domain="effort">
          {sum.withZones === 0 ? <p className="hp-empty">Zones fill in from strap sessions with heart rate.</p> : <>
            <ZoneStack zones={sum.zoneTotals} label={`Minutes in each heart-rate zone across ${sum.withZones} ${sum.withZones === 1 ? "session" : "sessions"}`} />
            <ul className="hp-legend">{sum.zoneTotals.map((m, i) => <li key={i}><i style={css({ "--c": ZONE_TOKENS[i] })} />{ZONE_NAMES[i]} <b>{formatMinutes(m)}</b></li>)}</ul>
            {sum.withZones < sum.sessions && <p className="hp-empty">{sum.sessions - sum.withZones} {sum.sessions - sum.withZones === 1 ? "session has" : "sessions have"} no zone data and {sum.sessions - sum.withZones === 1 ? "is" : "are"} left out.</p>}
          </>}
        </HpCard>
        <HpCard title="Training load" note="This week against your 4-week usual" domain="effort">
          {!lr ? <p className="hp-empty">Training load appears after a week of scored days.</p> : <>
            <p className="hp-load"><b>{lr.ratio.toFixed(2)}</b><span>{lr.line}</span></p>
            <Tube v={lr.ratio / 2} mark={0.5} color="var(--copper)" label={`Load ratio ${lr.ratio.toFixed(2)}; 1.00 is your usual`} />
            <div className="hp-axis"><span>Lighter</span><span>Usual</span><span>Heavier</span></div>
            {last28.length > 1 && <div className="hp-load__spark"><span className="hp-k">Daily effort, 4 weeks</span><Spark values={last28} color="var(--copper)" w={220} h={34} /></div>}
          </>}
        </HpCard>
      </div>
      <Sheet open={sheet} title="Log a workout" onClose={() => setSheet(false)}>
        <WorkoutForm onCancel={() => setSheet(false)} onDone={() => { setSheet(false); retryStrap(); }} />
      </Sheet>
    </>
  );
}

/** The Training tab body. */
export function TrainingPage({ days, section, calls = liveWorkoutCalls }: { days: NoopDailyMetric[]; section: TrainingSection; calls?: WorkoutCalls }) {
  return (
    <HpPage domain="effort" label="Training">
      {section === "sessions" && <WorkoutsScene days={days} />}
      <TrainingView calls={calls} section={section} sessions={(e) => <TrainingSessions {...e} days={days} />} />
    </HpPage>
  );
}
