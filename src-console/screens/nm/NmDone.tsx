/**
 * Prompt 33, mock-up 05-session-done: the saved bar (what happened, the steps, How did it feel?) and the full
 * session detail: six numbers, calm and focus start to finish, rest before → after, band power over the whole
 * session, the replay of raw EEG, heart and motion, body that morning, calibration, how it ran and your note.
 * Every value is read from what the session saved; a part that wasn't saved keeps its card and says so.
 */
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { invokeBound, loadKv, saveKv } from "../../bridge";
import type { CalibrationReport } from "../../bindings.gen";
import { NOTES_KEY, parseNotes, sessionNoteKey } from "../../neuro/goals";
import type { RecordingListItem, RecordingsAdapter, SessionSeries, WindowSecs } from "../../neuro/recordings";
import { calibrationFor, calmText, type SessionCard } from "../../neuro/sessionSummary";
import type { SessionSamples } from "../../neuro/sessionSamples";
import { SignalLanes } from "../../neuro/SignalLanes";
import { useSessionPostcard } from "../../neuro/mindscape/postcards";
import { laneFor } from "../../neuro/LiveSignal";
import type { RecordingContext } from "../RecordingsPanels";
import { BAND_COLOR, BAND_NAME, BAND_ORDER, NmCard, NmSeg, NmStat, NmSteps, linePath, type NmStep } from "./NmParts";
import { dayWord, timeOf } from "./NmHome";
import { BodyChips, askAbout, dec, detailTitle, kindOfCard, settledMinute, type SessionsModel } from "./NmSessions";

export const FEELS = ["Rough", "Meh", "OK", "Good", "Great"] as const;
export const feelKey = (sessionId: string) => `neurofeedback-feel:${sessionId}`;

/** The saved bar (mock-up 05). */
export function NmSavedBanner({ minutes, headline, steps, sessionId, actions, postcard }: { minutes: number | null; headline: string; steps: NmStep[]; sessionId: string | null; actions: ReactNode; /** N6: the Mindscape postcard this session just left. */ postcard?: string | null }) {
  const [feel, setFeel] = useState<string | null>(null);
  useEffect(() => { if (!sessionId) return; let alive = true; loadKv(feelKey(sessionId)).then((v) => { if (alive && v) setFeel(v); }, () => undefined); return () => { alive = false; }; }, [sessionId]);
  const pick = (f: string) => { setFeel(f); if (sessionId) saveKv(feelKey(sessionId), f).catch(() => undefined); };
  return (
    <section className="nm-card nm-saved-bar" data-tint="mint" role="status" aria-label="Session saved">
      <div className="nm-saved-bar__what">
        <span className="nm-saved-bar__k">✓ Saved{minutes != null ? ` · ${minutes} min` : ""}</span>
        <b className="nm-saved-bar__title">{headline}</b>
      </div>
      <NmSteps steps={steps} label="Session steps" bare />
      {postcard && <figure className="nm-saved-bar__card" aria-label="Mindscape postcard"><img src={postcard} alt="Mindscape postcard: the last scene of this session" /></figure>}
      <div className="nm-saved-bar__feel">
        <span className="nm-mute">How did it feel?</span>
        <div className="nm-feels" role="group" aria-label="How did it feel?">
          {FEELS.map((f) => <button key={f} type="button" aria-pressed={feel === f} disabled={!sessionId} onClick={() => pick(f)}>{f}</button>)}
        </div>
        <div className="nm-saved-bar__acts">{actions}</div>
      </div>
    </section>
  );
}

function useReports(): CalibrationReport[] | null {
  const [r, setR] = useState<CalibrationReport[] | null>(null);
  useEffect(() => { let alive = true; invokeBound<CalibrationReport[]>("neuro_calibration_list", { limit: 200 }).then((x) => { if (alive) setR(Array.isArray(x) ? x : []); }, () => { if (alive) setR([]); }); return () => { alive = false; }; }, []);
  return r;
}

