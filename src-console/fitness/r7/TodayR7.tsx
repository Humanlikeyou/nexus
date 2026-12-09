// Round 7 · mock-up 22: Fitness › Today. Amara's take stays exactly as it is (same component, same place).
// One hero for Recovery, Effort and Sleep with the five vitals under it; Your day so far beside Needs you;
// water and caffeine; one line each from the other tabs. Quick log sits in the tab row.
import { Coffee, Droplet, NotebookPen, Plus } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { commands as bound } from "../../bindings.gen";
import type { IntakeEntry_Serialize, SleepDebtReport_Serialize, WhoopSyncStatus_Serialize } from "../../bindings.gen";
import { AmaraTake } from "../../amaraTake/AmaraTakeCard";
import { LinkButton } from "../../adds/Composer";
import { friendlyError } from "../../lib/friendlyError";
import type { NoopDailyMetric, NoopHealthSnapshot } from "../../types";
import { Button, Sheet } from "../../ui";
import type { EffortModel, RecoveryModel } from "../../screens/fitnessRingsModel";
import { usualOf } from "../../screens/fitnessRingsModel";
import type { SleepCardModel } from "../../screens/sleepModel";
import { HR_ONLY_REASON } from "../../screens/FitnessRings";
import { useAlertExtra, jstClock as jstNow } from "../alertInputs";
import type { HealthGo } from "../HealthRound2";
import { dayLanes } from "../HealthRound2";
import { useNotifPrefs } from "../MorePages";
import { failureState, loadHypnogram, loadWorkouts, useLoad, type Load } from "../noopData";
import { WorkoutForm } from "../NoopPages";
import { PanelState } from "../PanelState";
import { BAND_WORD, effortToStrain21, hourLabel, illnessModel, inAppAlerts, intakeToday, jstDay, optimalStrainBand, stressModel, type StressView } from "../noopPagesModel";
import { rangeBar, usualBand } from "../round3Model";
import { F7Card, Grid, Line, Pill, RangeDot, Ring, Tile, fin, hm, jstClock } from "./bits";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const loadStress = () => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; });
const loadIllness = () => read(async () => { const m = illnessModel(await bound.whoopIllness()); if (!m) throw new Error("unreadable illness"); return m; });

const WATER_GOAL = 2000; // NOOP's default daily water goal (ml)
const CAFFEINE_LIMIT = 400; // mg, the common daily upper limit for adults

/** The day's intake log, shared by the tab row's quick log and the Water and caffeine card. */
export function useIntake() {
  const [rows, setRows] = useState<IntakeEntry_Serialize[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void Promise.resolve().then(() => bound.noopIntakeLog()).then((r) => setRows((cur) => (cur.length ? cur : r)), () => undefined); }, []);
  const add = (kind: "water" | "caffeine", amount: number) => void bound.noopIntakeAdd(kind, amount).then((r) => { setRows(r); setErr(null); }, (e) => setErr(friendlyError(e, "Couldn't save that. Try again in a moment.", "intake")));
  return { rows, err, add };
}
export type Intake = ReturnType<typeof useIntake>;

/** Water, coffee, journal and a workout, one click each, in the tab row. */
export function QuickLogRow({ intake, go }: { intake: Intake; go: HealthGo }) {
  const [sheet, setSheet] = useState(false);
  return (
    <div className="f7-right" role="group" aria-label="Quick log">
      <span className="f7-k">Quick log</span>
      <Button className="f7-btn" size="small" variant="secondary" icon={Droplet} onClick={() => intake.add("water", 250)} aria-label="Log 250 ml of water">Water</Button>
      <Button className="f7-btn" size="small" variant="secondary" icon={Coffee} onClick={() => intake.add("caffeine", 80)} aria-label="Log a coffee, 80 mg caffeine">Coffee</Button>
      <Button className="f7-btn" size="small" variant="secondary" icon={NotebookPen} onClick={() => go("insights", "moves")}>Journal</Button>
      <Button className="f7-btn" size="small" variant="primary" icon={Plus} onClick={() => setSheet(true)}>Workout</Button>
      <Sheet open={sheet} title="Log a workout" onClose={() => setSheet(false)}>
        <WorkoutForm onCancel={() => setSheet(false)} onDone={() => setSheet(false)} />
      </Sheet>
    </div>
  );
}

