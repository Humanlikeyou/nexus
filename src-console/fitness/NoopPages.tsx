import { Bell, FileUp, Pause, Play, Plus, RotateCcw, Wind } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { HealthMonitor, IntakeEntry_Serialize, LabReading_Serialize, LiftEntry_Serialize } from "../bindings.gen";
import { formatMinutes } from "../lib/format";
import { Badge, Button, Card, Figure, Figures, Meter, More, Select, Sparkline, StatTile, TextField, Toggle } from "../ui";
import { failureState, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { MonitorTiles, StressColumns } from "./HealthRound2";
import { AutomationsCard, FusedCard } from "./ComparePanel";
import { BackupCard, FusedDayCard, IntelligenceCard, NapForm, NotifPrefs, SettingsCard, TestCentreCard, useNotifPrefs } from "./MorePages";
import {
  BAND_WORD, BREATH_PATTERNS, breathAt, hourLabel, illnessModel, inAppAlerts, intakeToday, intervalAt, jstDay, labMarkers, markerLabel, monitorRows,
  sleepExtrasModel, stressModel, stressSummary, type IllnessView, type StressView,
} from "./noopPagesModel";

const BAND_COLOR = { calm: "var(--fx-zone-2)", some: "var(--fx-zone-4)", high: "var(--fx-zone-5)" } as const;

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const loadStress = (): Promise<Load<StressView>> => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; }, () => false);
const loadIllness = (): Promise<Load<IllnessView>> => read(async () => { const m = illnessModel(await bound.whoopIllness()); if (!m) throw new Error("unreadable illness"); return m; }, () => false);

// ── Stress (NOOP › Body › Stress) ──
export function StressPanel() {
  const [load, retry] = useLoad(() => loadStress(), "stress");
  const s = load.state === "live" ? load.value : null;
  return (
    <div className="fx" data-tab="stress">
      <Card title="Stress today" accessory={s?.sustained ? <Badge tone="warning">Stayed high</Badge> : undefined}>
        {!s && <PanelState load={load} what="stress readings" emptyHint="Stress fills in from your daytime heart rate." onRetry={retry} />}
        {s && <>
          <div className="fx-tiles">
            <StatTile label="Day average" value={s.dayMean == null ? null : s.dayMean.toFixed(1)} unit="of 3" />
            <StatTile label="Peak" value={s.peak?.level == null ? null : hourLabel(s.peak.hour)} />
            <StatTile label="High stress" value={String(Math.round(s.highMin))} unit="min" />
          </div>
          <p className="fx-muted">{stressSummary(s)}</p>
          {s.hrOnly && <p className="fx-muted">Heart rate only today (no beat-to-beat data), so this is a rougher read.</p>}
          <StressColumns s={s} />
          <More label="Hour by hour as text">
          <ol className="fx-list" aria-label="Stress by hour">
            {s.hours.filter((h) => h.level != null).map((h) => (
              <li key={h.hour} className="fx-item">
                <div className="fx-item__head"><h3 className="fx-item__title">{hourLabel(h.hour)}</h3><span className="fx-item__when">{BAND_WORD[h.band!]} · {h.level!.toFixed(1)}{h.meanHr != null ? ` · ${Math.round(h.meanHr)} bpm` : ""}</span></div>
                <Meter size="sm" label={`${hourLabel(h.hour)} stress ${h.level!.toFixed(1)} of 3`} value={h.level} min={0} max={3} color={BAND_COLOR[h.band!]} />
              </li>
            ))}
          </ol>
          </More>
          {s.maskedHours > 0 && <p className="fx-muted">{s.maskedHours} {s.maskedHours === 1 ? "hour was" : "hours were"} left out because you were exercising.</p>}
        </>}
      </Card>
    </div>
  );
}