/** Resting alpha and theta (eyes closed) before the session and in the rest recorded after it. */
export function restCompare(reports: CalibrationReport[], startedAt: string, durationSecs: number) {
  const start = Date.parse(startedAt), end = start + durationSecs * 1000;
  const at = (r: CalibrationReport) => Date.parse(r.createdAt ?? "");
  const pre = reports.filter((r) => r.kind === "pre_meditation" && at(r) <= start + 60_000 && start - at(r) <= 30 * 60_000).sort((a, b) => at(b) - at(a))[0] ?? null;
  const post = reports.filter((r) => r.kind === "post_session" && at(r) >= end - 60_000 && at(r) - end <= 30 * 60_000).sort((a, b) => at(a) - at(b))[0] ?? null;
  const band = (r: CalibrationReport | null, k: string) => {
    const c = r?.conditions?.find((x) => x.condition === "eyes_closed") ?? r?.conditions?.[0];
    const v = (c?.features?.relBands as Record<string, number | null | undefined> | undefined)?.[k];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  return { pre, post, rows: (["alpha", "theta"] as const).map((k) => ({ key: k, label: BAND_NAME[k], before: band(pre, k), after: band(post, k) })) };
}

function median(v: number[]): number | null { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; }
const signed = (v: number, unit = "") => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(Math.round(v))}${unit}`;

/** Calm and focus over the session (0–100), with where it settled. */
function CalmFocus({ calm, focus, settledAt }: { calm: number[]; focus: number[]; settledAt: number | null }) {
  const W = 1000, H = 210;
  const all = [...calm, ...focus];
  if (all.length < 4) return <p className="nm-empty nm-cf__empty">The calm and focus timeline wasn&apos;t saved for this session.</p>;
  const lo = Math.max(0, Math.min(...all) - 8), hi = Math.min(100, Math.max(...all) + 8);
  const c = linePath(calm, W, H, lo, hi, 16), f = linePath(focus, W, H, lo, hi, 16);
  return (
    <div className="nm-cf__plot">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Calm and focus over the session${settledAt != null ? `, settled at ${Math.round(settledAt * 100)}% of the way` : ""}`}>
        {settledAt != null && <line className="nm-cf__settled" x1={settledAt * W} x2={settledAt * W} y1={0} y2={H} vectorEffect="non-scaling-stroke" />}
        {c && <path className="nm-cf__halo" d={c} vectorEffect="non-scaling-stroke" />}
        {f && <path className="nm-cf__focus" d={f} vectorEffect="non-scaling-stroke" />}
        {c && <path className="nm-cf__calm" d={c} vectorEffect="non-scaling-stroke" />}
      </svg>
      {settledAt != null && <span className="nm-cf__label" style={{ left: `calc(${settledAt * 100}% + 8px)` }}>settled</span>}
    </div>
  );
}

/** Band power as stacked shares across the whole session (delta at the bottom). */
function BandStack({ bands }: { bands: Record<string, number[]> }) {
  const W = 1000, H = 160;
  const n = Math.min(...BAND_ORDER.map((k) => bands[k]?.length ?? 0));
  if (n < 2) return <p className="nm-empty nm-stack__empty">Band power over time wasn&apos;t saved for this session.</p>;
  const step = Math.max(1, Math.floor(n / 240));
  const idx = Array.from({ length: Math.ceil(n / step) }, (_, i) => Math.min(n - 1, i * step));
  const tot = idx.map((i) => BAND_ORDER.reduce((a, k) => a + Math.max(0, bands[k][i]), 0) || 1);
  const x = (j: number) => ((j / (idx.length - 1)) * W).toFixed(1), y = (v: number) => (H - v * H).toFixed(1);
  // Cumulative shares: the edge under each band, then the band's own top edge.
  const edges = BAND_ORDER.reduce<number[][]>((acc, k) => [...acc, idx.map((i, j) => acc[acc.length - 1][j] + Math.max(0, bands[k][i]) / tot[j])], [idx.map(() => 0)]);
  const layers = BAND_ORDER.map((k, b) => {
    const base = edges[b], top = edges[b + 1];
    const d = `M${top.map((v, j) => `${x(j)} ${y(v)}`).join("L")}L${[...base].reverse().map((v, j) => `${x(idx.length - 1 - j)} ${y(v)}`).join("L")}Z`;
    return <path key={k} d={d} fill={BAND_COLOR[k]} />;
  });
  return <svg className="nm-stack" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Relative band power over the whole session, delta to gamma">{[...layers].reverse()}</svg>;
}

