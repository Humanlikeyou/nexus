import { Bell, FileUp, Pause, Play, Plus, RotateCcw, Wind } from "lucide-react";
import { jstClock, useAlertExtra } from "./alertInputs";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { commands as bound } from "../bindings.gen";
import type { HealthMonitor, LabReading_Serialize } from "../bindings.gen";
import { formatMinutes } from "../lib/format";
import { Badge, Button, Card, More, NumberField, Select, Sheet, Sparkline, TextArea, TextField, Toggle } from "../ui";
import { HpCard } from "./Round3";
import { WhoopExportImport } from "./WhoopExportImport";
import { failureState, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { MonitorTiles } from "./HealthRound2";
import { AutomationsCard, FusedCard } from "./ComparePanel";
import { BackupCard, FusedDayCard, IntelligenceCard, NotifPrefs, SettingsCard, TestCentreCard, useNotifPrefs } from "./MorePages";
import { BAND_WORD, BREATH_PATTERNS, breathAt, hourLabel, illnessModel, inAppAlerts, intervalAt, jstDay, labMarkers, markerLabel, monitorRows, stressModel, stressSummary, type IllnessView, type StressView } from "./noopPagesModel";

const BAND_COLOR = { calm: "var(--data-zone-2)", some: "var(--data-zone-4)", high: "var(--data-zone-5)" } as const;

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const loadStress = (): Promise<Load<StressView>> => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; }, () => false);
const loadIllness = (): Promise<Load<IllnessView>> => read(async () => { const m = illnessModel(await bound.whoopIllness()); if (!m) throw new Error("unreadable illness"); return m; }, () => false);

// ── Body › Stress: the hour-by-hour read under the scene (the scene has the day, the peak and the minutes) ──
export function StressPanel() {
  const [load, retry] = useLoad(() => loadStress(), "stress");
  const s = load.state === "live" ? load.value : null;
  const hours = s ? s.hours.filter((h) => h.level != null) : [];
  return (
    <HpCard title="Hour by hour" note={s ? stressSummary(s) : undefined} domain="stress">
      {!s && <PanelState load={load} what="stress readings" emptyHint="Stress fills in from your daytime heart rate." onRetry={retry} />}
      {s && hours.length > 0 && (
        <ol className="hp-hours" aria-label="Stress by hour">
          {hours.map((h) => (
            <li key={h.hour} style={{ "--c": BAND_COLOR[h.band!], "--v": h.level! / 3 } as CSSProperties}>
              <span>{hourLabel(h.hour)}</span><i role="img" aria-label={`${hourLabel(h.hour)} stress ${h.level!.toFixed(1)} of 3`} /><b>{BAND_WORD[h.band!]} · {h.level!.toFixed(1)}{h.meanHr != null ? ` · ${Math.round(h.meanHr)} bpm` : ""}</b>
            </li>
          ))}
        </ol>
      )}
    </HpCard>
  );
}

// ── Health Monitor + illness watch (NOOP › Body › Health) ──
export function IllnessCard({ load, retry }: { load: Load<IllnessView>; retry: () => void }) {
  const i = load.state === "live" ? load.value : null;
  return (
    <HpCard title="Illness watch" note={i ? <Badge tone={i.tone}>{i.levelWord}</Badge> : undefined}>
      {!i && <PanelState load={load} what="illness watch" emptyHint="It needs a couple of weeks of nights to learn your normal." onRetry={retry} />}
      {i && i.learning && <p className="hp-empty">Learning your normal: {i.days} {i.days === 1 ? "night" : "nights"} so far.</p>}
      {i && !i.learning && <>
        <p className="hp-text">{i.copy ?? "Your resting heart rate, HRV, breathing and skin temperature are in your usual range."}</p>
        {i.signals.length > 0 && <More label="Signals that moved"><ul className="hp-legend">{i.signals.map((x) => <li key={x}>{x}</li>)}</ul></More>}
      </>}
    </HpCard>
  );
}
/** Body › Health monitor, under the scene: illness watch and the long-term scores the scene doesn't lead with. */
export function HealthMonitorPanel() {
  const [load, retry] = useLoad(() => read(() => bound.whoopHealthMonitor(), (m: HealthMonitor) => monitorRows(m).every((r) => r.latest == null)), "monitor");
  const [ill, retryIll] = useLoad(loadIllness, "illness");
  const rows = monitorRows(load.state === "live" ? load.value : null).filter((r) => r.key !== "fitnessAge" && r.key !== "vo2max");
  return (
    <div className="hp-row">
      <IllnessCard load={ill} retry={retryIll} />
      <HpCard title="Long-term" note="Since your first reading">
        {rows.length === 0 && <PanelState load={load} what="long-term scores" emptyHint="These appear after NOOP's scoring has run over your history." onRetry={retry} />}
        {rows.length > 0 && <MonitorTiles rows={rows} />}
      </HpCard>
    </div>
  );
}

