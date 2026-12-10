import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { askMore } from "../amaraTake/takeView";
import { invokeBound, loadKv, saveKv } from "../bridge";
import { hoursMinutes } from "../lib/mindBodyDeep";
import type { BodyState } from "../types";
import { Button, Card, DataTag, Dialog, PageHero, SegmentedControl, StatusText, wiredTag, type StatusKind } from "../ui";
import type { Wired } from "../lib/sampleAdapters";
import { COLOR, laneFor } from "../neuro/LiveSignal";
import { RETENTION_DAYS, type BandName, type RecordingListItem, type RecordingsAdapter, type RemoveOutcome, type SessionSeries, type WindowSecs } from "../neuro/recordings";
import { SignalLanes } from "../neuro/SignalLanes";
import { useBioRecords } from "../neuro/bio/bioStore";
import type { BioRecord } from "../neuro/bio/engine";
import { feedbackProtocol } from "../neuro/feedbackProtocols";
import { cardFacts, sparkPath, type SessionCard } from "../neuro/sessionSummary";
import { SessionReport } from "./SessionReport";
import "../neuro/Recordings.css";
import "./MindBodyScreen.css";

/** design-1110e E1–E8, E11, E12: Neuro history as recordings. Data only through RecordingsAdapter. */
const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const longFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
export const clock = (secs: number) => { const s = Math.max(0, secs); const m = Math.floor(s / 60); const r = s - m * 60; return `${String(m).padStart(2, "0")}:${r.toFixed(r % 1 ? 1 : 0).padStart(r % 1 ? 4 : 2, "0")}`; };
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const BAND_TITLE: Record<BandName, string> = { delta: "Delta", theta: "Theta", alpha: "Alpha", beta: "Beta", gamma: "Gamma" };
/** The band with the most power over the whole session, from the saved series; a dash when there is none. */
export function strongestBand(series: Wired<SessionSeries>): string {
  if (series.state === "unwired") return "—";
  const avg = (Object.keys(series.value.bands) as BandName[]).map((b) => { const v = series.value.bands[b]; return [b, v.length ? v.reduce((a, x) => a + x, 0) / v.length : -1] as const; });
  const best = avg.reduce((a, b) => (b[1] > a[1] ? b : a), avg[0]);
  return best && best[1] > 0 ? BAND_TITLE[best[0]] : "—";
}
export const length = (secs: number) => { if (secs < 60) return `${secs} s`; const m = Math.floor(secs / 60), s = secs % 60; return s ? `${m} min ${s} s` : `${m} min`; };
const whole = (v: number | null) => (v == null ? "—" : String(Math.round(v)));

export function ChannelBadge({ item }: { item: Pick<RecordingListItem, "channels" | "aux">; short?: boolean }) {
  const five = item.channels.length === 5;
  return <span className="rec-badge" {...(five ? { "data-aux": "" } : {})}><b>{item.channels.length}</b> channels{five ? " · AUX" : ""}</span>;
}
const RAW: Record<RecordingListItem["raw"], [StatusKind, string]> = { available: ["ok", "Raw EEG"], recording: ["wait", "Recording"], "summary-only": ["off", "Summary only"], missing: ["fail", "Raw file missing"] };
function rawStatus(r: RecordingListItem): [StatusKind, string] {
  if (r.retention === "expiring") return ["risk", `Over ${RETENTION_DAYS} days · needs your OK`];
  const [k, t] = RAW[r.raw];
  return r.raw === "available" && (r.hasHeart || r.hasMotion) ? [k, "EEG + heart + motion"] : [k, t];
}

export type Filter = "all" | "4" | "5" | "training" | "hemisync" | "recording";
/** Mock-up 17: the rail filters by kind of session. Hemi-Sync = linked to a Hemi-Sync track (Hemi-Sync's own list), Training = a protocol ran, Recordings = neither. */
export function kindOf(r: Pick<RecordingListItem, "id" | "protocol" | "sessionId">, hemi: ReadonlySet<string>, bio: ReadonlyMap<string, unknown> = new Map()): "training" | "hemisync" | "recording" {
  // Hemi-Sync links the Muse session id; a replay recording is listed by its file name, so match either.
  const has = (set: { has(k: string): boolean }) => set.has(r.id) || (r.sessionId != null && set.has(r.sessionId));
  // A biofeedback session (decision 0082) is training too: Heart, Breath or Body drove the sound.
  return has(hemi) ? "hemisync" : r.protocol || has(bio) ? "training" : "recording";
}
export function useHemiIds(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { let alive = true; invokeBound<Array<{ id: string }>>("hemisync_sessions").then((r) => { if (alive && Array.isArray(r)) setIds(new Set(r.map((x) => x.id))); }, () => undefined); return () => { alive = false; }; }, []);
  return ids;
}