/** `abs`: the absolute reading shown big when the vital is a change (skin temperature: °C on the wrist, then ± vs baseline). */
type VitalDef = { k: string; label: string; unit: string; digits: number; pick: (d: NoopDailyMetric) => number | null; signed?: boolean; abs?: (d: NoopDailyMetric) => number | null | undefined };
const VITALS: VitalDef[] = [
  { k: "rhr", label: "Resting HR", unit: "bpm", digits: 0, pick: (d) => d.restingHr },
  { k: "hrv", label: "HRV", unit: "ms", digits: 0, pick: (d) => d.avgHrv },
  { k: "resp", label: "Respiratory", unit: "br/min", digits: 1, pick: (d) => d.respRateBpm },
  { k: "spo2", label: "Blood oxygen", unit: "%", digits: 1, pick: (d) => d.spo2Pct },
  { k: "skin", label: "Skin temp", unit: "°C", digits: 1, pick: (d) => d.skinTempDevC, signed: true, abs: (d) => d.skinTempC },
];

function Vital({ v, days, day, value, abs }: { v: VitalDef; days: readonly NoopDailyMetric[]; day: string; value: number | null; abs?: number | null }) {
  const series = days.filter((d) => d.day < day).map(v.pick).filter(fin).slice(-30);
  const band = usualBand(series);
  const bar = band && fin(value) ? rangeBar(value, band, series) : null;
  const usual = usualOf(days, day, v.pick).usual;
  const shown = fin(value) ? `${v.signed && value > 0 ? "+" : ""}${value.toFixed(v.digits)}` : "—";
  const delta = fin(value) && usual != null ? value - usual : null;
  const near = delta == null || Math.abs(delta) < (v.digits ? 0.5 : 2);
  const note = v.k === "skin" ? (fin(value) ? `${shown} ${v.unit} vs baseline` : "vs baseline") : !fin(value) ? "No reading" : usual == null ? "Usual after 7 days" : near ? `≈ usual${v.digits ? "" : ` ${Math.round(usual)}`}` : `${delta! > 0 ? "▲" : "▼"} ${Math.abs(delta!).toFixed(v.digits)} vs ${usual.toFixed(v.digits)}`;
  const good = v.k === "rhr" ? (delta ?? 0) < 0 : (delta ?? 0) > 0;
  return (
    <Tile k={v.label} v={fin(abs) ? abs.toFixed(1) : shown} unit={v.unit} note={note} noteTone={!near && v.k === "hrv" ? (good ? "up" : "down") : undefined}>
      {bar ? <RangeDot a={bar.a} b={bar.b} x={bar.x} off={bar.above || bar.below} label={`${v.label} ${shown} ${v.unit}; usual ${band![0].toFixed(v.digits)} to ${band![1].toFixed(v.digits)}${bar.above ? ", above usual" : bar.below ? ", below usual" : ", within usual"}`} />
        : <div className="f7-range" aria-hidden="true" />}
    </Tile>
  );
}

const r0 = (x: number) => Math.round(x);