// ── Health Monitor + illness watch (NOOP › Body › Health) ──
export function IllnessCard({ load, retry }: { load: Load<IllnessView>; retry: () => void }) {
  const i = load.state === "live" ? load.value : null;
  return (
    <Card title="Illness watch" accessory={i ? <Badge tone={i.tone}>{i.levelWord}</Badge> : undefined}>
      {!i && <PanelState load={load} what="illness watch" emptyHint="It needs a couple of weeks of nights to learn your normal." onRetry={retry} />}
      {i && i.learning && <p className="fx-muted">Learning your normal: {i.days} {i.days === 1 ? "night" : "nights"} so far.</p>}
      {i && !i.learning && <>
        <p className="fx-muted">{i.copy ?? "Your resting heart rate, HRV, breathing and skin temperature are in your usual range."}</p>
        {i.signals.length > 0 && <More label="Signals that moved"><ul className="fx-legend">{i.signals.map((x) => <li key={x}>{x}</li>)}</ul></More>}
      </>}
    </Card>
  );
}
export function HealthMonitorPanel() {
  const [load, retry] = useLoad(() => read(() => bound.whoopHealthMonitor(), (m: HealthMonitor) => monitorRows(m).every((r) => r.latest == null)), "monitor");
  const [ill, retryIll] = useLoad(loadIllness, "illness");
  const rows = monitorRows(load.state === "live" ? load.value : null);
  return (
    <div className="fx" data-tab="health">
      <IllnessCard load={ill} retry={retryIll} />
      <Card title="Health Monitor">
        {rows.length === 0 && <PanelState load={load} what="health monitor values" emptyHint="Fitness age and VO2max appear after NOOP's scoring has run over your history." onRetry={retry} />}
        {rows.length > 0 && <MonitorTiles rows={rows} />}
      </Card>
    </div>
  );
}

// ── Sleep extras: naps, hours vs needed, body clock (added under Sleep detail) ──
export function SleepExtrasCard() {
  const [x, setX] = useState<ReturnType<typeof sleepExtrasModel>>(null);
  useEffect(() => { let live = true; void Promise.resolve().then(() => bound.whoopSleepExtras()).then((v) => { if (live) setX(sleepExtrasModel(v)); }, () => undefined); return () => { live = false; }; }, []);
  if (!x) return null;
  const last = x.hours.slice(-7);
  return (
    <Card title="Naps and body clock">
      <div className="fx-tiles">
        <StatTile label="Usual bedtime" value={x.bedtime} />
        <StatTile label="Usual wake" value={x.wake} />
        <StatTile label="Mid-sleep" value={x.midsleep} />
      </div>
      {x.habitualMid && <p className="fx-muted">Your body clock&apos;s usual mid-sleep is {x.habitualMid}.</p>}
      {last.length > 0 && <More label="Hours vs needed, last 7 nights"><ol className="fx-timeline">{last.map((h) => <li key={h.day}>{h.day}: {formatMinutes(h.sleptMin)}{h.napMin > 0 ? ` + ${formatMinutes(h.napMin)} nap` : ""} · {Math.round(h.pct)}% of need</li>)}</ol></More>}
      <NapForm />
      <More label={`Naps (${x.naps.length} days)`}>{x.naps.length === 0 ? <p className="fx-muted">No naps found.</p> : <ol className="fx-timeline">{x.naps.slice(-14).map((n) => <li key={n.day}>{n.day}: {n.count} {n.count === 1 ? "nap" : "naps"}, {formatMinutes(n.asleepMin)} asleep</li>)}</ol>}</More>
    </Card>
  );
}