const SPANS: WindowSecs[] = [2, 8, 30];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Replay: the raw EEG lanes, then heart and motion, on one playhead, with a scrubber and 2 s / 8 s / 30 s. */
export function Replay({ item, adapter }: { item: RecordingListItem; adapter: RecordingsAdapter }) {
  const total = Math.max(1, item.durationSecs);
  const [span, setSpan] = useState<WindowSecs>(8);
  const [pos, setPos] = useState(() => Math.min(total * 0.58, Math.max(0, total - 8)));
  const start = Math.max(0, Math.min(pos, total - span));
  // Taisun 2026-12-10 ("when I scrub through the brainwave session it glitches"): the slider follows the hand at once,
  // the lanes follow a beat behind (deferred), and a stretch that isn't loaded yet keeps the last drawn frame instead
  // of blanking every lane to "can't be read back" and snapping back a moment later.
  const drawn = useDeferredValue(start);
  const win = useMemo(() => adapter.window(item.id, Math.round(drawn * 4) / 4, span), [adapter, item.id, drawn, span]);
  const body = useMemo(() => adapter.body(item.id, Math.round(drawn * 4) / 4, span), [adapter, item.id, drawn, span]);
  const [held, setHeld] = useState<{ id: string; span: number; win: typeof win; body: typeof body; at: number } | null>(null);
  if (win.state !== "unwired" && (held?.win !== win || (body.state !== "unwired" && held.body !== body))) setHeld({ id: item.id, span, win, body: body.state === "unwired" ? held?.body ?? body : body, at: drawn });
  const hold = held && held.id === item.id && held.span === span ? held : null;
  const shownWin = win.state === "unwired" && hold ? hold.win : win;
  const shownBody = body.state === "unwired" && hold ? hold.body : body;
  const waiting = win.state === "unwired" && !!hold;
  const shownAt = waiting && hold ? hold.at : drawn;
  const [opening, setOpening] = useState(true);
  useEffect(() => { const t = window.setTimeout(() => setOpening(false), 6000); return () => window.clearTimeout(t); }, [item.id]);
  const stillOpening = opening && !hold && item.raw !== "summary-only";
  const ticks = Array.from({ length: 5 }, (_, i) => mmss(shownAt + (i * span) / 4));
  const lanes = shownWin.state === "unwired" ? [] : shownWin.value.lanes.map((l) => { const lane = laneFor(l.channel, l.values, l.contact); return l.channel === "AUX" ? { ...lane, name: "Back", color: "var(--nm-violet)" } : { ...lane, color: "var(--nm-mint)" }; });
  const bodyLanes = shownBody.state === "unwired" ? [] : [
    ...(shownBody.value.heart ? [{ key: "heart", name: "Heart", label: "Heart, PPG", where: "", color: "var(--nm-blue)", values: shownBody.value.heart.values, range: 1 }] : []),
    ...(shownBody.value.motion ? [{ key: "motion", name: "Motion", label: "Motion, gyro", where: "", color: "var(--nm-copper)", values: shownBody.value.motion.values, range: 1 }] : []),
  ];
  const norm = (v: number[]) => { const f = v.filter(Number.isFinite); if (!f.length) return v; const lo = Math.min(...f), hi = Math.max(...f), m = (lo + hi) / 2, h = (hi - lo) / 2 || 1; return v.map((x) => (x - m) / h * 0.8); };
  return (
    <section className="nm-replay" aria-labelledby="nm-replay-t">
      <div className="nm-sub__head"><h4 id="nm-replay-t" className="nm-sub__title">Replay · raw EEG, heart and motion</h4><span className="nm-mute">µV · scrub to any moment</span></div>
      {lanes.length
        ? <div className="nm-replay__lanes" data-waiting={waiting || undefined} aria-busy={waiting || undefined}><SignalLanes lanes={[...lanes, ...bodyLanes.map((l) => ({ ...l, values: norm(l.values) }))]} ticks={ticks} height={44} playhead={0.5} scaleLabel={null} caption={`${mmss(shownAt)} to ${mmss(shownAt + span)}`} /></div>
        : stillOpening ? <p className="nm-empty nm-replay__empty" role="status">Opening the recording…</p>
        : <p className="nm-empty nm-replay__empty">{item.raw === "summary-only" ? "This session was saved before raw recording existed; it has its summary only." : "The raw EEG for this session is saved on this Mac, but it can't be read back yet."}</p>}
      <div className="nm-replay__bar">
        <span className="nm-num">{mmss(start + span / 2)}</span>
        <input type="range" className="nm-scrub" min={0} max={Math.max(0, total - span)} step={0.25} value={start} aria-label="Position in recording" aria-valuetext={`${mmss(start)} of ${mmss(total)}`} onChange={(e) => setPos(Number(e.target.value))} style={{ ["--p" as string]: `${(start / Math.max(1, total - span)) * 100}%` }} />
        <span className="nm-num">{mmss(total)}</span>
        <NmSeg size="s" label="Replay window" value={span} onChange={setSpan} options={SPANS.map((s) => ({ value: s, label: `${s} s` }))} />
      </div>
    </section>
  );
}

