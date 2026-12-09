/**
 * Prompt 33, mock-ups 01 and 05: Sessions. The rail (All / Neuro / Bio / Hemi-Sync / Raw, the last four weeks
 * as dots, every session with its score bar) beside the open session. The idle page shows a short detail (mock-up
 * 01); "Open session", or a session just saved, shows the full one (mock-up 05). Only what was saved is drawn.
 */
import { useMemo, useState, type ReactNode } from "react";
import { askMore } from "../../amaraTake/takeView";
import { parseBodyContext } from "../../lib/noop";
import type { BodyState, RecordedSession, SystemSnapshot } from "../../types";
import { useBioRecords } from "../../neuro/bio/bioStore";
import type { RecordingListItem, RecordingsAdapter } from "../../neuro/recordings";
import { calmZones, sessionCard, type SessionCard } from "../../neuro/sessionSummary";
import { useHemiIds, type RecordingContext } from "../RecordingsPanels";
import { useRecordingContext } from "../SessionsScreen";
import { NmCard, NmSeg, NmStat } from "./NmParts";
import { dayKey, dayWord, timeOf } from "./NmHome";

export type RailFilter = "all" | "neuro" | "bio" | "hemi" | "raw";
export type Kind = "brain" | "bio" | "hemi" | "raw";
export const kindOfCard = (c: SessionCard): Kind => (c.mode === "brain" ? "brain" : c.mode === "hemisync" ? "hemi" : c.mode === "record" ? "raw" : "bio");
const FILTER_KIND: Record<RailFilter, Kind | null> = { all: null, neuro: "brain", bio: "bio", hemi: "hemi", raw: "raw" };
const BIO_WORD: Record<string, string> = { heart: "Heart", breath: "Breath", body: "Body", resonance: "Resonance" };

/** The rail's short name for a session: its protocol, Biofeedback · its mode, Hemi-Sync · its track, or Just record. */
export function railTitle(c: SessionCard): string {
  const k = kindOfCard(c);
  if (k === "brain") return c.protocolName ?? "Neurofeedback";
  if (k === "bio") return `Biofeedback · ${BIO_WORD[c.mode] ?? "Heart"}`;
  if (k === "hemi") return c.protocolName ? `Hemi-Sync · ${c.protocolName}` : "Hemi-Sync";
  return "Just record";
}
/** The open session's title: what kind it was, then what ran. */
export function detailTitle(c: SessionCard): string {
  const k = kindOfCard(c);
  if (k === "brain") return c.protocolName ? `Neurofeedback · ${c.protocolName}` : "Neurofeedback";
  if (k === "bio") return c.protocolName ? `Biofeedback · ${c.protocolName}` : railTitle(c);
  return railTitle(c);
}
/** The number on the rail: the session's score (protocol score, or calm for older and plain sessions). None for Just record. */
export const railScore = (c: SessionCard) => (kindOfCard(c) === "raw" ? null : c.avgScore);

const baseName = (path: string | null | undefined) => (path ? path.split("/").pop() ?? null : null);
const sameFile = (a: string | null | undefined, b: string | null | undefined) => { const x = baseName(a), y = baseName(b); return !!x && x === y; };

export type SessionsModel = {
  items: RecordingListItem[]; cards: Map<string, SessionCard>;
  ownerOf: (r: RecordingListItem) => RecordedSession | null;
};
export function useSessionsModel(data: SystemSnapshot, adapter: RecordingsAdapter): SessionsModel {
  const list = adapter.list();
  const items = useMemo(() => (list.state === "unwired" ? [] : list.value), [list]);
  const bio = useBioRecords();
  const hemiIds = useHemiIds();
  return useMemo(() => {
    const ownerOf = (r: RecordingListItem) => data.sessions.find((s) => s.id === r.sessionId || s.id === r.id || sameFile(r.replayFile, s.file_path)) ?? null;
    const cards = new Map<string, SessionCard>(items.map((r) => {
      const owner = ownerOf(r);
      const ids = [r.id, r.sessionId, owner?.id].filter((x): x is string => !!x);
      return [r.id, sessionCard(r, owner, ids.map((i) => bio.get(i)).find(Boolean) ?? null, ids.some((i) => hemiIds.has(i)) ? {} : null)];
    }));
    return { items, cards, ownerOf };
  }, [items, data.sessions, bio, hemiIds]);
}