// ── Log: manual workout, journal answer, water and caffeine ──
const SPORTS = ["running", "walking", "cycling", "strength", "yoga", "swimming", "hiit", "aikido", "other"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const jstTs = (day: string, time: string) => Math.floor(Date.parse(`${day}T${time}:00+09:00`) / 1000);
const optNum = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
function useSaved() { const [msg, setMsg] = useState<string | null>(null); return [msg, (p: Promise<unknown>, ok: string) => p.then(() => setMsg(ok), (e) => setMsg(`Couldn't save: ${String(e).slice(0, 120)}`))] as const; }

export function IntakeCard() {
  const [intake, setIntake] = useState<IntakeEntry_Serialize[]>([]);
  useEffect(() => { void Promise.resolve().then(() => bound.noopIntakeLog()).then((rows) => setIntake((cur) => (cur.length ? cur : rows)), () => undefined); }, []);
  const t = intakeToday(intake);
  const add = (kind: "water" | "caffeine", amount: number) => void bound.noopIntakeAdd(kind, amount).then(setIntake, () => undefined);
  return (
    <Card title="Water and caffeine today">
      <Figures className="fx-figures"><Figure label="Water" value={`${t.waterMl} ml`} /><Figure label="Caffeine" value={`${t.caffeineMg} mg`} /></Figures>
      <div className="fx-tabs">
        <Button variant="secondary" size="small" icon={Plus} onClick={() => add("water", 250)}>Glass of water (250 ml)</Button>
        <Button variant="secondary" size="small" icon={Plus} onClick={() => add("caffeine", 80)}>Coffee (80 mg)</Button>
        <Button variant="secondary" size="small" icon={Plus} onClick={() => add("caffeine", 40)}>Tea (40 mg)</Button>
      </div>
    </Card>
  );
}

export function AddWorkoutCard() {
  const today = jstDay(new Date());
  const [w, setW] = useState({ day: today, time: "07:00", minutes: "30", sport: "running", kcal: "", hr: "", notes: "" });
  const [wMsg, saveW] = useSaved();
  const start = jstTs(w.day, w.time);
  const mins = optNum(w.minutes) ?? 0;
  return (
    <Card title="Add a workout">
      <div className="fx-form">
        <TextField label="Day" type="date" value={w.day} onChange={(e) => setW({ ...w, day: e.target.value })} />
        <TextField label="Start (JST)" type="time" value={w.time} onChange={(e) => setW({ ...w, time: e.target.value })} />
        <TextField label="Minutes" inputMode="numeric" value={w.minutes} onChange={(e) => setW({ ...w, minutes: e.target.value })} />
        <Select label="Activity" options={SPORTS} value={w.sport} onChange={(e) => setW({ ...w, sport: e.target.value })} />
        <TextField label="Calories (optional)" inputMode="numeric" value={w.kcal} onChange={(e) => setW({ ...w, kcal: e.target.value })} />
        <TextField label="Average heart rate (optional)" inputMode="numeric" value={w.hr} onChange={(e) => setW({ ...w, hr: e.target.value })} />
        <TextField label="Notes (optional)" value={w.notes} onChange={(e) => setW({ ...w, notes: e.target.value })} />
      </div>
      <Button variant="primary" size="small" disabled={!Number.isFinite(start) || mins <= 0} onClick={() => saveW(bound.noopWorkoutAdd(start, start + mins * 60, w.sport, optNum(w.kcal), optNum(w.hr), w.notes || null), "Workout saved. Scores update in a moment.")}>Save workout</Button>
      {wMsg && <p className="fx-muted" role="status">{wMsg}</p>}
    </Card>
  );
}

export function JournalLogCard() {
  const today = jstDay(new Date());
  const [j, setJ] = useState({ question: "", yes: true, value: "", notes: "" });
  const [jMsg, saveJ] = useSaved();
  return (
    <Card title="Journal">
      <div className="fx-form">
        <TextField label="Question" placeholder="e.g. Alcohol, Late meal, Felt unwell" value={j.question} onChange={(e) => setJ({ ...j, question: e.target.value })} />
        <Toggle checked={j.yes} onCheckedChange={(yes) => setJ({ ...j, yes })}>Yes today</Toggle>
        <TextField label="Amount (optional)" inputMode="decimal" value={j.value} onChange={(e) => setJ({ ...j, value: e.target.value })} />
        <TextField label="Notes (optional)" value={j.notes} onChange={(e) => setJ({ ...j, notes: e.target.value })} />
      </div>
      <Button variant="primary" size="small" disabled={!j.question.trim()} onClick={() => saveJ(bound.noopJournalLog(today, j.question.trim(), j.yes, optNum(j.value), j.notes || null), "Saved to today's journal.")}>Log answer</Button>
      {jMsg && <p className="fx-muted" role="status">{jMsg}</p>}
    </Card>
  );
}

/** The old Log page, kept as one block of the three cards (Today › Quick log leads into them now). */
export function LogPanel() {
  return <div className="fx" data-tab="log"><IntakeCard /><AddWorkoutCard /><JournalLogCard /></div>;
}

// ── Breathe and Intervals (NOOP › Body) ──
function useTicker(running: boolean) {
  const [sec, setSec] = useState(0);
  useEffect(() => { if (!running) return; const id = setInterval(() => setSec((s) => s + 1), 1000); return () => clearInterval(id); }, [running]);
  return [sec, () => setSec(0)] as const;
}
export function BreathePanel() {
  const [pid, setPid] = useState("box");
  const [on, setOn] = useState(false);
  const [sec, reset] = useTicker(on);
  const p = BREATH_PATTERNS.find((x) => x.id === pid)!;
  const b = breathAt(p, sec);
  const [plan, setPlan] = useState({ work: "40", rest: "20", rounds: "8" });
  const [ion, setIon] = useState(false);
  const [isec, ireset] = useTicker(ion);
  const irun = ion && !intervalAt({ workSec: optNum(plan.work) ?? 40, restSec: optNum(plan.rest) ?? 20, rounds: optNum(plan.rounds) ?? 8 }, isec).done;
  const ip = { workSec: optNum(plan.work) ?? 40, restSec: optNum(plan.rest) ?? 20, rounds: optNum(plan.rounds) ?? 8 };
  const iv = intervalAt(ip, isec);
  return (
    <div className="fx" data-tab="breathe">
      <Card title="Breathe" accessory={<Select label="Pattern" hideLabel options={BREATH_PATTERNS.map((x) => ({ value: x.id, label: x.label }))} value={pid} onChange={(e) => { setPid(e.target.value); reset(); }} />}>
        <p className="fx-breath" aria-live="polite"><Wind aria-hidden="true" /> {on || sec > 0 ? `${b.phase} · ${b.left}` : "Ready when you are"}</p>
        {(on || sec > 0) && <p className="fx-muted">Round {b.round} · {formatMinutes(sec / 60)}</p>}
        <div className="fx-tabs">
          <Button variant="primary" size="small" icon={on ? Pause : Play} onClick={() => setOn(!on)}>{on ? "Pause" : "Start"}</Button>
          <Button variant="secondary" size="small" icon={RotateCcw} onClick={() => { setOn(false); reset(); }}>Reset</Button>
        </div>
      </Card>
      <Card title="Interval timer">
        <div className="fx-form">
          <TextField label="Work (sec)" inputMode="numeric" value={plan.work} onChange={(e) => setPlan({ ...plan, work: e.target.value })} />
          <TextField label="Rest (sec)" inputMode="numeric" value={plan.rest} onChange={(e) => setPlan({ ...plan, rest: e.target.value })} />
          <TextField label="Rounds" inputMode="numeric" value={plan.rounds} onChange={(e) => setPlan({ ...plan, rounds: e.target.value })} />
        </div>
        <p className="fx-breath" aria-live="polite">{iv.done ? "Done. Nice work." : irun || isec > 0 ? `${iv.phase} · ${iv.left}` : "Set your rounds and press Start"}</p>
        {(irun || isec > 0) && !iv.done && <p className="fx-muted">Round {iv.round} of {ip.rounds}</p>}
        <div className="fx-tabs">
          <Button variant="primary" size="small" icon={irun ? Pause : Play} disabled={iv.done} onClick={() => setIon(!ion)}>{irun ? "Pause" : "Start"}</Button>
          <Button variant="secondary" size="small" icon={RotateCcw} onClick={() => { setIon(false); ireset(); }}>Reset</Button>
        </div>
      </Card>
    </div>
  );
}

// ── Lab Book and lift log (NOOP › Insights › Lab Book) ──
function ImportButton({ kind, label, onDone }: { kind: string; label: string; onDone?: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); void bound.noopImportFile(kind).then((v) => { const o = (v ?? {}) as Record<string, unknown>; setMsg(o.cancelled ? null : String(o.message ?? o.error ?? "Done.")); onDone?.(); }, (e) => setMsg(`Couldn't import: ${String(e).slice(0, 120)}`)).finally(() => setBusy(false)); };
  return <span className="fx-import"><Button variant="secondary" size="small" icon={FileUp} loading={busy} onClick={go}>{label}</Button>{msg && <span className="fx-muted" role="status">{msg}</span>}</span>;
}
export function LabBookPanel() {
  const [load, retry] = useLoad(() => read(() => bound.noopLabBook(), (r: LabReading_Serialize[]) => r.length === 0), "labs");
  const [lifts, retryLifts] = useLoad(() => read(() => bound.noopLiftLog(), (r: LiftEntry_Serialize[]) => r.length === 0), "lifts");
  const [f, setF] = useState({ day: jstDay(new Date()), marker: "", value: "", unit: "" });
  const markers = useMemo(() => labMarkers(load.state === "live" ? load.value : []), [load]);
  const liftRows = lifts.state === "live" ? lifts.value : [];
  return (
    <div className="fx" data-tab="lab">
      <Card title="Lab Book" accessory={<ImportButton kind="labs" label="Import lab CSV" onDone={retry} />}>
        {markers.length === 0 && <PanelState load={load} what="lab results" emptyHint="Add a result below or import a lab CSV." onRetry={retry} />}
        {markers.length > 0 && <ul className="fx-list" aria-label="Lab markers">{markers.map((m) => (
          <li key={m.key} className="fx-item">
            <div className="fx-item__head"><h3 className="fx-item__title">{markerLabel(m.key)}</h3><span className="fx-item__when">{m.latest.value ?? m.latest.valueText} {m.unit} · {m.latest.day}{m.count > 1 ? ` · ${m.count} readings` : ""}</span></div>
            {m.values.length > 1 && <Sparkline values={m.values} label={`${markerLabel(m.key)} over time`} />}
          </li>))}</ul>}
        <More label="Add a result">
          <div className="fx-form">
            <TextField label="Day" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
            <TextField label="Marker" placeholder="e.g. ferritin" value={f.marker} onChange={(e) => setF({ ...f, marker: e.target.value })} />
            <TextField label="Value" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
            <TextField label="Unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          </div>
          <Button variant="primary" size="small" disabled={!f.marker.trim() || optNum(f.value) == null} onClick={() => void bound.noopLabAdd(f.day, f.marker.trim(), optNum(f.value), f.unit.trim(), null).then(() => { setF({ ...f, marker: "", value: "" }); retry(); }, () => undefined)}>Save result</Button>
        </More>
      </Card>
      <Card title="Lift log" accessory={<ImportButton kind="lifting" label="Import Hevy / Strong / Liftosaur CSV" onDone={retryLifts} />}>
        {liftRows.length === 0 && <PanelState load={lifts} what="lifting sessions" emptyHint="Import a CSV from your lifting app." onRetry={retryLifts} />}
        {liftRows.length > 0 && <ol className="fx-timeline">{liftRows.slice(0, 30).map((l) => <li key={`${l.startTs}-${l.sport}`}>{jstDay(new Date(l.startTs * 1000))}: {l.sport}{l.sets ? `, ${l.sets} sets` : ""}{l.volumeKg ? `, ${Math.round(l.volumeKg).toLocaleString()} kg` : ""}</li>)}</ol>}
      </Card>
    </div>
  );
}

