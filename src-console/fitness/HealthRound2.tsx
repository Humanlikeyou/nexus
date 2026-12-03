// design-1202 round 2 (approved by Taisun from the images, Dec 2): the new pieces around the existing Fitness page.
// Additive only: the Summary cards, the take card, tokens and the shell are reused as they are. Real data only,
// through the same commands the NOOP tabs already use; nothing here invents a number.
import { Coffee, Download, Droplet, NotebookPen, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { commands as bound } from "../bindings.gen";
import type { HrPoint, IntakeEntry_Serialize, StoreSummary, WhoopSyncStatus_Serialize } from "../bindings.gen";
import type { Hypnogram, NoopWorkout } from "../bridge";
import { Badge, Button, Card, Sparkline } from "../ui";
import { failureState, loadHypnogram, loadWorkouts, useLoad, type Load } from "./noopData";
import { useNotifPrefs } from "./MorePages";
import { PanelState } from "./PanelState";
import { BAND_WORD, hourLabel, illnessModel, inAppAlerts, intakeToday, jstDay, stressModel, type MonitorRow, type StressView } from "./noopPagesModel";
import "./health2.css";
import { jstClock, useAlertExtra } from "./alertInputs";
import { friendlyError } from "../lib/friendlyError";
import { EXPORT_DAYS, exportColumns, exportName, healthCsv, savedLine } from "./healthExport";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const value = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const loadStress = () => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; });
const loadIllness = () => read(async () => { const m = illnessModel(await bound.whoopIllness()); if (!m) throw new Error("unreadable illness"); return m; });

/** Where the Today cards send you: a Fitness sub-tab and, for Body and Insights, a section inside it. */
export type HealthGo = (tab: "training" | "body" | "insights" | "sleep", section?: string) => void;