/** Round 4 mock-up 17: the recordings as a rail beside the open recording (the table stays for its own page). */
export function RecordingsRail({ list, selectedId, onOpen, filter, onFilter, cards }: { list: Wired<RecordingListItem[]>; selectedId: string | null; onOpen: (id: string) => void; filter: Filter; onFilter: (filter: Filter) => void; /** N4: each session's card (mode, protocol, birds, calm time, clean %, score). */ cards?: ReadonlyMap<string, SessionCard> }) {
  const hemi = useHemiIds();
  const bio = useBioRecords();
  if (list.state === "unwired") return <Card title="Recordings" accessory={wiredTag(list)}><p className="rec-note">Recordings appear here once sessions are saved.</p></Card>;
  const kind = filter === "training" || filter === "hemisync" || filter === "recording" ? filter : "all";
  const rows = list.value.filter((r) => kind === "all" || kindOf(r, hemi, bio) === kind);
  return (
    <Card title="Recordings" headingLevel={2} className="rec-card nx-rail" accessory={<span className="mb-face__aside">newest first</span>}>
      <SegmentedControl label="Kind of session" size="small" value={kind} options={[{ value: "all", label: "All" }, { value: "training", label: "Training" }, { value: "hemisync", label: "Hemi-Sync" }, { value: "recording", label: "Recordings" }]} onChange={(v) => onFilter(v as Filter)} />
      <ul className="nx-rail__list" aria-label="Recordings">
        {rows.map((r) => {
          const [kind, text] = rawStatus(r);
          const card = cards?.get(r.id) ?? null;
          const title = card ? `${card.modeLabel}${card.protocolName ? ` · ${card.protocolName}` : ""}` : r.protocol ?? bioLabel(bio.get(r.sessionId ?? r.id)) ?? "Muse session";
          const facts = card ? cardFacts(card) : [];
          const spark = card ? sparkPath(card.score, 64, 21) : "";
          return (
            <li key={r.id}>
              {/* N4 (mock-up 01): mode · protocol, when and how long, the soundscape and signal facts, a tiny score line. */}
              <button type="button" className="nx-rail__row" aria-pressed={r.id === selectedId} data-old={r.retention === "expiring" ? "" : undefined} data-mode={card?.mode} onClick={() => onOpen(r.id)}>
                <span className="nx-rail__t"><b>{title}</b><small>{dateFmt.format(new Date(r.startedAt))} · {r.raw === "recording" ? "Recording now" : length(r.durationSecs)} · {r.channels.length} channels</small>
                  {facts.length > 0 && <small className="nx-rail__facts">{facts.join(" · ")}</small>}</span>
                <span className="nx-rail__v">
                  <span className="nx-rail__spark">{spark ? <svg viewBox="0 0 64 21" aria-hidden="true"><path d={spark} /></svg> : null}<span className="nx-rail__score" aria-label={card?.avgScore == null ? "No score" : `${card.scoreKind === "protocol" ? "Score" : "Calm"} ${card.avgScore}`}>{card?.avgScore ?? (r.timeInTarget != null ? `${Math.round(r.timeInTarget)}%` : whole(r.avgCalm))}</span></span>
                  <StatusText kind={kind}>{text}</StatusText>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!rows.length && kind !== "all" && <p className="rec-note">No {kind === "training" ? "training sessions" : kind === "hemisync" ? "Hemi-Sync sessions" : "plain recordings"} yet.</p>}
      <p className="rec-note">5 channels means the back-of-head (occipital) electrode was detected automatically.</p>
    </Card>
  );
}

export const RETENTION_KEPT_KEY = "recordings-retention-kept";
const parseKept = (raw: string | null): string[] => {
  try { const v = raw ? JSON.parse(raw) as unknown : []; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
};

/** E12: 90-day retention that never deletes on its own. Removal only through the dialog, only what was ticked. */
export function RetentionCard({ adapter }: { adapter: RecordingsAdapter }) {
  const state = adapter.retention();
  const expiring = state.state === "unwired" ? [] : state.value.expiring;
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState(false);
  // "Keep them" is remembered (the ids it was said for), so the banner stays dismissed on the next visit. A newer expiring recording asks again.
  const [keptIds, setKeptIds] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    loadKv(RETENTION_KEPT_KEY).then((raw) => { if (live) setKeptIds(parseKept(raw)); }, () => undefined);
    return () => { live = false; };
  }, []);
  const keepThem = () => {
    const ids = [...new Set([...keptIds, ...expiring.map((r) => r.id)])];
    setKept(true);
    setKeptIds(ids);
    saveKv(RETENTION_KEPT_KEY, JSON.stringify(ids)).catch(() => undefined);
  };
  const askAgain = expiring.some((r) => !keptIds.includes(r.id));
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(expiring.map((r) => r.id)));
  const [note, setNote] = useState<string | null>(null);
  const confirm = () => {
    const ids = expiring.filter((r) => ticked.has(r.id)).map((r) => r.id);
    setOpen(false);
    if (!ids.length) return;
    void adapter.removeConfirmed(ids, { confirmedByUser: true, at: new Date().toISOString() }).then(
      (result) => setNote(result.state === "unwired" ? "Removing recordings isn't available yet, so nothing was deleted." : result.state === "sample" ? `Sample data: nothing was deleted (${result.value.removed.length} would be removed).` : removedNote(result.value)),
      () => setNote("Nothing was removed: Amara couldn't reach the recordings. Try again."));
  };
  return (
    <Card title="Keep raw recordings" headingLevel={2} className="rec-card" accessory={<span className="rec-acc"><span className="rec-select">{RETENTION_DAYS} days</span>{wiredTag(state)}</span>}>
      {expiring.length > 0 && !kept && askAgain && !note && (
        <div className="rec-banner" role="note">
          <StatusText kind="risk"><b>{expiring.length} recording{expiring.length === 1 ? " is" : "s are"} older than {RETENTION_DAYS} days.</b></StatusText>
          <span>They will be removed only after you confirm; nothing is deleted on its own.</span>
          <span className="rec-banner__actions"><Button variant="secondary" size="small" onClick={keepThem}>Keep them</Button><Button variant="primary" size="small" onClick={() => setOpen(true)}>Review {expiring.length}</Button></span>
        </div>
      )}
      {note && <p className="rec-note" role="status">{note}</p>}
      <p className="rec-note">Recordings older than {RETENTION_DAYS} days get a &ldquo;needs your OK&rdquo; state and wait for you. Saving this setting needs wiring.</p>
      <Dialog open={open} title={`Remove ${expiring.length} recordings older than ${RETENTION_DAYS} days?`} confirmLabel={`Remove ${ticked.size} recording${ticked.size === 1 ? "" : "s"}`} cancelLabel="Keep all" destructive onConfirm={confirm} onCancel={() => setOpen(false)}>
        <p>These raw recordings would be deleted from this Mac. Their session summaries stay in history. This can&apos;t be undone.</p>
        <ul className="rec-check">
          {expiring.map((r) => (
            <li key={r.id}><label><input type="checkbox" checked={ticked.has(r.id)} onChange={(e) => setTicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(r.id); else next.delete(r.id); return next; })} /> {dateFmt.format(new Date(r.startedAt))} · {length(r.durationSecs)}</label></li>
          ))}
        </ul>
        <p>{state.state === "sample" ? <>{wiredTag(state)} </> : null}Nothing is removed until you press Remove.</p>
      </Dialog>
    </Card>
  );
}