export function TodayR7({ health, days, recovery, effort, sleep, hrOnly, sleepPending, go, onOpenDeep, onOpenHealthData, frame }: {
  health: NoopHealthSnapshot; days: readonly NoopDailyMetric[]; recovery: RecoveryModel; effort: EffortModel; sleep: SleepCardModel | null; hrOnly: boolean; sleepPending: string | null;
  go: HealthGo; onOpenDeep: () => void; onOpenHealthData?: () => void; frame: { header: (statement: ReactNode, detail: ReactNode) => ReactNode; nav: (right?: ReactNode) => ReactNode };
}) {
  const intake = useIntake();
  const [debt] = useLoad(() => read(() => bound.whoopSleepDebt(), (r: SleepDebtReport_Serialize) => !r.ok), "r7-debt");
  const [sync] = useLoad(() => read(() => bound.whoopSyncStatus()), "r7-sync");
  const need = live(debt)?.needMin ?? null;
  const st: WhoopSyncStatus_Serialize | null = live(sync);
  const today = health.today;
  const night = health.latestNight ?? health.latestSleep;
  const todayKey = today?.day ?? health.latestDay ?? night?.day ?? "";
  const band = fin(recovery.value) ? optimalStrainBand(recovery.value) : null;
  const s21 = fin(effort.value) ? Math.round(effortToStrain21(Math.min(100, Math.max(0, effort.value))) * 10) / 10 : null;
  const against = band && s21 != null ? (s21 < band[0] ? "Below target" : s21 > band[1] ? "Above target" : "In target") : null;
  const dur = sleep?.durationMin ?? null;
  const pctNeed = dur != null && need ? Math.round((dur / need) * 100) : null;

  const word = recovery.band;
  const statement = word ? `${word} recovery${word === "High" ? ", room to push" : word === "Medium" ? ", a steady day" : ", go easy"}` : health.status === "waiting_for_nightly_data" ? "Syncing overnight" : "Recovery not scored yet";
  const age = health.dataAgeDays;
  const dayWord = age === 0 ? "today at " : age === 1 ? "yesterday at " : age != null ? `${age} days ago at ` : "";
  const updated = health.generatedAt ? `Updated ${dayWord}${jstClock(Date.parse(health.generatedAt) / 1000)}` : "Not updated yet";
  const detailLine = [fin(effort.value) ? `effort ${r0(effort.value)} so far${band ? `, target ${band[0]}–${band[1]} of 21` : ""}` : null, pctNeed != null ? `sleep ${pctNeed}% of need` : null].filter(Boolean).join(" · ");
  const detail = <><Pill tone={health.status === "stale" ? "copper" : "mint"}>{updated}</Pill>{detailLine && <span>· {detailLine}</span>}</>;

  const vitalsDay = night?.day ?? todayKey;
  const vitalAbs = (v: VitalDef): number | null => {
    const row = today && v.abs ? v.abs(today) : null;
    return fin(row) ? row : [...days].reverse().map((d) => v.abs?.(d)).find(fin) ?? null;
  };
  const vitalValue = (v: VitalDef): number | null => {
    if (v.k === "rhr") return night?.restingHr ?? today?.restingHr ?? null;
    if (v.k === "hrv") return night?.avgHrv ?? today?.avgHrv ?? null;
    const row = today ? v.pick(today) : null;
    return fin(row) ? row : [...days].reverse().map(v.pick).find(fin) ?? null;
  };

  return (
    <>
      {frame.header(statement, detail)}
      {frame.nav(<QuickLogRow intake={intake} go={go} />)}
      <AmaraTake page="fitness" className="fitness__take" />
      {health.status === "stale" && (
        <p className="f7-quiet" role="note">Last health data {health.latestDay ? new Date(`${health.latestDay}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "unknown"}. {onOpenHealthData ? <LinkButton small onClick={onOpenHealthData} label="Open Settings, Health data, to sync your health data">Sync from Settings › Health data</LinkButton> : "Sync from Settings › Health data."}</p>
      )}

      <F7Card tone="glow" hero label="Today's scores" className="f7-scorecard" summary>
        <div className="f7-hd f7-hd--c">
          <span className="f7-eyebrow">Today · {todayKey ? new Date(`${todayKey}T12:00:00+09:00`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "Asia/Tokyo" }) : "—"}</span>
          <span className="f7-row f7-row--tight">
            <Pill>{health.generatedAt ? `Scored ${jstClock(Date.parse(health.generatedAt) / 1000)} · NOOP engine, on this Mac` : "NOOP engine, on this Mac"}</Pill>
            {fin(st?.batteryPct) && <span className="f7-pill">Strap {Math.round(st!.batteryPct!)}%</span>}
          </span>
        </div>
        <div className="f7-scores">
          <section className="f7-score" aria-label="Recovery">
            <Ring meter={fin(recovery.value) ? { name: "Recovery", now: r0(recovery.value), max: 100, text: `${r0(recovery.value)}%${word ? `, ${word}` : ""}` } : null} value={fin(recovery.value) ? recovery.value / 100 : null} color="var(--accent)" label={fin(recovery.value) ? `Recovery ${r0(recovery.value)}%${word ? `, ${word}` : ""}` : "Recovery not scored yet"}>
              <span className="f7-score__v">{fin(recovery.value) ? <>{r0(recovery.value)}<small>%</small></> : "…"}</span><span className="f7-s">Recovery</span>
            </Ring>
            <div className="f7-score__side">
              {fin(recovery.value) ? <>
                {word && <Pill tone={word === "Low" ? "low" : word === "Medium" ? "copper" : "mint"}>{word}</Pill>}
                {recovery.usual != null && <span className="f7-k" data-tone={recovery.value - recovery.usual >= 0 ? "up" : "down"}>{recovery.value - recovery.usual >= 0 ? "▲" : "▼"} {Math.abs(r0(recovery.value - recovery.usual))} vs usual {r0(recovery.usual)}%</span>}
                {recovery.takeaway && <span className="f7-s">{recovery.takeaway.replace(/^(Above|Below|Close to) your usual, /, "").replace(/^\w/, (c) => c.toUpperCase())}</span>}
              </> : <><span className="f7-s">{hrOnly ? HR_ONLY_REASON : "Arrives after the sleep record closes"}</span>{hrOnly && onOpenHealthData && <LinkButton onClick={onOpenHealthData} label="Open Settings, Health data, to check the strap sync">Check the strap sync ›</LinkButton>}</>}
              <Line values={recovery.week.map((w) => w.value)} usual={recovery.usual} color="var(--accent)" label={`Recovery, last ${recovery.week.length} days`} />
              <span className="f7-s">Last 7 days · usual dashed</span>
            </div>
          </section>
          <section className="f7-score" aria-label="Effort">
            <Ring meter={fin(effort.value) ? { name: "Effort", now: r0(effort.value), max: 100, text: `${r0(effort.value)} of 100` } : null} value={fin(effort.value) ? effort.value / 100 : null} color="var(--copper)" band={band ? [band[0] / 21, band[1] / 21] : null}
              label={fin(effort.value) ? `Effort ${r0(effort.value)} of 100${band ? `; today's target ${band[0]} to ${band[1]} of 21` : ""}` : "No Effort score for today yet"}>
              <span className="f7-score__v">{fin(effort.value) ? <>{r0(effort.value)}<small>/100</small></> : "…"}</span><span className="f7-s">Effort</span>
            </Ring>
            <div className="f7-score__side">
              {against && <Pill tone="copper">{against}</Pill>}
              {fin(effort.value) && effort.usual != null && <span className="f7-k">{effort.value - effort.usual >= 0 ? "▲" : "▼"} {Math.abs(r0(effort.value - effort.usual))} vs usual {r0(effort.usual)}</span>}
              <span className="f7-s">{band ? `Target from recovery: ${band[0]}–${band[1]} of 21.${s21 != null ? ` Day strain ${s21.toFixed(1)}.` : ""}` : fin(effort.value) ? "The target band comes with today's recovery." : "No Effort score for today yet."}</span>
              <Line values={effort.week.map((w) => w.value)} usual={effort.usual} color="var(--copper)" label={`Effort, last ${effort.week.length} days`} />
              <span className="f7-s">{band ? "Outer arc = today's target band" : "Last 7 days · usual dashed"}</span>
            </div>
          </section>
          <section className="f7-score" aria-label="Sleep">
            <Ring value={dur != null ? (need ? dur / need : 1) : null} color="var(--data-sleep)" label={dur != null ? `Slept ${hm(dur)}${pctNeed != null ? `, ${pctNeed}% of need` : ""}` : "No sleep record yet"}>
              <span className="f7-score__v">{dur != null ? <>{Math.floor(dur / 60)}<small>h</small>{String(Math.round(dur % 60)).padStart(2, "0")}<small>m</small></> : "…"}</span>
              <span className="f7-s">{pctNeed != null ? `${pctNeed}% of need` : "Sleep"}</span>
            </Ring>
            <div className="f7-score__side">
              {sleep && dur != null ? <>
                {sleep.usualMin != null && <Pill tone="violet">{Math.abs(dur - sleep.usualMin) <= 30 ? "≈ your usual" : dur > sleep.usualMin ? "Longer than usual" : "Shorter than usual"}</Pill>}
                {sleep.bed && sleep.wake && <span className="f7-k">Bed {sleep.bed} → {sleep.wake}</span>}
                <span className="f7-s">{[sleep.efficiencyPct != null ? `Efficiency ${r0(sleep.efficiencyPct)}%` : null, sleep.stages.find((x) => x.key === "awake")?.minutes ? `${r0(sleep.stages.find((x) => x.key === "awake")!.minutes)} min awake` : null].filter(Boolean).join(" · ")}</span>
              </> : <span className="f7-s">{sleepPending ?? "Last night shows here once it syncs."}</span>}
              <Line values={sleep?.week.map((w) => (w.minutes != null ? w.minutes / 60 : null)) ?? []} usual={sleep?.usualMin != null ? sleep.usualMin / 60 : null} color="var(--data-sleep)" label="Sleep, last 7 nights" />
              <span className="f7-s">Last 7 nights</span>
            </div>
          </section>
        </div>
        <div className="f7-vitals">{VITALS.map((v) => <Vital key={v.k} v={v} days={days} day={vitalsDay} value={vitalValue(v)} abs={v.abs ? vitalAbs(v) : undefined} />)}</div>
      </F7Card>

      <Grid>
        <DayCard onOpenDeep={onOpenDeep} />
        <NeedsYou go={go} />
      </Grid>

      <Grid>
        <WaterCaffeine intake={intake} />
        <Elsewhere go={go} days={days} />
      </Grid>
    </>
  );
}

const jstMidnight = (now: Date) => Math.floor(Date.parse(`${jstDay(now)}T00:00:00+09:00`) / 1000);
const STAGE_VAR: Record<string, string> = { deep: "var(--data-sleep-deep)", rem: "var(--data-sleep)", light: "var(--data-sleep-light)", awake: "var(--data-sleep-awake)" };
const BAND_VAR = { calm: "var(--accent)", some: "var(--copper)", high: "var(--tone-danger)" } as const;

/** Your day so far: last night's stages, workouts, stress and heart rate on one 24-hour line (same reads as Round 2). */
function DayCard({ onOpenDeep, now = new Date() }: { onOpenDeep: () => void; now?: Date }) {
  const start = jstMidnight(now);
  const nowTs = Math.floor(now.getTime() / 1000);
  const [hyp] = useLoad(() => loadHypnogram(), "r2-hypno");
  const [wk] = useLoad(() => loadWorkouts(2), "r2-workouts");
  const [st] = useLoad(loadStress, "r2-stress");
  const [hr] = useLoad(() => read(() => bound.noopWorkoutHr(start, Math.max(start + 60, nowTs))), `r2-hr-${start}`);
  const lanes = dayLanes(start, nowTs, live(hyp), live(wk) ?? [], live(st), live(hr) ?? []);
  const nothing = lanes.sleep.length + lanes.activity.length + lanes.stress.length + lanes.hr.length === 0;
  const loading = [hyp, wk, st, hr].some((l) => l.state === "loading");
  const s: StressView | null = live(st);
  const peak = s?.peak?.level != null ? s.peak : null;
  const workout = (live(wk) ?? []).filter((w) => Date.parse(w.endedAt) / 1000 >= start).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
  const marker = <b className="f7-now" style={{ left: `${lanes.now}%` }} aria-hidden="true" />;
  const hrPath = lanes.hr.length > 1 ? "M" + lanes.hr.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" L") : null;
  return (
    <F7Card title="Your day so far" span={8} note={<Button className="f7-btn" size="small" variant="secondary" onClick={onOpenDeep}>Open Deep Timeline ›</Button>}>
      {nothing ? <PanelState load={loading ? { state: "loading" } : { state: "empty" }} what="today's timeline" emptyHint="Your day fills in here as the strap records sleep, workouts, stress and heart rate." /> : <>
        <div className="f7-day" role="img" aria-label={`Today so far: ${lanes.sleep.length ? "last night's sleep stages" : "no sleep record"}, ${lanes.activity.length} ${lanes.activity.length === 1 ? "workout" : "workouts"}, ${lanes.stress.length} hours of stress readings${lanes.hrRange ? `, heart rate ${lanes.hrRange[0]} to ${lanes.hrRange[1]} bpm` : ""}.`}>
          <span className="f7-s">Sleep</span><div className="f7-lane">{lanes.sleep.map((x, i) => <i key={i} style={{ left: `${x.l}%`, width: `${x.w}%`, background: STAGE_VAR[x.stage] ?? STAGE_VAR.light }} />)}{marker}</div>
          <span className="f7-s">Activity</span><div className="f7-lane">{lanes.activity.map((a, i) => <i key={i} style={{ left: `${a.l}%`, width: `${Math.max(a.w, 0.6)}%`, background: "var(--copper)" }} />)}{marker}</div>
          <span className="f7-s">Stress</span><div className="f7-lane">{lanes.stress.map((x, i) => <i key={i} style={{ left: `${x.l}%`, width: `${x.w - 0.25}%`, background: BAND_VAR[x.band] }} />)}{marker}</div>
          <span className="f7-s">Heart rate</span>
          <div className="f7-day__hr">{hrPath ? <svg viewBox="0 0 100 40" preserveAspectRatio="none"><path d={hrPath} /></svg> : <span className="f7-s">No heart rate yet today</span>}{marker}</div>
          <span />
          <div className="f7-axis" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>now {jstClock(nowTs)}</span><span>18:00</span><span>24:00</span></div>
        </div>
        <ul className="f7-legend" aria-hidden="true">
          <li><i style={{ background: STAGE_VAR.deep }} />Deep</li><li><i style={{ background: STAGE_VAR.rem }} />REM</li><li><i style={{ background: STAGE_VAR.light }} />Light</li>
          <li><i style={{ background: "var(--copper)" }} />Workout</li><li><i style={{ background: BAND_VAR.calm }} />Calm</li><li><i style={{ background: BAND_VAR.some }} />Some stress</li><li><i style={{ background: BAND_VAR.high }} />High stress</li>
        </ul>
        {(peak || workout) && <p className="f7-k">{peak ? `Stress peaked at ${hourLabel(peak.hour)} (${peak.level!.toFixed(1)} of 3).` : ""}{workout ? ` Workout ${jstClock(Date.parse(workout.startedAt) / 1000)}–${jstClock(Date.parse(workout.endedAt) / 1000)}.` : ""}</p>}
      </>}
    </F7Card>
  );
}

/** Needs you: the in-app notices, same rules and preferences as before. */
function NeedsYou({ go }: { go: HealthGo }) {
  const [stress] = useLoad(loadStress, "r2-needs-stress");
  const [ill] = useLoad(loadIllness, "r2-needs-illness");
  const [prefs] = useNotifPrefs();
  const extra = useAlertExtra();
  const alerts = inAppAlerts({ stress: live(stress), illness: live(ill), ...extra, ...jstNow() }).filter((a) => prefs[a.id as keyof typeof prefs] !== false);
  const action: Record<string, ReactNode> = {
    illness: <button type="button" className="f7-lnk" onClick={() => go("body", "health")}>Why ›</button>,
    stress: <button type="button" className="f7-lnk" onClick={() => go("body", "breathe")}>Breathe ›</button>,
    debt: <button type="button" className="f7-lnk" onClick={() => go("sleep")}>Sleep ›</button>,
    journal: <button type="button" className="f7-lnk" onClick={() => go("insights", "moves")}>Journal ›</button>,
  };
  return (
    <F7Card title="Needs you" span={4} note={alerts.length > 0 ? `${alerts.length} now · each once a day` : undefined}>
      {alerts.length === 0 ? <p className="f7-k">Nothing needs you right now.</p> : (
        <ul className="f7-list" aria-label="Needs you">
          {alerts.map((a) => (
            <li key={a.id} className="f7-li">
              <span className="f7-li__main"><b>{a.tone === "warning" || a.tone === "danger" ? <span className={a.tone === "danger" ? "f7-dn" : "copper-dot"} aria-hidden="true">● </span> : null}{a.title}</b><span className="f7-s">{a.body}</span></span>
              {action[a.id] ?? null}
            </li>
          ))}
        </ul>
      )}
    </F7Card>
  );
}

function WaterCaffeine({ intake }: { intake: Intake }) {
  const t = intakeToday(intake.rows);
  const lastCaffeine = intake.rows.filter((r) => r.kind === "caffeine" && jstDay(new Date(r.ts * 1000)) === jstDay(new Date())).sort((a, b) => b.ts - a.ts)[0];
  return (
    <F7Card title="Water and caffeine" span={6} note="Logged on this Mac">
      <div className="f7-intake">
        <div className="f7-col">
          <div className="f7-hd"><span className="f7-k">Water</span><b className="f7-num">{t.waterMl.toLocaleString("en-US")} <span className="f7-s">/ {WATER_GOAL.toLocaleString("en-US")} ml</span></b></div>
          <div className="f7-bar" role="meter" aria-label="Water today" aria-valuemin={0} aria-valuemax={WATER_GOAL} aria-valuenow={t.waterMl}><span style={{ "--v": Math.min(1, t.waterMl / WATER_GOAL), "--c": "var(--tone-info-text)" } as CSSProperties} /></div>
          <div className="f7-row f7-row--tight"><Button className="f7-btn" size="small" variant="secondary" onClick={() => intake.add("water", 250)}>+250 ml</Button><Button className="f7-btn" size="small" variant="secondary" onClick={() => intake.add("water", 500)}>+500 ml</Button></div>
        </div>
        <div className="f7-col">
          <div className="f7-hd"><span className="f7-k">Caffeine</span><b className="f7-num">{t.caffeineMg} <span className="f7-s">mg{lastCaffeine ? ` · last ${jstClock(lastCaffeine.ts)}` : ""}</span></b></div>
          <div className="f7-bar" role="meter" aria-label="Caffeine today" aria-valuemin={0} aria-valuemax={CAFFEINE_LIMIT} aria-valuenow={t.caffeineMg}><span style={{ "--v": Math.min(1, t.caffeineMg / CAFFEINE_LIMIT), "--c": "var(--copper)" } as CSSProperties} /></div>
          <div className="f7-row f7-row--tight"><Button className="f7-btn" size="small" variant="secondary" onClick={() => intake.add("caffeine", 80)}>Coffee 80</Button><Button className="f7-btn" size="small" variant="secondary" onClick={() => intake.add("caffeine", 40)}>Tea 40</Button></div>
        </div>
      </div>
      {intake.err && <p className="f7-s" role="status">{intake.err}</p>}
    </F7Card>
  );
}

/** One line each from Body, Training and Insights; each opens its tab. */
function Elsewhere({ go, days }: { go: HealthGo; days: readonly NoopDailyMetric[] }) {
  const [st] = useLoad(loadStress, "r2-stress");
  const [wk] = useLoad(() => loadWorkouts(14), "r3-workouts");
  const s = live(st);
  const w = [...(live(wk) ?? [])].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null;
  const last7 = days.slice(-7).map((d) => d.recovery).filter(fin);
  const prev7 = days.slice(-14, -7).map((d) => d.recovery).filter(fin);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const a7 = avg(last7); const p7 = avg(prev7);
  return (
    <F7Card title="Elsewhere in Fitness" span={6} note="One line each · open for detail" className="f7-elsewhere">
      <div className="f7-tiles">
        <button type="button" className="f7-tile" onClick={() => go("body", "stress")}>
          <span className="f7-s">Stress · Body</span>
          <b className="f7-tile__v">{s?.dayMean != null ? <>{s.dayMean.toFixed(1)}<small> / 3</small></> : "—"}</b>
          <span className="f7-s">{s?.peak?.level != null ? `Peak ${hourLabel(s.peak.hour)}${s.highMin > 0 ? ` · ${Math.round(s.highMin)} min high` : ""} ›` : s ? `${BAND_WORD.calm} so far ›` : "No readings yet ›"}</span>
        </button>
        <button type="button" className="f7-tile" onClick={() => go("training")}>
          <span className="f7-s">Last workout · Training</span>
          <b className="f7-tile__v">{w && fin(w.durationMin) ? `${Math.round(w.durationMin)} min` : "—"}</b>
          <span className="f7-s">{w ? `${w.sport[0].toUpperCase()}${w.sport.slice(1)}${fin(w.strain) ? ` · effort ${w.strain.toFixed(1)}` : ""} ›` : "None in two weeks ›"}</span>
        </button>
        <button type="button" className="f7-tile" onClick={() => go("insights", "trends")}>
          <span className="f7-s">This week · Insights</span>
          <b className="f7-tile__v">{a7 != null ? `${Math.round(a7)}%` : "—"}</b>
          <span className="f7-s">{a7 != null ? `Recovery average${p7 != null ? ` · ${a7 - p7 >= 0 ? "▲" : "▼"}${Math.abs(Math.round(a7 - p7))}` : ""} ›` : "After a few days ›"}</span>
        </button>
      </div>
    </F7Card>
  );
}