const DAY = 86_400;
const jstMidnight = (now: Date) => Math.floor(Date.parse(`${jstDay(now)}T00:00:00+09:00`) / 1000);
const pct = (ts: number, start: number) => Math.min(100, Math.max(0, ((ts - start) / DAY) * 100));
const STAGE_VAR: Record<string, string> = { deep: "var(--data-sleep-deep)", rem: "var(--data-sleep-rem)", light: "var(--data-sleep-light)", awake: "var(--data-sleep-awake)" };
const BAND_VAR = { calm: "var(--accent)", some: "var(--copper)", high: "var(--tone-danger)" } as const;
const isoSec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function smoothPath(pts: Array<[number, number]>): string {
  if (pts.length === 0) return "";
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i]; const cx = (x0 + x1) / 2;
    d += `C${cx.toFixed(2)},${y0.toFixed(2)} ${cx.toFixed(2)},${y1.toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }
  return d;
}

// ── Today › Your day so far: last night's stages, workouts, stress and heart rate on one 24-hour line ──
export type DayLanes = { sleep: Array<{ l: number; w: number; stage: string }>; activity: Array<{ l: number; w: number; label: string }>; stress: Array<{ l: number; w: number; band: keyof typeof BAND_VAR }>; hr: Array<[number, number]>; now: number; hrRange: [number, number] | null };
export function dayLanes(start: number, nowTs: number, hypno: Hypnogram | null, workouts: readonly NoopWorkout[], stress: StressView | null, hr: readonly HrPoint[]): DayLanes {
  const end = start + DAY;
  const clip = (a: number, b: number) => { const s = Math.max(a, start); const e = Math.min(b, end); return e > s ? { l: pct(s, start), w: pct(e, start) - pct(s, start) } : null; };
  const sleep = (hypno?.segments ?? []).flatMap((s) => { const c = clip(s.start, s.end); return c ? [{ ...c, stage: s.stage }] : []; });
  const activity = workouts.flatMap((w) => { const c = clip(isoSec(w.startedAt), isoSec(w.endedAt)); return c ? [{ ...c, label: w.sport }] : []; });
  const stressL = (stress?.hours ?? []).flatMap((h) => (h.band ? [{ l: (h.hour / 24) * 100, w: 100 / 24, band: h.band }] : []));
  const pts = hr.filter((p): p is { ts: number; bpm: number } => p.bpm != null && p.ts >= start && p.ts <= end);
  const lo = pts.length ? Math.min(...pts.map((p) => p.bpm)) : 0; const hi = pts.length ? Math.max(...pts.map((p) => p.bpm)) : 1;
  const hrPts = pts.map((p) => [pct(p.ts, start), 38 - ((p.bpm - lo) / Math.max(1, hi - lo)) * 34] as [number, number]);
  return { sleep, activity, stress: stressL, hr: hrPts, now: pct(nowTs, start), hrRange: pts.length ? [Math.round(lo), Math.round(hi)] : null };
}

export function DayTimelineCard({ now = new Date(), onOpenDeep }: { now?: Date; onOpenDeep?: () => void }) {
  const start = jstMidnight(now);
  const nowTs = Math.floor(now.getTime() / 1000);
  const [hyp] = useLoad(() => loadHypnogram(), "r2-hypno");
  const [wk] = useLoad(() => loadWorkouts(2), "r2-workouts");
  const [st] = useLoad(loadStress, "r2-stress");
  const [hr] = useLoad(() => read(() => bound.noopWorkoutHr(start, Math.max(start + 60, nowTs))), `r2-hr-${start}`);
  const lanes = dayLanes(start, nowTs, value(hyp), value(wk) ?? [], value(st), value(hr) ?? []);
  const nothing = lanes.sleep.length + lanes.activity.length + lanes.stress.length + lanes.hr.length === 0;
  const loading = [hyp, wk, st, hr].some((l) => l.state === "loading");
  const marker = <span className="hx-now" style={{ left: `${lanes.now}%` }} aria-hidden="true" />;
  const peak = value(st)?.peak;
  return (
    <Card title="Your day so far" className="hx-day" accessory={onOpenDeep ? <Button size="small" variant="secondary" onClick={onOpenDeep}>Open Deep Timeline</Button> : undefined}>
      {nothing ? <PanelState load={loading ? { state: "loading" } : { state: "empty" }} what="today's timeline" emptyHint="Your day fills in here as the strap records sleep, workouts, stress and heart rate." /> : <>
        <div className="hx-lanes" role="img" aria-label={`Today so far: ${lanes.sleep.length ? "last night's sleep stages" : "no sleep record"}, ${lanes.activity.length} ${lanes.activity.length === 1 ? "workout" : "workouts"}, ${lanes.stress.length} hours of stress readings${lanes.hrRange ? `, heart rate ${lanes.hrRange[0]} to ${lanes.hrRange[1]} bpm` : ""}.`}>
          <span>Sleep</span><div className="hx-track">{lanes.sleep.map((s, i) => <i key={i} style={{ left: `${s.l}%`, width: `${s.w}%`, background: STAGE_VAR[s.stage] ?? STAGE_VAR.light }} />)}{marker}</div>
          <span>Activity</span><div className="hx-track">{lanes.activity.map((a, i) => <i key={i} style={{ left: `${a.l}%`, width: `${Math.max(a.w, .6)}%`, background: "var(--copper)" }} />)}{marker}</div>
          <span>Stress</span><div className="hx-track">{lanes.stress.map((s, i) => <i key={i} style={{ left: `${s.l}%`, width: `${s.w - .25}%`, background: BAND_VAR[s.band], opacity: .85 }} />)}{marker}</div>
          <span>Heart rate</span>
          <div className="hx-hr">
            {lanes.hr.length > 1 ? <svg viewBox="0 0 100 40" preserveAspectRatio="none" height={40}><path d={smoothPath(lanes.hr)} className="hx-hr__line" /></svg> : <span className="hx-s">No heart rate yet today</span>}
            {marker}
          </div>
          <span />
          <div className="hx-axis" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
        </div>
        <ul className="hx-legend" aria-hidden="true">
          <li><i style={{ background: STAGE_VAR.deep }} />Deep</li><li><i style={{ background: STAGE_VAR.rem }} />REM</li><li><i style={{ background: STAGE_VAR.light }} />Light</li>
          <li><i style={{ background: "var(--copper)" }} />Workout</li><li><i style={{ background: BAND_VAR.calm }} />Calm</li><li><i style={{ background: BAND_VAR.high }} />High stress</li>
        </ul>
        {peak?.level != null && <p className="hx-take">Stress peaked at {hourLabel(peak.hour)} ({BAND_WORD[peak.band ?? "calm"].toLowerCase()}, {peak.level.toFixed(1)} of 3).</p>}
      </>}
    </Card>
  );
}

// ── Today › Needs you (the in-app notices, same rules and preferences as before) ──
export function NeedsYouCard({ go }: { go?: HealthGo }) {
  const [stress] = useLoad(loadStress, "r2-needs-stress");
  const [ill] = useLoad(loadIllness, "r2-needs-illness");
  const [prefs] = useNotifPrefs();
  const extra = useAlertExtra();
  const alerts = inAppAlerts({ stress: value(stress), illness: value(ill), ...extra, ...jstClock() }).filter((a) => prefs[a.id as keyof typeof prefs] !== false);
  const action: Record<string, ReactNode> = go ? {
    illness: <Button size="small" variant="secondary" onClick={() => go("body", "health")}>Why</Button>,
    stress: <Button size="small" variant="secondary" onClick={() => go("body", "breathe")}>Breathe</Button>,
    debt: <Button size="small" variant="secondary" onClick={() => go("sleep")}>Sleep</Button>,
    journal: <Button size="small" variant="secondary" onClick={() => go("insights", "moves")}>Journal</Button>,
  } : {};
  return (
    <Card title="Needs you" accessory={alerts.length > 0 ? <span className="hx-s">{alerts.length} now</span> : undefined}>
      {alerts.length === 0 ? <p className="hx-k">Nothing needs you right now.</p> : (
        <ul className="hx-rows" aria-label="Needs you">
          {alerts.map((a) => (
            <li key={a.id}><div className="hx-rows__main"><Badge tone={a.tone}>{a.title}</Badge><span className="hx-s">{a.body}</span></div>{action[a.id]}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ── Today › Quick log: water, coffee, and the way into the journal and workouts ──
const WATER_GOAL = 2000; // NOOP's default daily water goal (ml)
const CAFFEINE_LIMIT = 400; // mg, the common daily upper limit for adults
export function QuickLogCard({ go }: { go?: HealthGo }) {
  const [rows, setRows] = useState<IntakeEntry_Serialize[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void Promise.resolve().then(() => bound.noopIntakeLog()).then((r) => setRows((cur) => (cur.length ? cur : r)), () => undefined); }, []);
  const t = intakeToday(rows);
  const lastCaffeine = rows.filter((r) => r.kind === "caffeine" && jstDay(new Date(r.ts * 1000)) === jstDay(new Date())).sort((a, b) => b.ts - a.ts)[0];
  const add = (kind: "water" | "caffeine", amount: number) => void bound.noopIntakeAdd(kind, amount).then((r) => { setRows(r); setErr(null); }, (e) => setErr(friendlyError(e, "Couldn't save that. Try again in a moment.", "intake")));
  return (
    <Card title="Quick log">
      <div className="hx-ql">
        <button type="button" onClick={() => add("water", 250)}><Droplet aria-hidden="true" />Water<small>250 ml</small></button>
        <button type="button" onClick={() => add("caffeine", 80)}><Coffee aria-hidden="true" />Coffee<small>80 mg caffeine</small></button>
        <button type="button" onClick={() => go?.("insights", "moves")} disabled={!go}><NotebookPen aria-hidden="true" />Journal<small>Today&apos;s questions</small></button>
        <button type="button" onClick={() => go?.("training", "sessions")} disabled={!go}><Plus aria-hidden="true" />Workout<small>Log one in Training</small></button>
      </div>
      <div className="hx-ql__bars">
        <div><div className="hx-flex"><span className="hx-k">Water</span><span className="hx-sp" /><span className="hx-d">{t.waterMl.toLocaleString("en-US")} / {WATER_GOAL.toLocaleString("en-US")} ml</span></div>
          <div className="hx-bar" role="meter" aria-label="Water today" aria-valuemin={0} aria-valuemax={WATER_GOAL} aria-valuenow={t.waterMl}><i style={{ width: `${Math.min(100, (t.waterMl / WATER_GOAL) * 100)}%`, background: "var(--sys-teal)" }} /></div></div>
        <div><div className="hx-flex"><span className="hx-k">Caffeine</span><span className="hx-sp" /><span className="hx-d">{t.caffeineMg} mg{lastCaffeine ? ` · last ${new Date(lastCaffeine.ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" })}` : ""}</span></div>
          <div className="hx-bar" role="meter" aria-label="Caffeine today" aria-valuemin={0} aria-valuemax={CAFFEINE_LIMIT} aria-valuenow={t.caffeineMg}><i style={{ width: `${Math.min(100, (t.caffeineMg / CAFFEINE_LIMIT) * 100)}%`, background: "var(--copper)" }} /></div></div>
      </div>
      {err && <p className="hx-s" role="status">{err}</p>}
    </Card>
  );
}