/** "2 removed." plus what stayed and why (decision 0086). */
const removedNote = (r: RemoveOutcome) => `${r.removed.length} removed.${r.refused.length ? ` ${r.refused.length} kept: ${r.refused.map((x) => x.reason).filter((v, i, a) => a.indexOf(v) === i).join("; ")}.` : ""}`;

/**
 * Taisun 2026-12-10 (decision 0086): "make the neuro history deletable". Tick sessions (test runs and the like), then
 * confirm; only the ticked ones go, the one being recorded can't be ticked, and the files move to Amara's Deleted folder.
 */
export function DeleteSessionsCard({ adapter, label }: { adapter: RecordingsAdapter; label: (r: RecordingListItem) => string }) {
  const list = adapter.list();
  const items = list.state === "unwired" ? [] : list.value.filter((r) => r.raw !== "recording");
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const chosen = items.filter((r) => ticked.has(r.id));
  const n = chosen.length;
  const line = (r: RecordingListItem) => `${label(r)} · ${dateFmt.format(new Date(r.startedAt))} · ${length(r.durationSecs)}`;
  const confirm = () => {
    const ids = chosen.map((r) => r.id);
    setOpen(false);
    if (!ids.length) return;
    setBusy(true);
    adapter.removeConfirmed(ids, { confirmedByUser: true, at: new Date().toISOString(), wholeSession: true }).then((result) => {
      if (result.state === "unwired") setNote("Deleting sessions isn't available, so nothing was deleted.");
      else if (result.state === "sample") setNote(`Sample data: nothing was deleted (${result.value.removed.length} would be).`);
      else { setNote(removedNote(result.value).replace("removed", "deleted")); setTicked((prev) => new Set([...prev].filter((id) => !result.value.removed.includes(id)))); }
    }, () => setNote("Nothing was deleted: Amara couldn't reach the sessions. Try again.")).finally(() => setBusy(false));
  };
  return (
    <Card title="Delete sessions" headingLevel={2} className="rec-card" accessory={list.state === "sample" ? wiredTag(list) : undefined}>
      <p className="rec-note">Tick the sessions you don&apos;t want in your history, such as test runs. Nothing is deleted until you confirm.</p>
      {items.length === 0 ? <p className="rec-note">No saved sessions.</p> : (
        <ul className="rec-check" aria-label="Sessions to delete">
          {items.map((r) => (
            <li key={r.id}><label><input type="checkbox" checked={ticked.has(r.id)} disabled={busy} onChange={(e) => setTicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(r.id); else next.delete(r.id); return next; })} /> {line(r)}</label></li>
          ))}
        </ul>
      )}
      <Button variant="secondary" size="small" disabled={n === 0 || busy} onClick={() => { setNote(null); setOpen(true); }}>{n === 0 ? "Delete sessions" : `Delete ${n} session${n === 1 ? "" : "s"}`}</Button>
      {note && <p className="rec-note" role="status">{note}</p>}
      <Dialog open={open} title={`Delete ${n} session${n === 1 ? "" : "s"}?`} confirmLabel={`Delete ${n}`} cancelLabel="Keep them" destructive onConfirm={confirm} onCancel={() => setOpen(false)}>
        <p>These leave your Neuro history, with their raw recordings. The files move to the Deleted folder in Amara&apos;s data on this Mac, so they can still be put back.</p>
        <ul className="rec-check">{chosen.map((r) => <li key={r.id}>{line(r)}</li>)}</ul>
      </Dialog>
    </Card>
  );
}