/** The last 28 days as 2 rows of 14 squares, each coloured by that day's newest session. */
export function FourWeeks({ cards, now }: { cards: SessionCard[]; now: number }) {
  const byDay = new Map<string, Kind>();
  for (const c of [...cards].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))) byDay.set(dayKey(new Date(c.startedAt)), kindOfCard(c));
  const days = Array.from({ length: 28 }, (_, i) => dayKey(new Date(now - (27 - i) * 86_400_000)));
  const count = days.filter((d) => byDay.has(d)).length;
  return (
    <div className="nm-weeks">
      <span className="nm-mute" style={{ fontSize: 13 }}>Last 4 weeks</span>
      <div className="nm-weeks__grid" role="img" aria-label={`Last 4 weeks: sessions on ${count} of 28 days`}>
        {days.map((d) => <i key={d} data-mode={byDay.get(d)} title={d} />)}
      </div>
    </div>
  );
}

export function SessionRail({ model, filter, onFilter, selectedId, onOpen, now, onManage, expiring = 0, weeks = true }: {
  model: SessionsModel; filter: RailFilter; onFilter: (f: RailFilter) => void; selectedId: string | null; onOpen: (id: string) => void; now: number; onManage?: () => void;
  /** Recordings past 90 days waiting for an OK (the retention review sits in Session settings). */ expiring?: number;
  /** The last-4-weeks grid (mock-up 01; mock-up 05's rail has none). */ weeks?: boolean;
}) {
  const all = model.items.map((r) => ({ r, c: model.cards.get(r.id)! })).filter((x) => x.c);
  const want = FILTER_KIND[filter];
  const shown = want ? all.filter((x) => kindOfCard(x.c) === want) : all;
  return (
    <NmCard label="Sessions list" className="nm-rail" as="div">
      <NmSeg size="s" label="Show sessions" value={filter} onChange={onFilter}
        options={[{ value: "all", label: "All" }, { value: "neuro", label: "Neuro" }, { value: "bio", label: "Bio" }, { value: "hemi", label: "Hemi-Sync" }, { value: "raw", label: "Raw" }]} />
      {weeks && <FourWeeks cards={all.map((x) => x.c)} now={now} />}
      <ul className="nm-list" aria-label="Recordings">
        {shown.map(({ r, c }) => {
          const s = railScore(c);
          return (
            <li key={r.id}>
              <button type="button" className="nm-item" data-mode={kindOfCard(c)} aria-pressed={r.id === selectedId} onClick={() => onOpen(r.id)}>
                <i aria-hidden="true" />
                <span className="nm-item__t"><b>{railTitle(c)}</b><small>{dayWord(r.startedAt, now)} · {timeOf(r.startedAt)} · {Math.max(1, Math.round(r.durationSecs / 60))} min</small></span>
                <span className="nm-scorebar" aria-hidden="true"><span style={{ width: `${s == null ? 0 : Math.min(100, Math.max(0, s))}%` }} /></span>
                <span className="nm-item__s nm-num">{s == null ? "—" : s}</span>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="nm-empty">No {filter === "all" ? "" : `${filter === "hemi" ? "Hemi-Sync" : filter === "raw" ? "raw" : filter === "neuro" ? "neurofeedback" : "biofeedback"} `}sessions yet.</li>}
      </ul>
      <div className="nm-rail__foot"><span>{expiring > 0 ? <b style={{ color: "var(--nm-copper-soft)", fontWeight: 500 }}>{expiring} over 90 days · needs your OK</b> : "Raw EEG kept 90 days · delete asks first"}</span>{onManage && <button type="button" className="nm-link" onClick={onManage}>Manage</button>}</div>
    </NmCard>
  );
}

/** Usual (median) of a value over the other sessions of the same kind. */
export function usualOf(cards: SessionCard[], self: SessionCard, pick: (c: SessionCard) => number | null): number | null {
  const v = cards.filter((c) => c.id !== self.id && kindOfCard(c) === kindOfCard(self)).map(pick).filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  return v.length >= 2 ? v[v.length >> 1] : null;
}
const signed = (v: number, digits = 0) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(digits)}`;
export const dec = (v: number | null) => (v == null ? "—" : (v / 100).toFixed(2));

/** The score per minute, from the saved timeline (score points spread over the session). */
export function minuteScores(c: SessionCard): Array<number | null> {
  const n = c.score.length;
  if (n < 2) return [];
  const mins = Math.max(1, Math.round(c.durationSecs / 60));
  const per = n / mins;
  return Array.from({ length: mins }, (_, m) => {
    const slice = c.score.slice(Math.floor(m * per), Math.max(Math.floor(m * per) + 1, Math.floor((m + 1) * per))).filter((x): x is number => x != null && Number.isFinite(x));
    return slice.length ? slice.reduce((a, b) => a + b, 0) / slice.length : null;
  });
}
/** The minute the first calm zone began (1-based), or null. */
export function settledMinute(c: SessionCard): number | null {
  const z = calmZones(c.inTarget)[0];
  if (!z || c.score.length < 2) return null;
  const mins = Math.max(1, Math.round(c.durationSecs / 60));
  return Math.min(mins, Math.floor((z[0] / c.score.length) * mins) + 1);
}

export function BodyChips({ body }: { body: BodyState | null }) {
  if (!body) return <p className="nm-empty">No NOOP reading was saved with this session.</p>;
  const sleep = body.sleep_minutes != null ? `${Math.floor(body.sleep_minutes / 60)}h ${String(Math.round(body.sleep_minutes % 60)).padStart(2, "0")}m` : null;
  return (
    <div className="nm-chips">
      {body.recovery != null && <span className="nm-chip" data-tone="mint">Recovery {Math.round(body.recovery)}%</span>}
      {body.hrv_ms != null && <span className="nm-chip">HRV {Math.round(body.hrv_ms)} ms</span>}
      {body.resting_hr != null && <span className="nm-chip">RHR {Math.round(body.resting_hr)}</span>}
      {sleep && <span className="nm-chip">Sleep {sleep}</span>}
    </div>
  );
}

export function askAbout(item: RecordingListItem, card: SessionCard, ctx: RecordingContext) {
  const chips = [
    { label: "Session", value: detailTitle(card) },
    { label: "Length", value: `${Math.max(1, Math.round(item.durationSecs / 60))} min` },
    ...(card.avgScore != null ? [{ label: "Score", value: String(card.avgScore) }] : []),
    ...(ctx.body?.recovery != null ? [{ label: "Recovery that day", value: `${Math.round(ctx.body.recovery)}%` }] : []),
    ...(ctx.note ? [{ label: "What helped", value: ctx.note }] : []),
  ];
  askMore({ from: "Neuro sessions", chips, sample: false, question: `What stands out about my ${detailTitle(card)} session on ${dayWord(item.startedAt, Date.now())} at ${timeOf(item.startedAt)}?` });
}

/** Mock-up 01: the open session, short. Score, in target, focus, calm; calm minute by minute; body that morning; the note. */
export function CompactDetail({ item, card, cards, ctx, now, onOpen, usualTarget = null }: { item: RecordingListItem; card: SessionCard; cards: SessionCard[]; ctx: RecordingContext; now: number; onOpen: () => void; /** Median time in target of the other sessions of this kind. */ usualTarget?: number | null }) {
  const brain = kindOfCard(card) === "brain";
  const uScore = usualOf(cards, card, (c) => c.avgScore);
  const uTarget = usualTarget;
  const tit = item.timeInTarget;
  const mins = minuteScores(card);
  const settled = settledMinute(card);
  const hi = Math.max(1, ...mins.filter((x): x is number => x != null));
  return (
    <NmCard className="nm-detail" label={`${detailTitle(card)} session`} as="section">
      <div className="nm-detail__head">
        <div><h3 className="nm-detail__title">{detailTitle(card)}</h3><p className="nm-detail__sub">{dayWord(item.startedAt, now)} {timeOf(item.startedAt)} · {Math.max(1, Math.round(item.durationSecs / 60))} min{brain && card.relaxationBaseline != null ? " · calibrated" : ""}</p></div>
        <div className="nm-detail__acts"><button type="button" className="nm-btn" onClick={() => askAbout(item, card, ctx)}>Ask Amara</button><button type="button" className="nm-btn" onClick={onOpen}>Open session</button></div>
      </div>
      <div className="nm-stats" role="list" aria-label="Session numbers">
        <div role="listitem"><NmStat k="Score" v={card.avgScore ?? "—"} note={card.avgScore != null && uScore != null ? `${signed(card.avgScore - uScore)} vs usual` : card.avgScore != null ? "no usual yet" : "not scored"} noteTone={card.avgScore != null && uScore != null && card.avgScore >= uScore ? "mint" : undefined} /></div>
        <div role="listitem"><NmStat k="In target" v={tit == null ? "—" : `${Math.round(tit)}%`} note={tit == null ? "no target ran" : uTarget == null ? "this session" : `${signed(tit - uTarget)} pts`} /></div>
        <div role="listitem"><NmStat k="Focus" v={dec(item.avgFocus)} note="0–1" /></div>
        <div role="listitem"><NmStat k="Calm" v={dec(item.avgCalm)} note="0–1" /></div>
      </div>
      <div className="nm-calm">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <span className="nm-calm__cap">{brain && mins.length ? `${card.scoreKind === "protocol" ? card.protocolName ?? "Score" : "Calm"}, minute by minute${settled ? ` · settled by minute ${settled}` : ""}` : "Minute by minute"}</span>
          {mins.length ? (
            <div className="nm-bars" role="img" aria-label={`Score per minute, ${mins.length} minutes${settled ? `, settled by minute ${settled}` : ""}`}>
              {mins.map((v, i) => <i key={i} data-before={settled != null && i + 1 < settled ? "" : undefined} style={{ height: `${v == null ? 2 : Math.max(4, (v / hi) * 100)}%`, opacity: v == null ? 0.3 : 1 }} />)}
            </div>
          ) : <p className="nm-empty" style={{ minHeight: 120 }}>No minute-by-minute score was saved for this session.</p>}
        </div>
        <div className="nm-body">
          <span>Body that morning</span>
          <BodyChips body={ctx.body} />
          {ctx.note && <p>Note · “{ctx.note}”</p>}
        </div>
      </div>
    </NmCard>
  );
}

/** Median time in target of the other sessions of the same kind (two or more), or null. */
export function usualTargetOf(model: SessionsModel, item: RecordingListItem, card: SessionCard): number | null {
  const v = model.items.filter((r) => r.id !== item.id && r.timeInTarget != null && model.cards.get(r.id) && kindOfCard(model.cards.get(r.id)!) === kindOfCard(card)).map((r) => r.timeInTarget as number).sort((a, b) => a - b);
  return v.length >= 2 ? v[v.length >> 1] : null;
}

/** Sessions: heading, rail and the open session. `full` is the full detail (mock-up 05), drawn by the caller. */
export function NmSessions({ data, model, openId, onOpen, now, onManage, full, expiring = 0, done = false }: {
  data: SystemSnapshot; model: SessionsModel; openId: string | null; onOpen: (id: string | null) => void; now: number; onManage?: () => void; expiring?: number;
  /** Mock-up 05: right after a session, no section heading, a narrow rail and the full detail. */ done?: boolean;
  full?: (item: RecordingListItem, card: SessionCard, ctx: RecordingContext, owner: RecordedSession | null, close: () => void) => ReactNode;
}) {
  const [filter, setFilter] = useState<RailFilter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const wanted = data.sessions.find((s) => s.id === openId);
  const open = model.items.find((r) => r.id === openId || (wanted && sameFile(r.replayFile, wanted.file_path))) ?? null;
  const shown = open ?? model.items[0] ?? null;
  const owner = shown ? model.ownerOf(shown) : null;
  const ctx = useRecordingContext(shown ? (owner?.id ?? shown.id) : null, data);
  const card = shown ? model.cards.get(shown.id) ?? null : null;
  const cards = [...model.cards.values()];
  const isFull = !!shown && (expanded === shown.id || (!!openId && !!open && expanded !== `closed:${shown.id}`));
  return (
    <section className="nm-sec sessions" id="nx-sec-sessions" aria-labelledby="nm-sessions-t">
      <div className="nm-sec__head" hidden={done}><h2 id="nm-sessions-t" className="nm-sec__title">Sessions</h2><span className="nm-sec__line">Every session, all modes — open one to replay it</span></div>
      {model.items.length === 0 ? (
        <NmCard title="Your Muse sessions will appear here" as="div"><p className="nm-mute">Every session saves the raw signal from each sensor on this Mac, so you can scroll back through it later.</p></NmCard>
      ) : (
        <div className={done || isFull ? "nm-row nm-row--done" : "nm-row nm-row--sessions"}>
          <SessionRail model={model} filter={filter} onFilter={setFilter} selectedId={shown?.id ?? null} onOpen={(id) => { setExpanded(null); onOpen(id); }} now={now} onManage={onManage} expiring={expiring} weeks={!done} />
          {shown && card && (isFull && full
            ? full(shown, card, ctx, owner, () => { setExpanded(`closed:${shown.id}`); })
            : <CompactDetail item={shown} card={card} cards={cards} ctx={ctx} now={now} onOpen={() => setExpanded(shown.id)} usualTarget={usualTargetOf(model, shown, card)} />)}
        </div>
      )}
    </section>
  );
}

export { parseBodyContext };
