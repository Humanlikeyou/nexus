// Round 7 · mock-up 24: Fitness › Training as one page. The latest session is the hero (duration, zones, the
// heart-rate trace and session strain); this week, time in each zone and training load in one row; every session
// in one list; then plans and the library. Log a workout and the lifting CSV import sit in the tab row.
import { CalendarPlus, Dumbbell, FileUp, Watch } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { commands as bound, type HrPoint, type LiftEntry_Serialize } from "../../bindings.gen";
import type { NoopWorkout } from "../../bridge";
import { formatMinutes } from "../../lib/format";
import { loadRatio } from "../../lib/mindBodyDeep";
import { sampleAdaptersEnabled } from "../../lib/sampleAdapters";
import type { NoopDailyMetric } from "../../types";
import { Button, More, SegmentedControl, Sheet } from "../../ui";
import { TrainingView, type EngineSessions } from "../../workout/WorkoutView";
import { liveWorkoutCalls, type WorkoutCalls } from "../../workout/workoutApi";
import { WorkoutHrTrace } from "../MorePages";
import { failureState, loadWorkouts, useLoad, type Load } from "../noopData";
import { ImportButton, WorkoutForm } from "../NoopPages";
import { optimalStrainBand } from "../noopPagesModel";
import { PanelState, SampleTag } from "../PanelState";
import { lastDays, weekday, ZONE_TOKENS } from "../round3Model";
import { SOURCE_LABEL, ZONE_NAMES, sportLabel, unifiedSessions, workoutRows, workoutSummary, type SessionSource, type TrainingRow } from "../workoutsModel";
import { F7Card, Grid, Legend, Line, Pill, Ring, css, fin, jstClock } from "./bits";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const RANGE = [{ value: "7", label: "Week" }, { value: "14", label: "2 weeks" }, { value: "30", label: "Month" }, { value: "90", label: "3 months" }] as const;
type Range = (typeof RANGE)[number]["value"];
type Filter = "all" | SessionSource;
const SOURCE_ICON = { strap: Watch, plan: Dumbbell, import: FileUp } as const;
const tsOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);

async function loadLifts(days: number): Promise<Load<LiftEntry_Serialize[]>> {
  if (sampleAdaptersEnabled()) return { state: "empty" };
  try {
    const since = Date.now() / 1000 - days * 86400;
    const rows = (await bound.noopLiftLog()).filter((r) => r.startTs >= since);
    return rows.length ? { state: "live", value: rows } : { state: "empty" };
  } catch (e) { return { state: failureState(e) }; }
}

function Zones({ zones, thin, label }: { zones: number[]; thin?: boolean; label: string }) {
  return (
    <div className={`f7-stack${thin ? " f7-stack--thin" : ""}`} role="img" aria-label={`${label}: ${zones.map((z, i) => `${ZONE_NAMES[i]} ${formatMinutes(z)}`).join(", ")}`}>
      {zones.map((z, i) => z > 0 && <i key={i} style={css({ "--f": z, "--c": ZONE_TOKENS[i] })} />)}
    </div>
  );
}

export function TrainingR7({ days, today, frame, calls = liveWorkoutCalls }: { days: readonly NoopDailyMetric[]; today: NoopDailyMetric | null; frame: { header: (statement: ReactNode, detail: ReactNode) => ReactNode; nav: (right?: ReactNode) => ReactNode }; calls?: WorkoutCalls }) {
  const [sheet, setSheet] = useState(false);
  const [nonce, setNonce] = useState(0);
  const effort = today?.strain;
  const usual = (() => { const xs = days.filter((d) => d.day < (today?.day ?? "")).map((d) => d.strain).filter(fin).slice(-28); return xs.length >= 7 ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })();
  const band = optimalStrainBand(today?.recovery ?? null);
  const strain = days.filter((d) => d.strain != null).map((d) => ({ day: d.day, value: d.strain as number }));
  const lr = loadRatio(strain, days.length ? days[days.length - 1].day : null);
  const clamp = (v: number) => Math.round(Math.min(100, Math.max(0, v)));
  const statement = fin(effort) ? `Effort ${clamp(effort)} of 100 so far` : "No effort recorded yet today";
  const detail = <>{usual != null && <Pill tone="copper">Usual {clamp(usual)}</Pill>}<span>{[usual != null ? "" : null, band ? `target ${band[0]}–${band[1]} of 21 today` : null, lr ? `training load ${lr.ratio.toFixed(2)}, ${lr.ratio < 0.8 ? "lighter than usual" : lr.ratio > 1.3 ? "heavier than usual" : "close to usual"}` : null].filter((x) => x !== null && x !== "").join(" · ").replace(/^(?=.)/, usual != null ? "· " : "")}</span></>;
  const right = (
    <div className="f7-right">
      <ImportButton kind="lifting" label="Import Hevy / Strong CSV" onDone={() => setNonce((n) => n + 1)} />
      <Button className="f7-btn" size="small" variant="primary" icon={CalendarPlus} onClick={() => setSheet(true)}>Log a workout</Button>
      <Sheet open={sheet} title="Log a workout" onClose={() => setSheet(false)}>
        <WorkoutForm onCancel={() => setSheet(false)} onDone={() => { setSheet(false); setNonce((n) => n + 1); }} />
      </Sheet>
    </div>
  );
  return (
    <>
      {frame.header(statement, detail)}
      {frame.nav(right)}
      <div className="f7-training" key={nonce}>
        <LatestHero />
        <TrainingView calls={calls} section="all" sessions={(e) => <SessionsBlock {...e} days={days} band={band} />} />
      </div>
    </>
  );
}