const BAND_ORDER: Array<[BandName, string, string]> = [["delta", "Delta", "1–4 Hz"], ["theta", "Theta", "4–8 Hz"], ["alpha", "Alpha", "8–13 Hz"], ["beta", "Beta", "13–30 Hz"], ["gamma", "Gamma", "30–45 Hz"]];
const linePath = (vals: number[], h: number) => vals.map((v, i) => `${i ? "L" : "M"}${((i / Math.max(1, vals.length - 1)) * 1000).toFixed(1)},${(h - (v / 100) * h).toFixed(1)}`).join("");

/** Stacked band areas as polygon point lists, bottom band first. */
function stackPoints(s: SessionSeries, h: number): Array<[BandName, string]> {
  const n = s.bands.alpha.length; const x = (i: number) => ((i / Math.max(1, n - 1)) * 1000).toFixed(1); const y = (v: number) => (h - (v / 100) * h).toFixed(1);
  const out: Array<[BandName, string]> = []; let lower: number[] = Array.from({ length: n }, () => 0);
  for (const [k] of BAND_ORDER) {
    const upper = lower.map((l, i) => l + s.bands[k][i]);
    out.push([k, upper.map((u, i) => `${x(i)},${y(u)}`).concat(lower.map((l, i) => `${x(i)},${y(l)}`).reverse()).join(" ")]);
    lower = upper;
  }
  return out;
}

function BandChart({ s, at }: { s: SessionSeries; at: number }) {
  const n = s.bands.alpha.length; const h = 110;
  const shapes = stackPoints(s, h).map(([k, pts]) => <polygon key={k} points={pts} style={{ fill: `color-mix(in srgb, var(--band-${k}) 55%, transparent)`, stroke: `var(--band-${k})` }} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />);
  const idx = Math.min(n - 1, Math.round(at * (n - 1)));
  return (
    <>
      <svg className="rec-plot" viewBox={`0 0 1000 ${h}`} preserveAspectRatio="none" height={h} role="img" aria-label="Relative band power over the session">{shapes}<line className="rec-plot__ph" x1={at * 1000} x2={at * 1000} y1={0} y2={h} vectorEffect="non-scaling-stroke" /></svg>
      <div className="rec-legend">{BAND_ORDER.map(([k, name, range]) => <span key={k} style={{ ["--c" as string]: `var(--band-${k})` }}><i aria-hidden="true" />{name} <small>{range}</small> <b>{Math.round(s.bands[k][idx])}%</b></span>)}</div>
    </>
  );
}