/** The note, editable: it is the session's label, and (for a session just saved) the "Try this" note too. */
function NoteCard({ noteId, note, remember, onNote }: { noteId: string; note: string | null; remember?: { protocol: string; targetPercent: number | null }; onNote?: (t: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note ?? "");
  const [saved, setSaved] = useState(note);
  const [seen, setSeen] = useState(note);
  if (seen !== note) { setSeen(note); setText(note ?? ""); setSaved(note); }
  const save = async () => {
    const t = text.trim();
    await saveKv(sessionNoteKey(noteId), t).catch(() => undefined);
    onNote?.(t);
    if (remember && t) {
      const list = parseNotes(await loadKv(NOTES_KEY).catch(() => null));
      await saveKv(NOTES_KEY, JSON.stringify([{ at: new Date().toISOString(), protocol: remember.protocol, targetPercent: remember.targetPercent, strategy: "", note: t, sessionId: noteId }, ...list].slice(0, 200))).catch(() => undefined);
    }
    setSaved(t || null); setEditing(false);
  };
  return (
    <div className="nm-note">
      <span className="nm-mute">Your note</span>
      {editing
        ? <form className="nm-note__form" onSubmit={(e) => { e.preventDefault(); void save(); }}><input className="nm-input" aria-label="Session label" value={text} maxLength={160} onChange={(e) => setText(e.target.value)} placeholder="Eyes soft, breathe low" /><button type="submit" className="nm-link">Save</button></form>
        : <p className="nm-note__text">{saved ? `“${saved}”` : <span className="nm-faint">No note yet. What helped?</span>}</p>}
      {!editing && <button type="button" className="nm-link" onClick={() => setEditing(true)}>{saved ? "Edit" : "Add"}</button>}
    </div>
  );
}

/** The full session detail (mock-up 05). */
export function FullDetail({ item, card, ctx, model, adapter, samples, now, onClose, remember, onNote }: {
  item: RecordingListItem; card: SessionCard; ctx: RecordingContext; model: SessionsModel; adapter: RecordingsAdapter; samples: SessionSamples | null; now: number; onClose?: () => void;
  /** The session just saved: its note also feeds "Try this · from your last note". */ remember?: { protocol: string; targetPercent: number | null };
  /** A biofeedback session's note is also its record's "What helped?". */ onNote?: (t: string) => void;
}) {
  const postcard = useSessionPostcard(card.id);
  const reports = useReports();
  const series = useMemo(() => adapter.series(item.id), [adapter, item.id]);
  const contact = adapter.contact(item.id);
  const [copied, setCopied] = useState<string | null>(null);
  const kind = kindOfCard(card);
  const mins = Math.max(1, Math.round(item.durationSecs / 60));
  const others = [...model.cards.values()].filter((c) => c.id !== card.id && kindOfCard(c) === kind);
  const usualScore = median(others.map((c) => c.avgScore).filter((x): x is number => x != null));
  const usualTarget = median(model.items.filter((r) => r.id !== item.id && others.some((c) => c.id === r.id) && r.timeInTarget != null).map((r) => r.timeInTarget as number));
  const settled = settledMinute(card);
  const usualSettled = median(others.map(settledMinute).filter((x): x is number => x != null));
  const ser: SessionSeries | null = series.state === "unwired" ? null : series.value;
  const bands: Record<string, number[]> | null = ser?.bands ?? (samples?.bands as Record<string, number[]> | undefined) ?? null;
  const strongest = bands ? BAND_ORDER.map((k) => ({ k, v: (bands[k] ?? []).filter(Number.isFinite) })).filter((x) => x.v.length).map((x) => ({ k: x.k, avg: x.v.reduce((a, b) => a + b, 0) / x.v.length })) : [];
  const bandTotal = strongest.reduce((a, b) => a + b.avg, 0) || 1;
  const top = strongest.sort((a, b) => b.avg - a.avg)[0] ?? null;
  const contactVals = contact.state !== "unwired" ? Object.values(contact.value) : null;
  const sampleContact = samples?.contact ? Object.values(samples.contact).filter((v): v is number => typeof v === "number") : [];
  const contactPct = sampleContact.length ? sampleContact.reduce((a, b) => a + b, 0) / sampleContact.length : null;
  const goodSensors = contactVals ? contactVals.filter((c) => c === "good").length : sampleContact.length ? sampleContact.filter((v) => v >= 80).length : null;
  const nSensors = contactVals ? contactVals.length : sampleContact.length || null;
  const calmLine = ser?.calm ?? samples?.calm ?? (card.scoreKind === "calm" ? card.score.filter((x): x is number => x != null) : []);
  const focusLine = ser?.focus ?? samples?.focus ?? [];
  const settledAt = settled != null ? Math.min(1, (settled - 1) / mins) : null;
  const rest = reports ? restCompare(reports, item.startedAt, item.durationSecs) : null;
  const cal = reports ? calibrationFor(item.startedAt, reports) : null;
  const a = card.artifacts;
  const ran = [
    card.protocolName ? `${card.protocolName}` : kind === "raw" ? "Recording only, no feedback" : null,
    card.cleanPct != null ? `${Math.round(card.cleanPct)}% clean` : null,
    card.birds != null ? `${card.birds} bird${card.birds === 1 ? "" : "s"}` : null,
    card.calmSeconds != null ? `${calmText(card.calmSeconds)} calm` : null,
    a ? `jaw ${a.unit === "events" ? a.jaw : `${Math.round(a.jaw)} s`} · blink ${a.unit === "events" ? a.blink : `${Math.round(a.blink)} s`} · motion ${a.unit === "events" ? a.motion : `${Math.round(a.motion)} s`}` : null,
  ].filter(Boolean).join(" · ");
  const exportIt = () => {
    const out = { session: detailTitle(card), startedAt: item.startedAt, minutes: mins, score: card.avgScore, timeInTarget: item.timeInTarget, focus: item.avgFocus, calm: item.avgCalm, settledMinute: settled, cleanPct: card.cleanPct, birds: card.birds, calmSeconds: card.calmSeconds, artifacts: card.artifacts, body: ctx.body, note: ctx.note };
    void navigator.clipboard?.writeText(JSON.stringify(out, null, 2)).then(() => setCopied("Copied this session's summary to the clipboard."), () => setCopied("The clipboard isn't available here."));
  };
  const stats: Array<[string, ReactNode, ReactNode, ("mint" | undefined)?, ("mint" | undefined)?]> = kind === "brain" ? [
    ["Score", card.avgScore ?? "—", card.avgScore != null && usualScore != null ? `${signed(card.avgScore - usualScore)} vs usual` : "no usual yet", "mint", card.avgScore != null && usualScore != null && card.avgScore >= usualScore ? "mint" : undefined],
    ["In target", item.timeInTarget == null ? "—" : `${Math.round(item.timeInTarget)}%`, item.timeInTarget != null && usualTarget != null ? `${signed(item.timeInTarget - usualTarget)} pts` : "this session"],
    ["Settled", settled == null ? "—" : `min ${settled}`, usualSettled != null ? `usual min ${usualSettled}` : "no usual yet", "mint"],
    ["Calm", dec(item.avgCalm), `focus ${dec(item.avgFocus)}`],
    ["Strongest", top ? BAND_NAME[top.k] : "—", top ? `${Math.round((top.avg / bandTotal) * 100)}% avg` : "bands not saved", "mint"],
    ["Contact", contactPct != null ? `${Math.round(contactPct)}%` : "—", goodSensors != null && nSensors ? `${goodSensors}/${nSensors} sensors` : "not recorded"],
  ] : [
    ["Score", card.avgScore ?? "—", kind === "raw" ? "no feedback ran" : card.scoreKind === "protocol" ? card.protocolName ?? "protocol" : "calm", "mint"],
    [kind === "bio" ? "Calm time" : "Length", kind === "bio" ? (card.calmSeconds != null ? calmText(card.calmSeconds) : "—") : `${mins} min`, kind === "bio" ? "held calm" : timeOf(item.startedAt)],
    [kind === "bio" ? "Birds" : "Focus", kind === "bio" ? (card.birds ?? "—") : dec(item.avgFocus), kind === "bio" ? "soundscape" : "0–1"],
    [kind === "bio" ? "Heart" : "Calm", kind === "bio" ? (card.hrStart != null && card.hrEnd != null ? `${card.hrStart}→${card.hrEnd}` : "—") : dec(item.avgCalm), kind === "bio" ? "bpm, start → end" : "0–1"],
    ["Strongest", top ? BAND_NAME[top.k] : "—", top ? `${Math.round((top.avg / bandTotal) * 100)}% avg` : "bands not saved", "mint"],
    ["Contact", contactPct != null ? `${Math.round(contactPct)}%` : "—", goodSensors != null && nSensors ? `${goodSensors}/${nSensors} sensors` : "not recorded"],
  ];
  const kindWord = kind === "brain" ? "Neurofeedback" : kind === "bio" ? "Biofeedback" : kind === "hemi" ? "Hemi-Sync" : "Just record";
  return (
    <NmCard className="nm-detail nm-full" label={`${detailTitle(card)} session`} as="section">
      <div className="nm-detail__head">
        <div><h3 className="nm-detail__title">{detailTitle(card)}</h3><p className="nm-detail__sub">{dayWord(item.startedAt, now)} {timeOf(item.startedAt)} · {mins} min · {kindWord}</p></div>
        <div className="nm-detail__acts">
          <button type="button" className="nm-btn" onClick={() => askAbout(item, card, ctx)}>Ask Amara</button>
          <button type="button" className="nm-btn" onClick={exportIt}>Export</button>
          {onClose && <button type="button" className="nm-btn" aria-label="Show less" onClick={onClose}>‹</button>}
        </div>
      </div>
      {copied && <p className="nm-hint" role="status">{copied}</p>}
      <div className="nm-stats" style={{ ["--n" as string]: 6 }} role="list" aria-label="Session numbers">
        {stats.map(([k, v, n, tone, nt]) => <div role="listitem" key={k}><NmStat k={k} v={v} note={n} tone={tone} noteTone={nt} /></div>)}
      </div>
      <div className="nm-full__row">
        <div className="nm-sub">
          <div className="nm-sub__head"><h4 className="nm-sub__title">Calm and focus, start to finish</h4><span className="nm-legend"><span><i />Calm</span><span><i data-k="focus" />Focus</span></span></div>
          <CalmFocus calm={calmLine} focus={focusLine} settledAt={settledAt} />
        </div>
        <div className="nm-sub">
          <div className="nm-sub__head"><h4 className="nm-sub__title">Rest: before → after</h4><span className="nm-mute">2 min each</span></div>
          {rest && (rest.pre || rest.post) ? (
            <>
              {rest.rows.map((r) => (
                <div key={r.key} className="nm-rest">
                  <span>{r.label}</span>
                  <em className="nm-num">{r.before == null ? "—" : `${Math.round(r.before)}%`}</em><span className="nm-hbar"><span data-tone="grey" style={{ width: `${Math.min(100, (r.before ?? 0) * 2)}%` }} /></span>
                  <span /><em className="nm-num nm-rest__after">{r.after == null ? "—" : `${Math.round(r.after)}%`}</em><span className="nm-hbar"><span style={{ width: `${Math.min(100, (r.after ?? 0) * 2)}%` }} /></span>
                </div>
              ))}
              <p className="nm-hint">Grey = before · mint = after the session{!rest.post ? " · no rest was recorded after this one" : !rest.pre ? " · no calibration before this one" : ""}. Calm and heart aren&apos;t measured at rest yet.</p>
            </>
          ) : <p className="nm-empty">Turn on Calibrate and Rest &amp; compare to see resting alpha before and after a session.</p>}
        </div>
      </div>
      <div className="nm-sub">
        <div className="nm-sub__head"><h4 className="nm-sub__title">Band power, whole session</h4><span className="nm-legend">{BAND_ORDER.map((k) => <span key={k}><i data-k={k === "alpha" ? undefined : k} />{BAND_NAME[k]}</span>)}</span></div>
        {bands ? <BandStack bands={bands} /> : <p className="nm-empty nm-stack__empty">Band power over time wasn&apos;t saved for this session.</p>}
      </div>
      <Replay item={item} adapter={adapter} />
      <div className="nm-full__three">
        <div className="nm-tile"><span className="nm-k">Body that morning</span><BodyChips body={ctx.body} /></div>
        <div className="nm-tile"><span className="nm-k">Calibration{cal ? ` · ${timeOf(cal.at)}` : ""}</span>
          <p>{cal ? [cal.alphaOpen != null && cal.alphaClosed != null ? `α eyes open ${Math.round(cal.alphaOpen)}% → closed ${Math.round(cal.alphaClosed)}%` : "Recorded", cal.alphaPeakHz != null ? `peak ${cal.alphaPeakHz.toFixed(1)} Hz` : null, card.alphaRatio != null ? `reactivity ×${card.alphaRatio.toFixed(1)}` : null, `${cal.epochs} clean epochs`].filter(Boolean).join(" · ") : reports == null ? "Reading…" : "No calibration recorded just before this session."}</p></div>
        <div className="nm-tile"><span className="nm-k">How it ran</span><p>{ran || "Nothing more was saved about this session."}</p>
          {postcard && <img className="nm-postcard" src={postcard} alt="Mindscape postcard: the last scene of this session" />}</div>
      </div>
      <NoteCard noteId={card.id} note={ctx.note} remember={remember} onNote={onNote} />
    </NmCard>
  );
}