/** The one row the round-2 Today adds, between the Summary cards and Last 14 days (Taisun's pick 2). */
export function TodayRow({ go, onOpenDeep }: { go?: HealthGo; onOpenDeep?: () => void }) {
  return (
    <div className="hx-today">
      <div className="hx-row hx-row--g2"><DayTimelineCard onOpenDeep={onOpenDeep} /><NeedsYouCard go={go} /></div>
      <QuickLogCard go={go} />
    </div>
  );
}

export function MonitorTiles({ rows }: { rows: MonitorRow[] }) {
  return (
    <div className="hx-tiles" aria-label="Health monitor">
      {rows.map((r) => {
        const delta = r.latest != null && r.first != null && r.values.length > 1 ? r.latest - r.first : null;
        return (
          <div key={r.key} className="hx-tile">
            <span className="hx-k">{r.label}</span>
            <p className="hx-num hx-num--m">{r.latest == null ? "—" : r.latest.toFixed(r.digits)}{r.latest != null && r.unit && <small>{r.unit}</small>}</p>
            <span className="hx-s">{r.latest == null ? "Not enough data yet" : delta == null ? r.day ?? "" : `${delta > 0 ? "▲" : delta < 0 ? "▼" : "≈"} ${Math.abs(delta).toFixed(r.digits)} since ${r.values.length} readings ago`}</span>
            {r.values.length > 1 && <Sparkline values={r.values.slice(-90)} label={`${r.label}, last ${Math.min(90, r.values.length)} readings`} />}
          </div>
        );
      })}
    </div>
  );
}