function ScoresChart({ s, at }: { s: SessionSeries; at: number }) {
  const h = 80; const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const idx = Math.min(s.focus.length - 1, Math.round(at * (s.focus.length - 1)));
  return (
    <>
      <svg className="rec-plot" viewBox={`0 0 1000 ${h}`} preserveAspectRatio="none" height={h} role="img" aria-label="Focus and calm over the session">
        <line className="rec-plot__g" x1={0} x2={1000} y1={h / 2} y2={h / 2} vectorEffect="non-scaling-stroke" />
        <path d={linePath(s.focus, h)} fill="none" style={{ stroke: "var(--tone-accent-text)" }} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
        <path d={linePath(s.calm, h)} fill="none" style={{ stroke: "var(--copper-text)" }} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
        <line className="rec-plot__ph" x1={at * 1000} x2={at * 1000} y1={0} y2={h} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="rec-legend"><span style={{ ["--c" as string]: "var(--tone-accent-text)" }}><i aria-hidden="true" />Focus · avg <b>{Math.round(mean(s.focus))}</b></span><span style={{ ["--c" as string]: "var(--copper-text)" }}><i aria-hidden="true" />Calm · avg <b>{Math.round(mean(s.calm))}</b></span><span className="rec-legend__end">at playhead · focus <b>{Math.round(s.focus[idx])}</b> · calm <b>{Math.round(s.calm[idx])}</b></span></div>
    </>
  );
}

const SPANS: WindowSecs[] = [2, 5, 10, 30];
const ticksFor = (start: number, span: number) => Array.from({ length: 6 }, (_, i) => clock(start + (i * span) / 5).replace(/\.0$/, ""));

/** What the rest of the app knows about one session: its Hemi-Sync track and rating, the body context saved at its start, and the "What helped?" note. */
export type RecordingContext = {
  hemisync: { title: string; wave: string | null; rating: number | null; note: string | null } | null;
  body: BodyState | null;
  note: string | null;
};
const NO_CONTEXT: RecordingContext = { hemisync: null, body: null, note: null };
const num = (v: number | null | undefined, unit = "") => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v)}${unit}` : "—");

const BIO_MODE: Record<string, string> = { heart: "Heart", breath: "Breath", body: "Body", resonance: "Resonance" };
const BIO_SCAPE: Record<string, string> = { rain: "Rain", forest: "Forest", ocean: "Ocean", quiet: "Quiet" };
const bioLabel = (b: BioRecord | undefined) => (b ? `Feedback · ${BIO_MODE[b.mode] ?? b.mode}` : null);
const calmText = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s calm` : `${Math.round(s)} s calm`);
/** Decision 0082: what a heart/breath Feedback session measured, in one line. N3 records name their protocol and
 *  calm time; older records (no protocol) read as before. */