// ── Log: manual workout, journal answer, water and caffeine ──
const SPORTS = ["running", "walking", "cycling", "strength", "yoga", "swimming", "hiit", "aikido", "other"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));
const jstTs = (day: string, time: string) => Math.floor(Date.parse(`${day}T${time}:00+09:00`) / 1000);
const optNum = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
function useSaved() { const [msg, setMsg] = useState<string | null>(null); return [msg, (p: Promise<unknown>, ok: string) => p.then(() => setMsg(ok), (e) => setMsg(`Couldn't save: ${String(e).slice(0, 120)}`))] as const; }


/** Fitness › Training › Log a workout: the body of the sheet. Saves to NOOP's store like a strap session. */
export function WorkoutForm({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const today = jstDay(new Date());
  const [w, setW] = useState({ day: today, time: "07:00", minutes: "30", sport: "running", kcal: "", hr: "", notes: "" });
  const [wMsg, saveW] = useSaved();
  const start = jstTs(w.day, w.time);
  const mins = optNum(w.minutes) ?? 0;
  const save = () => saveW(bound.noopWorkoutAdd(start, start + mins * 60, w.sport, optNum(w.kcal), optNum(w.hr), w.notes || null).then(() => onDone?.()), "Workout saved. Scores update in a moment.");
  return (
    <>
      <div className="ui-sheet__grid">
        <Select label="Activity" options={SPORTS} value={w.sport} onChange={(e) => setW({ ...w, sport: e.target.value })} />
        <TextField label="Day" type="date" value={w.day} onChange={(e) => setW({ ...w, day: e.target.value })} />
        <TextField label="Start (JST)" type="time" value={w.time} onChange={(e) => setW({ ...w, time: e.target.value })} />
        <NumberField label="Minutes" min={1} step={5} suffix="min" value={w.minutes} onChange={(v) => setW({ ...w, minutes: v })} />
        <NumberField label="Calories (optional)" min={0} step={10} suffix="kcal" value={w.kcal} onChange={(v) => setW({ ...w, kcal: v })} />
        <NumberField label="Average heart rate (optional)" min={0} suffix="bpm" value={w.hr} onChange={(v) => setW({ ...w, hr: v })} />
      </div>
      <TextArea label="Notes (optional)" rows={2} value={w.notes} onChange={(e) => setW({ ...w, notes: e.target.value })} />
      <div className="ui-sheet__actions">
        <p role="status">{wMsg ?? (mins > 0 ? `${formatMinutes(mins)} of ${SPORTS.find((x) => x.value === w.sport)?.label.toLowerCase() ?? w.sport}` : "Add the minutes.")}</p>
        {onCancel && <Button variant="secondary" size="small" onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" size="small" disabled={!Number.isFinite(start) || mins <= 0} onClick={save}>Save workout</Button>
      </div>
    </>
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
export function ImportButton({ kind, label, onDone }: { kind: string; label: string; onDone?: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); void bound.noopImportFile(kind).then((v) => { const o = (v ?? {}) as Record<string, unknown>; setMsg(o.cancelled ? null : String(o.message ?? o.error ?? "Done.")); onDone?.(); }, (e) => setMsg(`Couldn't import: ${String(e).slice(0, 120)}`)).finally(() => setBusy(false)); };
  return <span className="fx-import"><Button variant="secondary" size="small" icon={FileUp} loading={busy} onClick={go}>{label}</Button>{msg && <span className="fx-muted" role="status">{msg}</span>}</span>;
}
/** Insights › Lab Book: lab results only (lifting sessions live in Training › Sessions; imports in Settings › Health data). */
export function LabBookPanel() {
  const [load, retry] = useLoad(() => read(() => bound.noopLabBook(), (r: LabReading_Serialize[]) => r.length === 0), "labs");
  const [f, setF] = useState({ day: jstDay(new Date()), marker: "", value: "", unit: "" });
  const [sheet, setSheet] = useState(false);
  const markers = useMemo(() => labMarkers(load.state === "live" ? load.value : []), [load]);
  const save = () => void bound.noopLabAdd(f.day, f.marker.trim(), optNum(f.value), f.unit.trim(), null).then(() => { setF({ ...f, marker: "", value: "" }); setSheet(false); retry(); }, () => undefined);
  return (
    <HpCard title="Lab Book" note={<Button size="small" variant="secondary" icon={Plus} onClick={() => setSheet(true)}>Add a result</Button>}>
      {markers.length === 0 && <PanelState load={load} what="lab results" emptyHint="Add a result, or import a lab CSV in Settings › Health data." onRetry={retry} />}
      {markers.length > 0 && <ul className="hp-list" aria-label="Lab markers">{markers.map((m) => (
        <li key={m.key}>
          <div className="hp-list__main"><b>{markerLabel(m.key)}</b><span>{m.latest.day}{m.count > 1 ? ` · ${m.count} readings` : ""}</span></div>
          {m.values.length > 1 && <Sparkline values={m.values} label={`${markerLabel(m.key)} over time`} />}
          <span className="hp-list__num">{m.latest.value ?? m.latest.valueText} <small>{m.unit}</small></span>
        </li>))}</ul>}
      <Sheet open={sheet} title="Add a lab result" onClose={() => setSheet(false)}>
        <div className="ui-sheet__grid">
          <TextField label="Marker" placeholder="e.g. ferritin" value={f.marker} onChange={(e) => setF({ ...f, marker: e.target.value })} />
          <TextField label="Day" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
          <NumberField label="Value" decimal value={f.value} onChange={(v) => setF({ ...f, value: v })} />
          <TextField label="Unit" placeholder="e.g. ng/mL" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
        </div>
        <div className="ui-sheet__actions"><p /><Button variant="secondary" size="small" onClick={() => setSheet(false)}>Cancel</Button><Button variant="primary" size="small" disabled={!f.marker.trim() || optNum(f.value) == null} onClick={save}>Save result</Button></div>
      </Sheet>
    </HpCard>
  );
}


// ── Data & App pieces (Settings › Health data since design-1202 round 2) ──
export function HealthNotificationsCard() {
  const [stress] = useLoad(() => loadStress(), "data-stress");
  const [ill] = useLoad(loadIllness, "data-illness");
  const [prefs, setPref] = useNotifPrefs();
  const extra = useAlertExtra();
  const alerts = inAppAlerts({ stress: stress.state === "live" ? stress.value : null, illness: ill.state === "live" ? ill.value : null, ...extra, ...jstClock() }).filter((a) => prefs[a.id as keyof typeof prefs] !== false);
  return (
    <Card title="Health alerts" accessory={<Bell aria-hidden="true" />}>
      <p className="fx-muted">{prefs.system ? "Shown here and as Mac notifications while Amara is open." : "Shown here inside Amara only."} Nothing is sent to your phone or the internet.</p>
      <NotifPrefs prefs={prefs} onChange={setPref} />
      {alerts.length === 0 ? <p className="fx-muted">Nothing needs you right now.</p> : <ul className="fx-list" aria-label="Notifications">{alerts.map((a) => <li key={a.id} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title">{a.title}</h3><Badge tone={a.tone}>{a.tone === "danger" ? "Important" : a.tone === "success" ? "Done" : "Heads-up"}</Badge></div><p className="fx-item__facts">{a.body}</p></li>)}</ul>}
    </Card>
  );
}
export function ImportsCard() {
  return (
    <Card title="Apple Health and WHOOP imports">
      <p className="fx-muted">Bring exports and files in from this Mac. Nothing goes online.</p>
      <div className="fx-imports">
        <ImportButton kind="apple-health" label="Apple Health export (zip or XML)" />
        <WhoopExportImport />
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
        <li>Amara reads the copy of NOOP&apos;s health data it imported. Use Import all history in Settings › Health data to refresh it.</li>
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