// ── Settings › Health data ──
const gb = (b: number) => `${(b / 1e9).toFixed(1)}`;
const TABLE_WORDS: Array<[RegExp, string, string]> = [[/^hrSample$/i, "Heart rate", "var(--accent)"], [/^rrInterval$/i, "Beat-to-beat (RR)", "var(--data-sleep)"], [/^dailyMetric$/i, "Daily scores", "var(--copper)"]];
export function storageGroups(s: StoreSummary): Array<{ label: string; rows: number; color: string }> {
  const out = new Map<string, { label: string; rows: number; color: string }>();
  for (const t of s.tables) {
    const hit = TABLE_WORDS.find(([re]) => re.test(t.name));
    const [label, color] = hit ? [hit[1], hit[2]] : ["Everything else", "var(--sys-teal)"];
    const cur = out.get(label) ?? { label, rows: 0, color };
    cur.rows += t.rows; out.set(label, cur);
  }
  return [...out.values()].filter((g) => g.rows > 0);
}
export function StorageCard() {
  const [load, retry] = useLoad(() => read(() => bound.noopStoreSummary(), (s: StoreSummary) => s.tables.length === 0), "r2-store");
  const s = value(load);
  const groups = useMemo(() => (s ? storageGroups(s) : []), [s]);
  const total = groups.reduce((n, g) => n + g.rows, 0);
  return (
    <Card title="On this Mac">
      {!s ? <PanelState load={load} what="the health store" emptyHint="The store fills in after Import." onRetry={retry} /> : <>
        <p className="hx-num">{gb(s.bytes)}<small>GB</small></p>
        <span className="hx-k">{total.toLocaleString("en-US")} rows · {s.owner === "amara" ? "Amara's own health store" : "still read from NOOP's store"}</span>
        <div className="hx-stack-bar" role="img" aria-label={groups.map((g) => `${g.label} ${g.rows.toLocaleString("en-US")} rows`).join(", ")}>{groups.map((g) => <i key={g.label} style={{ flex: g.rows, background: g.color }} />)}</div>
        <ul className="hx-legend" aria-hidden="true">{groups.map((g) => <li key={g.label}><i style={{ background: g.color }} />{g.label}<b>{g.rows >= 1e6 ? `${(g.rows / 1e6).toFixed(1)} M` : g.rows.toLocaleString("en-US")}</b></li>)}</ul>
        <HealthExport />
      </>}
    </Card>
  );
}