export function bioLine(b: BioRecord): string {
  const proto = b.protocol ? feedbackProtocol(b.protocol)?.name ?? null : null;
  const good = b.goodPct == null || proto ? null : `${b.goodPct}% ${b.mode === "body" ? "still" : b.mode === "breath" ? "of breaths in rhythm" : "at or under the goal"}`;
  const reward = b.scape === "ocean" ? "gull" : b.scape === "quiet" ? "bell" : "bird";
  return [`${BIO_MODE[b.mode] ?? b.mode} · ${proto ? `${proto} · ` : ""}${BIO_SCAPE[b.scape] ?? b.scape}`, typeof b.calmSeconds === "number" ? calmText(b.calmSeconds) : null, b.hrStart != null && b.hrEnd != null ? `heart ${b.hrStart} → ${b.hrEnd} bpm` : null, b.goalHr != null ? `goal ${b.goalHr} bpm` : null, good, `${b.birds} ${reward}${b.birds === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
}

function ContextCard({ item, context }: { item: RecordingListItem; context: RecordingContext }) {
  const { hemisync, body, note } = context;
  const bio = useBioRecords().get(item.sessionId ?? item.id) ?? null;
  const chips = [
    ...(bio ? [{ label: "Feedback", value: bioLine(bio) }, ...(bio.note ? [{ label: "What helped (feedback)", value: bio.note }] : [])] : []),
    { label: "Focus", value: whole(item.avgFocus) }, { label: "Calm", value: whole(item.avgCalm) }, { label: "Length", value: length(item.durationSecs) },
    ...(hemisync ? [{ label: "Hemi-Sync", value: hemisync.title }, ...(hemisync.rating != null ? [{ label: "Rating", value: `${hemisync.rating}/5` }] : [])] : []),
    ...(body?.recovery != null ? [{ label: "Recovery that day", value: `${Math.round(body.recovery)}%` }] : []),
    ...(note ? [{ label: "What helped", value: note }] : []),
  ];
  const ask = () => askMore({ from: "Neuro sessions", chips, sample: false, question: `What stands out about my Muse session on ${dateFmt.format(new Date(item.startedAt))}${hemisync ? `, with ${hemisync.title}` : ""}?` });
  return (
    <Card title="This session" headingLevel={2} className="rec-card" accessory={<Button variant="secondary" size="small" onClick={ask}>Ask Amara ›</Button>}>
      {hemisync ? (
        <p className="rec-note" data-testid="rec-hemisync">Hemi-Sync: <b>{hemisync.title}</b>{hemisync.wave ? ` · ${hemisync.wave}` : ""} · {hemisync.rating == null ? "not rated yet" : `rated ${hemisync.rating} of 5`}{hemisync.note ? `. “${hemisync.note}”` : ""}</p>
      ) : <p className="rec-note">No Hemi-Sync track was linked to this session.</p>}
      {bio && <p className="rec-note" data-testid="rec-bio">Feedback: <b>{bioLine(bio)}</b>{bio.note ? `. “${bio.note}”` : ""}</p>}
      {body ? (
        <dl className="mb-also" aria-label="Body context at the start of this session">
          <div><dt>Recovery</dt><dd>{num(body.recovery, "%")}</dd></div>
          <div><dt>HRV</dt><dd>{num(body.hrv_ms, " ms")}</dd></div>
          <div><dt>Resting HR</dt><dd>{num(body.resting_hr, " bpm")}</dd></div>
          <div><dt>Sleep before</dt><dd>{typeof body.sleep_minutes === "number" ? hoursMinutes(body.sleep_minutes) : "—"}</dd></div>
        </dl>
      ) : <p className="rec-note">No body context was saved for this session.</p>}
    </Card>
  );
}

/** E2–E6, E8, E11: one recording, every channel stacked, scrub and zoom with a shared playhead. */
export function RecordingDetail({ item, adapter, onBack, context = NO_CONTEXT, embedded = false, card = null, noteId }: { item: RecordingListItem; adapter: RecordingsAdapter; onBack: () => void; context?: RecordingContext; /** Round 4: beside the rail, with an h2 and no breadcrumb. */ embedded?: boolean;
  /** N4: the session's report (score over time, artifacts, calibration, estimates, label, postcard slot). */ card?: SessionCard | null; /** The id its label (note) is saved under. */ noteId?: string }) {
  const total = Math.max(1, item.durationSecs);
  const [span, setSpan] = useState<WindowSecs>(5);
  const [pos, setPos] = useState(() => Math.min(Math.max(0, total * 0.37), Math.max(0, total - 5)));
  const [playing, setPlaying] = useState(false);
  const start = Math.min(pos, Math.max(0, total - span));
  const win = useMemo(() => adapter.window(item.id, Math.round(start * 4) / 4, span), [adapter, item.id, start, span]);
  const body = useMemo(() => adapter.body(item.id, Math.round(start * 4) / 4, span), [adapter, item.id, start, span]);
  const series = useMemo(() => adapter.series(item.id), [adapter, item.id]);
  const contact = adapter.contact(item.id);
  const at = Math.min(1, (start + span * 0.48) / total);
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => setPos((p) => { const next = p + 0.25; if (next >= total - span) { setPlaying(false); return total - span; } return next; }), 250);
    return () => window.clearInterval(t);
  }, [playing, total, span]);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const i = SPANS.indexOf(span);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setPos((p) => Math.max(0, Math.min(total - span, p + (e.key === "ArrowRight" ? span / 2 : -span / 2)))); }
    else if ((e.key === "+" || e.key === "=") && i > 0) setSpan(SPANS[i - 1]);
    else if (e.key === "-" && i < SPANS.length - 1) setSpan(SPANS[i + 1]);
  };
  const five = item.channels.length === 5;
  const goodCount = contact.state === "unwired" ? null : Object.values(contact.value).filter((c) => c === "good").length;
  const tag = win.state === "unwired" ? null : wiredTag(win);
  return (
    <div className={embedded ? "rec-detail" : "sessions page-inset rec-page"}>
      {embedded ? (
        /* Mock-up 17: the recording's summary in one card: six tiles, then sensor contact. */
        <section className="mb-section nx-card rec-sum" aria-labelledby="rec-sum-title">
          <h2 id="rec-sum-title" className="nx-sec__title">Recording · {dateFmt.format(new Date(item.startedAt))}</h2>
          <ul className="rec-sum__tiles" aria-label="Recording summary">
            {([
              ["Started", timeFmt.format(new Date(item.startedAt)), false],
              ["Length", length(item.durationSecs), false],
              ["Protocol", item.protocol ?? "Just record", false],
              ["Time in target", item.timeInTarget == null ? "—" : `${Math.round(item.timeInTarget)}%`, item.timeInTarget != null],
              ["Avg focus · calm", `${whole(item.avgFocus)} · ${whole(item.avgCalm)}`, false],
              ["Strongest band", strongestBand(series), strongestBand(series) !== "—"],
            ] as Array<[string, string, boolean]>).map(([k, v, hi]) => <li key={k} className="nx-tile"><span className="mb-face__note">{k}</span><b className="nx-num" data-hi={hi ? "" : undefined}>{v}</b></li>)}
          </ul>
          <div className="rec-sum__contact"><span className="mb-face__note">Sensor contact</span>
            {contact.state === "unwired" ? <span className="nx-st" data-tone="none"><i aria-hidden="true" />Not recorded for this session</span>
              : item.channels.map((c) => { const v = contact.value[c] ?? "none"; return <span key={c} className="nx-st" data-tone={v === "good" ? "good" : v === "fair" ? "mid" : v === "poor" ? "bad" : "none"}><i aria-hidden="true" />{c} {v === "none" ? "no signal" : v}</span>; })}
            <span className="nx-st" data-tone="none"><i aria-hidden="true" />{five ? "AUX detected" : "AUX not detected"}</span>
          </div>
          <p className="mb-face__note">{longFmt.format(new Date(item.startedAt))} · Muse · 256 Hz · {item.channels.length} channels{goodCount != null ? ` · ${goodCount} of ${item.channels.length} with good contact` : ""}</p>
        </section>
      ) : <>
      <div className="rec-crumb"><Button variant="plain" size="small" onClick={onBack}>‹ Sessions</Button><span>› {dateFmt.format(new Date(item.startedAt))}</span></div>
      <PageHero title="Recording" statement={`${length(item.durationSecs)} · ${item.protocol ?? "Muse session"}`}
        detail={<span className="rec-hero-line">{longFmt.format(new Date(item.startedAt))} · Muse · 256 Hz <ChannelBadge item={item} />{five ? <span className="rec-note">AUX detected</span> : null}{wiredTag(adapter.list())}</span>} />
      </>}
      {!embedded && <ul className="rec-strip" aria-label="Session summary">
        <li className="rec-tile"><span className="rec-tile__k">Avg focus</span><span className="rec-tile__v">{whole(item.avgFocus)}</span><span className="rec-tile__s">of 100</span></li>
        <li className="rec-tile"><span className="rec-tile__k">Avg calm</span><span className="rec-tile__v">{whole(item.avgCalm)}</span><span className="rec-tile__s">{item.calmPct == null ? "" : `calm ${Math.round(item.calmPct)}% of the time`}</span></li>
        <li className="rec-tile"><span className="rec-tile__k">Time in target</span><span className="rec-tile__v">{item.timeInTarget == null ? "—" : `${Math.round(item.timeInTarget)}%`}</span><span className="rec-tile__s" /></li>
        <li className="rec-tile"><span className="rec-tile__k">Contact</span><span className="rec-tile__v">{goodCount == null ? "—" : `${goodCount} of ${item.channels.length} good`}</span><span className="rec-tile__s">{contact.state === "unwired" ? <DataTag kind="wire" /> : five ? "Occipital AUX found automatically" : wiredTag(contact)}</span></li>
      </ul>}

      {card && <SessionReport card={card} noteId={noteId ?? item.sessionId ?? item.id} note={context.note} />}
      <ContextCard item={item} context={context} />

      <Card title="Raw EEG · µV" headingLevel={2} className="rec-card" accessory={<span className="rec-acc"><ChannelBadge item={item} />{win.state !== "unwired" && <span className="rec-pills"><SegmentedControl label="Window" size="small" value={String(span)} options={SPANS.map((s) => ({ value: String(s), label: `${s} s` }))} onChange={(v) => setSpan(Number(v) as WindowSecs)} /></span>}{tag}</span>}>
        {win.state === "unwired"
          ? <div className="rec-wire"><span><DataTag kind="wire" /> {item.raw === "summary-only" ? "This session was saved before raw recording existed; it has its summary only." : "Raw EEG for this session is saved on this Mac, but Nexus can't read it back yet."}</span><small>Reading a window of samples per channel needs a read-only command. Until then this page shows the session summary.</small></div>
          : (
            <>
              <div className="rec-keys">
                <SignalLanes lanes={win.value.lanes.map((l) => laneFor(l.channel, l.values, l.contact))} ticks={ticksFor(start, span)} height={five ? 52 : 58} playhead={0.48} caption={`${clock(start)} to ${clock(start + span)}`} />
              </div>
              <input className="rec-scrub" type="range" min={0} max={Math.max(0, total - span)} step={0.25} value={start} aria-label="Position in recording" aria-valuetext={`${clock(start)} of ${clock(total)}. Plus and minus zoom.`} onKeyDown={onKey} onChange={(e) => setPos(Number(e.target.value))} />
              <div className="rec-transport">
                <Button variant="secondary" size="small" onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</Button>
                <span><b>{clock(start + span * 0.48)}</b> / {clock(total)}</span>
                <span>← → step · + − zoom · drag to scrub</span>
                <span className="rec-transport__end">256 Hz · up to 900 points per lane</span>
              </div>
            </>
          )}
      </Card>

      <details className="rec-fold ui-card" {...(five ? { open: true } : {})}>
        <summary><span className="rec-fold__title">Heart and motion</span><span className="rec-acc">PPG 64 Hz · motion 52 Hz {body.state === "unwired" ? <DataTag kind="wire" /> : wiredTag(body)}</span></summary>
        {body.state === "unwired" || (!body.value.heart && !body.value.motion)
          ? <div className="rec-wire"><span>Heart (PPG) and motion aren&apos;t recorded yet.</span><small>The headset streams them live; saving them with the recording isn't available yet.</small></div>
          : (
            <>
              <SignalLanes scaleLabel={null} lanes={[
                ...(body.value.heart ? [{ key: "heart", name: "Heart", label: "Heart, PPG", where: "PPG · forehead", note: body.value.heart.bpm == null ? undefined : `${body.value.heart.bpm} bpm (estimate)`, color: "var(--landing-heart)", values: body.value.heart.values }] : []),
                ...(body.value.motion ? [{ key: "motion", name: "Motion", label: "Motion, accelerometer and gyro", where: "Accel + gyro", note: body.value.motion.events[0] ? `${body.value.motion.events[0].label} ${clock(body.value.motion.events[0].atSecs)}` : "Still", color: "var(--label-secondary)", values: body.value.motion.values }] : []),
              ]} ticks={ticksFor(start, span)} height={58} playhead={0.48} caption={`${clock(start)} to ${clock(start + span)}`} />
              <p className="rec-note">Same window and playhead as the EEG. Motion explains spikes in the EEG lanes; heart rate is an estimate, not a medical reading.</p>
            </>
          )}
      </details>

      <Card title="Band power · whole session" headingLevel={2} className="rec-card" accessory={<span className="rec-acc">Relative %, 1-second windows {series.state === "unwired" ? <DataTag kind="wire" /> : wiredTag(series)}</span>}>
        {series.state === "unwired" ? <div className="rec-wire"><span>Band power over time isn&apos;t stored. It will be computed from the saved raw EEG when a recording opens.</span></div> : <BandChart s={series.value} at={at} />}
      </Card>
      <Card title="Focus and calm" headingLevel={2} className="rec-card" accessory={<span className="rec-acc">0–100 · scored about twice a second {series.state === "unwired" ? <DataTag kind="wire" /> : wiredTag(series)}</span>}>
        {series.state === "unwired" ? <div className="rec-wire"><span>The focus and calm timeline is saved with the session, but Nexus doesn&apos;t read it back yet.</span></div> : <ScoresChart s={series.value} at={at} />}
      </Card>
      <p className="rec-note">Same ±100 µV scale on every lane. Not a medical measurement.</p>
    </div>
  );
}
export { COLOR };