// ── Data & App pieces (Settings › Health data since design-1202 round 2) ──
export function HealthNotificationsCard() {
  const [stress] = useLoad(() => loadStress(), "data-stress");
  const [ill] = useLoad(loadIllness, "data-illness");
  const [prefs, setPref] = useNotifPrefs();
  const [extra, setExtra] = useState<{ debtMin: number | null; batteryPct: number | null; charging: boolean | null; waterMl: number }>({ debtMin: null, batteryPct: null, charging: null, waterMl: 0 });
  useEffect(() => {
    void Promise.resolve().then(() => bound.whoopSleepDebt()).then((d) => setExtra((e) => ({ ...e, debtMin: d.ok ? d.debtMin : null })), () => undefined);
    void Promise.resolve().then(() => bound.noopBatteryHistory(1)).then((b) => { const last = b[b.length - 1]; if (last) setExtra((e) => ({ ...e, batteryPct: last.soc, charging: last.charging })); }, () => undefined);
    void Promise.resolve().then(() => bound.noopIntakeLog()).then((rows) => setExtra((e) => ({ ...e, waterMl: intakeToday(rows).waterMl })), () => undefined);
  }, []);
  const alerts = inAppAlerts({ stress: stress.state === "live" ? stress.value : null, illness: ill.state === "live" ? ill.value : null, ...extra, hour: Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Tokyo" })) }).filter((a) => prefs[a.id as keyof typeof prefs] !== false);
  return (
    <Card title="Notifications" accessory={<Bell aria-hidden="true" />}>
      <p className="fx-muted">Shown here inside Amara only. Nothing is sent to your phone or the internet.</p>
      <NotifPrefs prefs={prefs} onChange={setPref} />
      {alerts.length === 0 ? <p className="fx-muted">Nothing needs you right now.</p> : <ul className="fx-list" aria-label="Notifications">{alerts.map((a) => <li key={a.id} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title">{a.title}</h3><Badge tone={a.tone}>{a.tone === "danger" ? "Important" : "Heads-up"}</Badge></div><p className="fx-item__facts">{a.body}</p></li>)}</ul>}
    </Card>
  );
}
export function ImportsCard() {
  return (
    <Card title="Data sources and Apple Health">
      <p className="fx-muted">Bring files in from this Mac. Nothing goes online.</p>
      <div className="fx-imports">
        <ImportButton kind="apple-health" label="Apple Health export (export.zip or export.xml)" />
        <ImportButton kind="activity" label="Workout file (GPX, TCX, FIT)" />
        <ImportButton kind="lifting" label="Lifting app CSV" />
        <ImportButton kind="labs" label="Lab results CSV" />
      </div>
    </Card>
  );
}
export function useStrapOn(): boolean | null {
  const [strapOn, setStrapOn] = useState<boolean | null>(null);
  useEffect(() => { void Promise.resolve().then(() => bound.whoopSyncStatus()).then((s) => setStrapOn(s.enabled), () => setStrapOn(false)); }, []);
  return strapOn;
}
export function StrapControlsCard({ strapOn }: { strapOn: boolean | null }) {
  return (
    <Card title="Strap alarms and power saving" accessory={<Badge tone="neutral">{strapOn ? "Available" : "Off"}</Badge>}>
      {strapOn ? <p className="fx-muted">Amara owns the strap. Alarm and power settings are sent to it on the next sync.</p>
        : <p className="fx-muted">These talk to the strap directly, so they stay off while NOOP owns the strap. They switch on when you hand the strap to Amara.</p>}
      <div className="fx-form" aria-disabled={!strapOn}>
        <TextField label="Wake alarm (JST)" type="time" disabled={!strapOn} defaultValue="07:00" />
        <Toggle checked={false} disabled={!strapOn} onCheckedChange={() => undefined}>Power saving</Toggle>
      </div>
    </Card>
  );
}
export function LimitsCard() {
  return (
    <Card title="What Amara can and can't do yet">
      <ul className="fx-legend fx-legend--list">
        <li>Amara reads the copy of NOOP&apos;s health data it imported. Run Import in Settings › Health data to refresh it.</li>
        <li>Scores come from NOOP&apos;s own code bundled inside Amara, so the numbers match NOOP.</li>
        <li>Live heart rate, strap alarms and power saving need the strap, which NOOP still owns.</li>
        <li>Coach, Mi Band and anything needing the internet are left out on purpose.</li>
      </ul>
    </Card>
  );
}

// ── Data & App: Data Sources, Apple Health, Notifications, Alarms, Power saving, Limitations, Test Centre ──
export function DataPanel() {
  const strapOn = useStrapOn();
  return (
    <div className="fx" data-tab="data">
      <HealthNotificationsCard />
      <ImportsCard />
      <StrapControlsCard strapOn={strapOn} />
      <FusedCard />
      <FusedDayCard />
      <AutomationsCard strapOn={!!strapOn} />
      <LimitsCard />
      <TestCentreCard />
      <IntelligenceCard />
      <SettingsCard />
      <BackupCard />
    </div>
  );
}