function LatestHero() {
  const [load] = useLoad(() => loadWorkouts(14), "r3-workouts");
  const list = live(load) ?? [];
  const w: NoopWorkout | null = list.length ? [...list].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] : null;
  const zones = w?.zoneMinutes && w.zoneMinutes.some((z) => z > 0) ? w.zoneMinutes : null;
  return (
    <F7Card tone="copper" hero label="Latest session">
      <div className="f7-trainhero">
        <div className="f7-col">
          <span className="f7-eyebrow" data-tone="copper">{w ? `Latest · ${sportLabel(w.sport)}` : "Workouts"}</span>
          {w && fin(w.durationMin) ? <p className="f7-hug" aria-label={`${Math.round(w.durationMin)} minutes`}>{Math.round(w.durationMin)}<small>min</small></p> : <p className="f7-hug">—</p>}
          <p className="f7-k">{w ? `${new Date(w.startedAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" })} · ${jstClock(tsOf(w.startedAt))}–${jstClock(tsOf(w.endedAt))} JST${fin(w.distanceM) && w.distanceM > 0 ? ` · ${(w.distanceM / 1000).toFixed(1)} km` : ""}` : load.state === "loading" ? "Reading your workouts…" : "Workouts from the last two weeks appear here."}</p>
          {w && <div className="f7-row f7-row--tight">
            {fin(w.avgHr) && <span className="f7-pill">Avg {Math.round(w.avgHr)} bpm</span>}
            {fin(w.maxHr) && <span className="f7-pill">Max {Math.round(w.maxHr)} bpm</span>}
            {fin(w.energyKcal) && <span className="f7-pill">{Math.round(w.energyKcal)} kcal</span>}
          </div>}
          {zones && <><Zones zones={zones} label="Heart-rate zones" /><Legend items={zones.map((z, i) => ({ label: `Z${i + 1}`, color: ZONE_TOKENS[i], value: `${Math.round(z)}m` }))} /></>}
        </div>
        {w ? <HeroTrace w={w} /> : <p className="f7-k">The heart-rate trace appears with your next workout.</p>}
        <div className="f7-col" style={{ alignItems: "center" }}>
          <Ring value={w && fin(w.strain) ? w.strain / 21 : null} color="var(--copper)" label={w && fin(w.strain) ? `Session strain ${w.strain.toFixed(1)} of 21` : "No session strain"}>
            <span className="f7-mid">{w && fin(w.strain) ? w.strain.toFixed(1) : "—"}</span><span className="f7-s">of 21 effort</span>
          </Ring>
          <span className="f7-s">Session strain</span>
        </div>
      </div>
    </F7Card>
  );
}