/** One CSV of every daily number in the store (healthExport.ts), saved where you pick on this Mac. */
export function HealthExport() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setMsg(null);
    try {
      const cols = exportColumns(await bound.noopMetricCatalog());
      if (!cols.length) { setMsg("Nothing to export yet: the store has no daily numbers."); return; }
      const series = await Promise.all(cols.map((c) => bound.noopMetricAny(c.key, c.source, EXPORT_DAYS)));
      const built = healthCsv(cols.map((c, i) => ({ header: c.header, points: series[i] })));
      const path = await bound.noopSaveCsv(exportName(jstDay(new Date())), built.text);
      setMsg(savedLine(path, built));
    } catch (e) {
      setMsg(friendlyError(e, "Couldn't export your health data. Try again in a moment.", "health csv"));
    } finally { setBusy(false); }
  };
  return (
    <div className="hx-flex hx-export">
      <Button variant="secondary" size="small" icon={Download} loading={busy} onClick={() => void run()}>Export CSV</Button>
      <span className="hx-s" role="status">{msg ?? "Every daily number, one row per day. Raw heart-rate seconds aren't included."}</span>
    </div>
  );
}

export type TakeoverStep = { label: string; detail: string; done: boolean };
export function takeoverSteps(imported: boolean, sync: WhoopSyncStatus_Serialize | null): TakeoverStep[] {
  const owns = !!sync?.amaraOwns;
  return [
    { label: "Import NOOP history", detail: imported ? "Done · runs on this Mac" : "Use Import all history above", done: imported },
    { label: "Two weeks side by side", detail: "Amara's and NOOP's scores compared", done: owns },
    { label: "Amara takes the strap", detail: owns ? "Amara owns the strap" : "Only with your written OK", done: owns },
    { label: "Delete NOOP", detail: "After the checklist", done: false },
  ];
}
export function TakeoverStepper() {
  const [sync, setSync] = useState<WhoopSyncStatus_Serialize | null>(null);
  const [imported, setImported] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => bound.whoopSyncStatus()).then(setSync, () => undefined);
    void Promise.resolve().then(() => bound.noopStoreSummary()).then((s) => setImported(s.owner === "amara"), () => undefined);
  }, []);
  const steps = takeoverSteps(imported, sync);
  const current = steps.findIndex((s) => !s.done);
  return (
    <Card title="Strap takeover" accessory={<span className="data-tag">Step {current === -1 ? steps.length : current + 1} of {steps.length}</span>}>
      <ol className="hx-steps">
        {steps.map((s, i) => <li key={s.label} data-done={s.done || undefined} data-current={i === current || undefined}><span className="hx-steps__dot" aria-hidden="true">{i + 1}</span><b>{s.label}</b><span className="hx-s">{s.detail}</span></li>)}
      </ol>
    </Card>
  );
}

