// The rest of NOOP's pages: workout heart-rate trace, add a nap, Explore (every metric), Compare overlay,
// Trends CSV export, What Moves You, Intelligence, local Backup, Your data fused (per day), editable
// Settings, notification preferences and the Test Centre. All local; nothing leaves this Mac.
import { Archive, Download, FlaskConical, Plus, RefreshCw } from "lucide-react";
import { formatMinutes } from "../lib/format";
import { useEffect, useMemo, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { BackfillReport_Serialize, BackupFile, ChargeView_Serialize, CheckResult, FusedRow, HrPoint, JournalEntry_Serialize, MetricKeyInfo_Serialize, MonitorPoint } from "../bindings.gen";
import { Badge, Button, Card, Figure, Figures, More, Select, TextField, Toggle } from "../ui";
import { TrendChart } from "../ui/charts/TrendChart";
import { rank, journalGroups, rankedSentence, type RankedEffect } from "./effects";
import { failureState, loadTrends, useLoad, type Load, type TrendsData } from "./noopData";
import { loadJournal } from "./noopMore";
import { PanelState } from "./PanelState";
import { StrapTests } from "./StrapTests";
import { learnedNote, learnedRows } from "./calibrationModel";
import { CONFIDENCE_WORD, confidenceTone, latestCurrent, pointsWord, skinWord } from "./chargeReasons";
import { editableSettings, jstDay, keyLabel, normalise, NOTIF_KEY, NOTIF_KINDS, NOTIF_RULES, notifPrefs, trendsCsv, type NotifPrefKey } from "./noopPagesModel";
import { METRICS } from "./trendsModel";
import { friendlyError } from "../lib/friendlyError";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const hhmm = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

// ── Workouts › heart-rate trace (route: NOOP's store keeps no GPS track, only distance) ──
export function WorkoutHrTrace({ startTs, endTs }: { startTs: number; endTs: number }) {
  const [load, retry] = useLoad(() => read(() => bound.noopWorkoutHr(startTs, endTs), (v: HrPoint[]) => v.length < 2), `hr-${startTs}`);
  const raw = live(load);
  if (!raw) return <PanelState load={load} what="heart rate for this workout" emptyHint="The strap had no heart rate for this window." onRetry={retry} />;
  const pts = raw.filter((p): p is { ts: number; bpm: number } => p.bpm != null);
  if (pts.length < 2) return <p className="fx-muted">The strap had no heart rate for this window.</p>;
  const bpm = pts.map((p) => p.bpm);
  const avg = bpm.reduce((a, b) => a + b, 0) / bpm.length;
  return (
    <figure className="fx-fig">
      <TrendChart values={bpm} labels={pts.map((p) => hhmm(p.ts))} lastLabel={hhmm(pts[pts.length - 1].ts)} unit="bpm" height={120} kind="line" smoothing={1} tone="you"
        format={(v) => String(Math.round(v))} label={`Heart rate ${hhmm(startTs)} to ${hhmm(endTs)} JST: average ${Math.round(avg)}, highest ${Math.round(Math.max(...bpm))} bpm`}
        readout={(i) => <><strong>{hhmm(pts[i].ts)}</strong><span><em>{Math.round(bpm[i])} bpm</em></span></>} />
      <figcaption className="fx-caption">Average {Math.round(avg)} bpm · Highest {Math.round(Math.max(...bpm))} bpm · GPS routes aren&apos;t kept in NOOP&apos;s data.</figcaption>
    </figure>
  );
}

// ── Sleep › add a nap (NOOP SleepView "Add a nap"); the body of the Add a nap sheet (fitness/SleepNaps) ──
export function NapForm({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const [f, setF] = useState({ day: jstDay(new Date()), from: "13:00", to: "13:30" });
  const [msg, setMsg] = useState<string | null>(null);
  const ts = (t: string) => Math.floor(Date.parse(`${f.day}T${t}:00+09:00`) / 1000);
  const save = () => void bound.noopNapAdd(ts(f.from), ts(f.to)).then((added) => { setMsg(added ? "Nap added. Its stages fill in after the next scoring run." : "There's already a sleep starting then."); if (added) onDone?.(); }, (e) => setMsg(friendlyError(e, "Couldn't add that nap. Try again in a moment.", "nap")));
  const mins = Math.round((ts(f.to) - ts(f.from)) / 60);
  return (
    <>
      <div className="ui-sheet__grid">
        <TextField label="Nap day" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
        <TextField label="Fell asleep (JST)" type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <TextField label="Woke (JST)" type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
      </div>
      <div className="ui-sheet__actions">
        <p role="status">{msg ?? (mins > 0 ? `${formatMinutes(mins)} nap` : "Woke must be after fell asleep.")}</p>
        {onCancel && <Button variant="secondary" size="small" onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" size="small" icon={Plus} disabled={!(mins > 0)} onClick={save}>Add nap</Button>
      </div>
    </>
  );
}

// ── Explore (NOOP Metric Explorer: every key) ──
export function ExplorePanel() {
  const [cat, retryCat] = useLoad(() => read(() => bound.noopMetricCatalog(), (v: MetricKeyInfo_Serialize[]) => v.length === 0), "catalog");
  const keys = live(cat) ?? [];
  const [pick, setPick] = useState<string>("");
  const cur = keys.find((k) => `${k.source}:${k.key}` === pick) ?? keys[0];
  const [series, setSeries] = useState<{ id: string; pts: MonitorPoint[] } | null>(null);
  const id = cur ? `${cur.source}:${cur.key}` : "";
  useEffect(() => {
    if (!cur) return;
    let on = true;
    void Promise.resolve().then(() => bound.noopMetricAny(cur.key, cur.source, 365)).then((pts) => { if (on) setSeries({ id, pts }); }, () => { if (on) setSeries({ id, pts: [] }); });
    return () => { on = false; };
  }, [cur, id]);
  const pts = series?.id === id ? series.pts.filter((p) => p.value != null) : null;
  return (
    <div className="fx" data-tab="explore">
      <Card title="Explore every metric" accessory={<span className="fx-muted">{keys.length} metrics</span>}>
        {keys.length === 0 && <PanelState load={cat} what="metrics" emptyHint="Metrics appear after NOOP's scoring has run on your history." onRetry={retryCat} />}
        {cur && <>
          <Select label="Metric" options={keys.map((k) => ({ value: `${k.source}:${k.key}`, label: `${keyLabel(k.key)} (${k.count} days)` }))} value={id} onChange={(e) => setPick(e.target.value)} />
          {pts == null && <p className="fx-state" role="status">Loading…</p>}
          {pts && pts.length < 2 && <p className="fx-muted">Not enough readings to chart.</p>}
          {pts && pts.length >= 2 && <TrendChart key={id} values={pts.map((p) => p.value as number)} labels={pts.map((p) => p.day.slice(5))} lastLabel={pts[pts.length - 1].day} height={168} kind="line" smoothing={pts.length > 90 ? 7 : 1} tone="you"
            format={(v) => (Math.abs(v) >= 100 ? String(Math.round(v)) : v.toFixed(1))} label={`${keyLabel(cur.key)}, ${pts.length} days, latest ${pts[pts.length - 1].value}`}
            readout={(i) => <><strong>{pts[i].day}</strong><span><em>{pts[i].value}</em></span></>} />}
        </>}
      </Card>
    </div>
  );
}

// ── Compare overlay: two lines on one chart, each scaled to its own range ──
export function OverlayChart({ a, b, aLabel, bLabel }: { a: number[]; b: number[]; aLabel: string; bLabel: string }) {
  if (a.length < 2) return null;
  const W = 320, H = 120;
  const line = (v: number[]) => normalise(v).map((y, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${(H - 6 - y * (H - 12)).toFixed(1)}`).join(" ");
  return (
    <figure className="fx-fig">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={`${aLabel} and ${bLabel} over ${a.length} days, each scaled to its own range`}>
        <polyline points={line(a)} fill="none" stroke="var(--accent)" strokeWidth="2" />
        <polyline points={line(b)} fill="none" stroke="var(--copper)" strokeWidth="2" strokeDasharray="5 3" />
      </svg>
      <ul className="fx-legend"><li><i style={{ background: "var(--accent)" }} aria-hidden="true" />{aLabel}</li><li><i style={{ background: "var(--copper)" }} aria-hidden="true" />{bLabel} (dashed)</li></ul>
    </figure>
  );
}

// ── Trends › CSV export ──
export function TrendsCsvButton({ data }: { data: TrendsData }) {
  const [msg, setMsg] = useState<string | null>(null);
  const save = () => {
    const cols = METRICS.map((m) => { const r = data[m.key]; return { key: m.key, points: r.status === "ready" ? r.points : [] }; });
    void bound.noopSaveCsv(`amara-trends-${jstDay(new Date())}.csv`, trendsCsv(cols)).then((p) => setMsg(p ? `Saved to ${p}` : null), (e) => setMsg(friendlyError(e, "Couldn't save the file. Try again in a moment.", "trends csv")));
  };
  return <span className="fx-import"><Button variant="secondary" size="small" icon={Download} onClick={save}>Export CSV</Button>{msg && <span className="fx-muted" role="status">{msg}</span>}</span>;
}

// ── What Moves You (NOOP BehaviorInsights + EffectRanker on journal answers) ──
const OUTCOMES = [{ key: "recovery", label: "Recovery" }, { key: "hrv", label: "HRV" }, { key: "sleep_total_min", label: "Sleep" }, { key: "rhr", label: "Resting heart rate" }] as const;
export function movesYou(journal: JournalEntry_Serialize[], trends: TrendsData): Array<RankedEffect & { label: string }> {
  const { yes, no } = journalGroups(journal);
  return OUTCOMES.flatMap((o) => {
    const r = trends[o.key];
    if (r.status !== "ready") return [];
    const by = new Map(r.points.filter((p) => p.value != null).map((p) => [p.day, p.value as number] as const));
    return rank(yes, no, by, o.label.toLowerCase()).map((e) => ({ ...e, label: o.label }));
  });
}
export function WhatMovesYouCard() {
  const [j] = useLoad(() => loadJournal(365), "moves-journal");
  const [t] = useLoad(loadTrends, "moves-trends");
  const rows = useMemo(() => { const jj = live(j), tt = live(t); return jj && tt ? movesYou(jj, tt) : null; }, [j, t]);
  return (
    <Card title="What moves you">
      {!rows && <PanelState load={live(j) ? t : j} what="journal and trends" emptyHint="Log journal answers for a couple of weeks and this fills in." />}
      {rows && rows.length === 0 && <p className="fx-muted">Not enough yes and no days yet. NOOP needs at least 5 of each for a question.</p>}
      {rows && rows.length > 0 && <ul className="fx-list" aria-label="What moves you">{rows.slice(0, 12).map((r) => (
        <li key={`${r.behavior}-${r.label}`} className="fx-item">
          <div className="fx-item__head"><h3 className="fx-item__title">{r.behavior} → {r.label}</h3><Badge tone={r.effect.significant ? "success" : "neutral"}>{r.effect.significant ? "Clear" : r.confidence === "solid" ? "Not clear yet" : "Building"}</Badge></div>
          <p className="fx-item__facts">{rankedSentence(r)}</p>
        </li>))}</ul>}
    </Card>
  );
}

// ── Intelligence (NOOP IntelligenceView: what the engine knows) ──
/** NOOP's Charge model inputs and weights, as its IntelligenceView explainer states them. */
export const CHARGE_MODEL: ReadonlyArray<readonly [string, number]> = [["Heart-rate variability", 55], ["Resting heart rate", 20], ["Rest quality", 15], ["Respiration", 5], ["Skin-temperature deviation", 5]];
export function IntelligenceCard() {
  const [s] = useLoad(() => read(() => bound.whoopScoreStatus()), "intel-status");
  const [cat] = useLoad(() => read(() => bound.noopMetricCatalog()), "intel-cat");
  const st = live(s), keys = live(cat) ?? [];
  const scored = keys.find((k) => k.key === "recovery");
  return (
    <Card title="Intelligence">
      <Figures className="fx-figures">
        <Figure label="NOOP engine" value={st ? (st.available ? (st.running ? "Scoring now" : "Ready") : "Not in this build") : "—"} />
        <Figure label="Scored days" value={scored ? scored.count : "—"} />
        <Figure label="Latest scored day" value={scored?.lastDay ?? "—"} />
        <Figure label="Metrics tracked" value={keys.length || "—"} />
      </Figures>
      <p className="fx-muted">Scores come from NOOP&apos;s own engine bundled inside Amara. Recompute from Settings › Health data.</p>
      <ChargeReasons />
      {/* design-1202 round 2: NOOP's "How this works" (IntelligenceView explainer): the engine's documented weights, not data. */}
      <h3 className="fx-item__title" style={{ marginTop: "var(--space-3)" }}>How Charge is weighed</h3>
      <ul className="fx-list" aria-label="Charge model">{CHARGE_MODEL.map(([label, pct]) => <li key={label} className="fx-item"><div className="fx-item__head"><span>{label}</span><span className="fx-item__when">about {pct}%</span></div></li>)}</ul>
      <p className="fx-muted">Charge weighs your HRV against your own baseline. Effort is a 0–100 heart-rate load from time in zones, and rest is staged from movement and heart rate, all from the strap&apos;s raw data on this Mac.</p>
    </Card>
  );
}

/** NOOP's per-day Charge confidence and "what shaped it" drivers (IntelligenceView By-Day), from Amara's Charge store. */
export function ChargeReasons() {
  const [n, setN] = useState(0);
  const [load] = useLoad(() => read(() => bound.noopChargeDetail(14)), `charge-${n}`);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const v: ChargeView_Serialize | null = live(load);
  const day = v ? latestCurrent(v.days) : null;
  const last: BackfillReport_Serialize | null = v?.last ?? null;
  const fill = () => {
    setBusy(true); setMsg(null);
    void bound.noopChargeBackfill().then((r) => { setMsg(r.ok ? `Filled in ${r.stored} day${r.stored === 1 ? "" : "s"}.` : friendlyError(r.error, "Couldn't fill in those days. Try again in a moment.", "charge backfill")); setN((x) => x + 1); }, (e) => setMsg(friendlyError(e, "Couldn't fill in those days. Try again in a moment.", "charge backfill"))).finally(() => setBusy(false));
  };
  const when = last?.at ? new Date(last.at * 1000).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST" : null;
  return (
    <section aria-label="Charge reasons">
      <div className="fx-item__head" style={{ marginTop: "var(--space-3)" }}>
        <h3 className="fx-item__title">{day ? `Why Charge was ${day.recovery == null ? "not scored" : `${Math.round(day.recovery)}%`} on ${day.day}` : "Why Charge is what it is"}</h3>
        {day && <Badge tone={confidenceTone(day.confidence)}>{CONFIDENCE_WORD[day.confidence] ?? day.confidence}</Badge>}
      </div>
      {day && day.drivers.length > 0 && <ul className="fx-list" aria-label="What shaped Charge">{day.drivers.map((d) => <li key={d.label} className="fx-item">
        <div className="fx-item__head"><span>{d.label}</span><span className="fx-item__when">{pointsWord(d.deltaPoints)}</span></div>
        <p className="fx-item__facts">{d.valueText}{d.baselineText ? ` · ${d.baselineText}` : ""} · {d.verdict}</p>
      </li>)}</ul>}
      {day && day.drivers.length === 0 && <p className="fx-muted">NOOP is still learning your baseline, so there are no reasons to show for this day yet.</p>}
      {day && skinWord(day.skinTempRel) && <p className="fx-muted">{skinWord(day.skinTempRel)}.</p>}
      {!day && <p className="fx-muted">{v?.running || busy ? "Filling in Charge reasons…" : "No Charge reasons yet. Amara fills them in once a day while it's open, by scoring a private copy of your health store with NOOP's engine and then deleting the copy."}</p>}
      <h3 className="fx-item__title" style={{ marginTop: "var(--space-3)" }}>What the engine has learned</h3>
      {v?.calibration ? <>
        <ul className="fx-list" aria-label="What the engine has learned">{learnedRows(v.calibration).map((r) => <li key={r.label} className="fx-item">
          <div className="fx-item__head"><span>{r.label}</span><span className="fx-item__when">{r.value}</span></div>
          <p className="fx-item__facts">{r.detail}</p>
        </li>)}</ul>
        <p className="fx-muted">{learnedNote(v.calibration)}</p>
      </> : <p className="fx-muted">{v ? "The health store can't be read right now, so the baselines aren't shown." : "Reading the baselines…"}</p>}
      <div className="fx-item__head">
        <span className="fx-muted" role="status">{msg ?? (last ? (last.ok ? `Last filled in ${when} · ${last.stored} days` : `Last try ${when}: ${last.error ?? "failed"}`) : "")}</span>
        <Button variant="secondary" size="small" icon={RefreshCw} loading={busy || !!v?.running} onClick={fill}>Fill in reasons</Button>
      </div>
    </section>
  );
}

// ── Backup (local only) ──
export function BackupCard() {
  const [list, setList] = useState<BackupFile[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void Promise.resolve().then(() => bound.noopBackups()).then(setList, () => undefined); }, []);
  const go = () => { setBusy(true); void bound.noopBackupNow().then((b) => { setList((l) => [b, ...l]); setMsg(`Saved ${b.name}.`); }, (e) => setMsg(friendlyError(e, "Couldn't back up the health store. Try again in a moment.", "health store backup"))).finally(() => setBusy(false)); };
  return (
    <Card title="Health store backup" accessory={<Button variant="secondary" size="small" icon={Archive} loading={busy} onClick={go}>Back Up Health Store</Button>}>
      <p className="fx-muted">A full copy of your health store, kept on this Mac in the health folder&apos;s backups. No cloud sync.</p>
      {msg && <p className="fx-muted" role="status">{msg}</p>}
      {list.length > 0 && <ol className="fx-timeline">{list.slice(0, 10).map((b) => <li key={b.name}>{b.name} · {((b.bytes ?? 0) / 1e9).toFixed(2)} GB</li>)}</ol>}
    </Card>
  );
}

// ── Your data, fused: one day, every source ──
const DEVICE_WORDS: Record<string, string> = { "my-whoop": "WHOOP strap", "my-whoop-noop": "NOOP scoring", "apple-health": "Apple Health", "noop-journal": "Journal" };
export function FusedDayCard() {
  const [day, setDay] = useState(() => jstDay(new Date(Date.now() - 86_400_000)));
  const [load, retry] = useLoad(() => read(() => bound.noopFusedDay(day), (v: FusedRow[]) => v.length === 0), `fused-${day}`);
  const rows = live(load) ?? [];
  return (
    <Card title="One day, every source" accessory={<TextField label="Day" hideLabel type="date" value={day} onChange={(e) => setDay(e.target.value)} />}>
      {rows.length === 0 && <PanelState load={load} what="records for this day" emptyHint="Nothing was recorded that day." onRetry={retry} />}
      {rows.length > 0 && <ul className="fx-list" aria-label="Records that day">{rows.map((r) => <li key={`${r.table}-${r.deviceId}`} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title">{keyLabel(r.table)}</h3><span className="fx-item__when">{DEVICE_WORDS[r.deviceId] ?? r.deviceId} · {r.rows.toLocaleString("en-US")}</span></div></li>)}</ul>}
    </Card>
  );
}

// ── Settings (editable where NOOP lets you) ──
export function SettingsCard() {
  const [load, retry] = useLoad(() => read(() => bound.noopSettings()), "settings");
  const [edits, setEdits] = useState<Record<string, boolean | number | string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const rows = editableSettings({ ...(live(load) ?? {}), ...edits });
  const set = (k: string, v: boolean | number | string) => void bound.noopSettingsSet(k, v).then(() => { setEdits((e) => ({ ...e, [k]: v })); setMsg(`Saved ${keyLabel(k)}.`); }, (e) => setMsg(friendlyError(e, `Couldn't save ${keyLabel(k)}. Try again in a moment.`, "noop settings")));
  return (
    <Card title="Settings">
      {rows.length === 0 && <PanelState load={load} what="settings" emptyHint="Import NOOP's settings in Settings › Health data." onRetry={retry} />}
      {rows.length > 0 && <More label={`${rows.length} settings you can change`}>
        <div className="fx-form">{rows.map(([k, v]) => typeof v === "boolean"
          ? <Toggle key={k} checked={v} onCheckedChange={(c) => set(k, c)}>{keyLabel(k)}</Toggle>
          : <TextField key={k} label={keyLabel(k)} inputMode={typeof v === "number" ? "decimal" : undefined} defaultValue={String(v)}
              onBlur={(e) => { const t = e.target.value; const nv = typeof v === "number" ? Number(t) : t; if (nv !== v && !(typeof nv === "number" && !Number.isFinite(nv))) set(k, nv); }} />)}</div>
      </More>}
      {msg && <p className="fx-muted" role="status">{msg}</p>}
    </Card>
  );
}

// ── Notification preferences ──
export function useNotifPrefs(): [Record<NotifPrefKey, boolean>, (id: NotifPrefKey, on: boolean) => void] {
  const [p, setP] = useState(() => notifPrefs(typeof localStorage === "undefined" ? null : localStorage.getItem(NOTIF_KEY)));
  const set = (id: NotifPrefKey, on: boolean) => setP((cur) => { const n = { ...cur, [id]: on }; try { localStorage.setItem(NOTIF_KEY, JSON.stringify(n)); } catch { /* private mode */ } return n; });
  return [p, set];
}
export function NotifPrefs({ prefs, onChange }: { prefs: Record<NotifPrefKey, boolean>; onChange: (id: NotifPrefKey, on: boolean) => void }) {
  return <More label="Which notifications to show"><div className="fx-form">
    {NOTIF_KINDS.map((k) => <Toggle key={k.id} checked={prefs[k.id]} onCheckedChange={(on) => onChange(k.id, on)}>{k.label}</Toggle>)}
    {NOTIF_RULES.map((k) => <Toggle key={k.id} checked={prefs[k.id]} disabled={k.id === "onlyWorn" && !prefs.system} onCheckedChange={(on) => onChange(k.id, on)}>{k.label}</Toggle>)}
    <p className="fx-muted">Mac notifications go out while Amara is open, each kind at most once a day. &ldquo;Worn&rdquo; means the strap recorded your heart rate in the last 90 minutes; strap battery notices don&apos;t wait for it.</p>
  </div></More>;
}

// ── Test Centre ──
export function TestCentreCard() {
  const [load, retry] = useLoad(() => read(() => bound.noopTestCentre(), (v: CheckResult[]) => v.length === 0), "testcentre");
  const rows = live(load) ?? [];
  const bad = rows.filter((r) => !r.ok).length;
  return (
    <Card title="Test Centre" accessory={<><Badge tone={rows.length ? (bad ? "warning" : "success") : "neutral"}>{rows.length ? (bad ? `${bad} to look at` : "All good") : "—"}</Badge><Button variant="secondary" size="small" icon={RefreshCw} onClick={retry}>Run again</Button></>}>
      {rows.length === 0 && <PanelState load={load} what="checks" emptyHint="No checks ran." onRetry={retry} />}
      {rows.length > 0 && <ul className="fx-list" aria-label="Checks">{rows.map((r) => <li key={r.name} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title"><FlaskConical aria-hidden="true" size={14} /> {r.name}</h3><span className="fx-item__when">{r.ok ? "OK" : "Check"} · {r.detail}</span></div></li>)}</ul>}
      <StrapTests />
    </Card>
  );
}