function HeroTrace({ w }: { w: NoopWorkout }) {
  const a = tsOf(w.startedAt); const b = tsOf(w.endedAt);
  const [load] = useLoad(() => read(() => bound.noopWorkoutHr(a, b), (v: HrPoint[]) => v.filter((p) => p.bpm != null).length < 2), `r3-hr-${a}`);
  const pts = (live(load) ?? []).filter((p): p is { ts: number; bpm: number } => p.bpm != null && p.ts >= a && p.ts <= b);
  if (pts.length < 2) return <div className="f7-col"><span className="f7-s">Heart rate</span><p className="f7-k">{load.state === "loading" ? "Reading heart rate…" : "The strap had no heart rate for this window."}</p></div>;
  const W = 560; const H = 120;
  const lo = Math.min(...pts.map((p) => p.bpm)); const hi = Math.max(...pts.map((p) => p.bpm));
  const step = Math.max(1, Math.floor(pts.length / 160));
  const thin = pts.filter((_, i) => i % step === 0);
  const xy = thin.map((p) => [((p.ts - a) / Math.max(1, b - a)) * W, H - 8 - ((p.bpm - lo) / (hi - lo || 1)) * (H - 20)] as const);
  const d = "M" + xy.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L");
  const avg = pts.reduce((s, p) => s + p.bpm, 0) / pts.length;
  return (
    <div className="f7-col f7-trace">
      <span className="f7-s">Heart rate · colour rises with the zone</span>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Heart rate ${jstClock(a)} to ${jstClock(b)} JST: average ${Math.round(avg)}, lowest ${Math.round(lo)}, highest ${Math.round(hi)} bpm`}>
        <defs><linearGradient id="f7-hr-grad" x1="0" y1="1" x2="0" y2="0">{ZONE_TOKENS.map((c, i) => <stop key={i} offset={i / 4} stopColor={c} />)}</linearGradient></defs>
        <path d={`${d} L${W} ${H} L0 ${H} Z`} fill="url(#f7-hr-grad)" fillOpacity={0.14} />
        <path d={d} fill="none" stroke="url(#f7-hr-grad)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="f7-axis"><span>{jstClock(a)}</span><span>{Math.round(lo)}–{Math.round(hi)} bpm · avg {Math.round(avg)}</span><span>{jstClock(b)}</span></div>
    </div>
  );
}

/** This week, zones and load, then every session (strap, your plans and lifting imports) in one list. */
function SessionsBlock({ plans, links, days, band }: EngineSessions & { days: readonly NoopDailyMetric[]; band: [number, number] | null }) {
  const [range, setRange] = useState<Range>("14");
  const [filter, setFilter] = useState<Filter>("all");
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
  const endDay = days.length ? days[days.length - 1].day : null;
  const week = endDay ? lastDays(endDay, 7).map((d) => ({ d, v: days.find((x) => x.day === d)?.strain ?? null })) : [];
  const top = 100;
  const zoneMax = Math.max(1, ...sum.zoneTotals);
  return (
    <>
      <Grid>
        <F7Card title="This week" span={4} note={band ? "Daily effort · target band shaded" : "Daily effort"}>
          {week.length ? <>
            <div className="f7-weekbars" role="img" aria-label={`Effort by day: ${week.map((x) => `${weekday(x.d)} ${x.v != null ? Math.round(x.v) : "no data"}`).join(", ")}${band ? `; today's target ${band[0]} to ${band[1]} of 21` : ""}`}
              style={band ? css({ "--a": band[0] / 21, "--b": band[1] / 21 }) : undefined}>
              {band && <em />}
              {week.map((x, i) => <span key={x.d} data-last={i === week.length - 1 || undefined} style={css({ "--h": x.v != null ? Math.max(0.04, x.v / top) : 0.02 })} />)}
            </div>
            <div className="f7-axis" style={{ justifyContent: "space-around" }} aria-hidden="true">{week.map((x) => <span key={x.d}>{weekday(x.d)}</span>)}</div>
          </> : <p className="f7-k">Daily effort appears after the first scored day.</p>}
        </F7Card>
        <F7Card title="Time in each zone" span={4} note={sum.withZones ? rangeWord : undefined}>
          {sum.withZones === 0 ? <p className="f7-k">Zones fill in from strap sessions with heart rate.</p> : <>
            {sum.zoneTotals.map((m, i) => (
              <div key={i} className="f7-zrow"><span className="f7-s">{ZONE_NAMES[i]}</span><div className="f7-bar" role="img" aria-label={`${ZONE_NAMES[i]} ${formatMinutes(m)}`}><span style={css({ "--v": m / zoneMax, "--c": ZONE_TOKENS[i] })} /></div><b>{Math.round(m)}m</b></div>
            ))}
            <p className="f7-s">{formatMinutes(sum.zoneTotals[3] + sum.zoneTotals[4])} in zones 4–5.{sum.withZones < sum.sessions ? ` ${sum.sessions - sum.withZones} ${sum.sessions - sum.withZones === 1 ? "session has" : "sessions have"} no zone data and ${sum.sessions - sum.withZones === 1 ? "is" : "are"} left out.` : ""}</p>
          </>}
        </F7Card>
        <F7Card title="Training load" span={4} note="This week vs 4-week usual">
          {!lr ? <p className="f7-k">Training load appears after a week of scored days.</p> : <>
            <div className="f7-row f7-row--tight" style={{ alignItems: "baseline" }}><span className="f7-big">{lr.ratio.toFixed(2)}</span><span className="f7-k">{lr.line}</span></div>
            <div className="f7-load" role="img" aria-label={`Load ratio ${lr.ratio.toFixed(2)}; 1.00 is your usual`}><span style={css({ "--v": Math.min(1, lr.ratio / 2) })} /><i /></div>
            <div className="f7-axis"><span>Lighter</span><span>Usual</span><span>Heavier</span></div>
            {last28.length > 1 && <><Line values={last28} color="var(--copper)" h={34} label="Daily effort, 4 weeks" /><span className="f7-s">Daily effort, 4 weeks</span></>}
          </>}
        </F7Card>
      </Grid>

      <F7Card label="Sessions">
        <div className="f7-hd f7-hd--c">
          <SegmentedControl className="f7-tabs" label="Session source" size="small" value={filter} onChange={setFilter}
            options={[{ value: "all", label: `All ${count("all")}` }, { value: "strap", label: `Strap ${count("strap")}` }, { value: "plan", label: `Your plans ${count("plan")}` }, { value: "import", label: `Imported ${count("import")}` }]} />
          <span className="f7-row">
            {strapLoad.state === "sample" && <SampleTag />}
            <span className="f7-k">{rows.length ? `${rows.length} ${rows.length === 1 ? "session" : "sessions"} · ${formatMinutes(minutes)}${sum.withZones ? ` · ${formatMinutes(sum.zoneTotals[3] + sum.zoneTotals[4])} in zones 4–5` : ""}` : ""}</span>
            <SegmentedControl className="f7-tabs" label="Session range" size="small" value={range} options={RANGE} onChange={setRange} />
          </span>
        </div>
        {shown.length > 0 ? <ul className="f7-list" aria-label="Sessions">{shown.map((r) => <SessionRow key={r.key} r={r} hr={strapLoad.state === "live"} />)}</ul>
          : rows.length > 0 ? <p className="f7-k" role="status">No {SOURCE_LABEL[filter as SessionSource].toLowerCase()} sessions in the last {rangeWord}.</p>
          : <PanelState load={strapLoad.state === "live" || strapLoad.state === "sample" ? { state: "empty" } : strapLoad} what="workouts" emptyHint={`No sessions in the last ${rangeWord}. Workouts your strap detects show up after a sync.`} onRetry={retryStrap} />}
      </F7Card>
    </>
  );
}

function SessionRow({ r, hr }: { r: TrainingRow; hr: boolean }) {
  const Icon = SOURCE_ICON[r.sources[0]];
  return (
    <li className="f7-sess" data-source={r.sources.join(" ")}>
      <div className="f7-li__main">
        <span className="f7-row f7-row--tight"><Icon size={13} strokeWidth={1.75} aria-hidden="true" /><h4 className="f7-li__t" style={{ margin: 0 }}>{r.title}</h4>{r.sources.map((s) => <Pill key={s} tone={s === "import" ? "copper" : s === "plan" ? "violet" : "mint"}>{SOURCE_LABEL[s]}</Pill>)}</span>
        <span className="f7-s">{r.when}{r.facts ? ` · ${r.facts}` : ""}</span>
        {r.link && <span className="f7-s">{r.link}</span>}
        {r.zones && <Zones zones={r.zones} thin label={`${r.title} heart-rate zones`} />}
        {hr && r.startTs != null && r.endTs != null && <More label="Heart rate during this workout"><WorkoutHrTrace startTs={r.startTs} endTs={r.endTs} /></More>}
      </div>
      <div className="f7-sess__nums">
        {r.minutes != null ? <div><b>{Math.round(r.minutes)}</b> min</div> : r.strain == null ? <div>no heart rate</div> : null}
        {r.strain != null && <div><b data-tone="copper">{r.strain.toFixed(1)}</b> effort</div>}
      </div>
    </li>
  );
}
