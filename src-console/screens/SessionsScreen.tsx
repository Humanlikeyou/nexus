import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { loadKv } from "../bridge";
import { parseBodyContext } from "../lib/noop";
import { useStoresTick } from "../lib/localStores";
import { Button, Card, wiredTag } from "../ui";
import type { SystemSnapshot } from "../types";
import type { RecordingsAdapter } from "../neuro/recordings";
import { useRecordingsAdapter } from "../neuro/useRecordingsAdapter";
import { hemisyncAdapter } from "../neuro/hemisync/live";
import type { HemisyncAdapter } from "../neuro/hemisync/adapters";
import { sessionNoteKey } from "../neuro/goals";
import { RecordingDetail, RecordingsRail, RetentionCard, useHemiIds, type Filter, type RecordingContext } from "./RecordingsPanels";
import { useBioRecords } from "../neuro/bio/bioStore";
import { sessionCard, type SessionCard } from "../neuro/sessionSummary";
import { NxSection } from "./NeuroCards";
import "./MindBodyScreen.css";
import "./NeuroCards.css";
import "./SessionsScreen.css";

/** Mind–Body › Neuro › Sessions (Neuro redesign N1: was the Neuro history tab). design-1110e: Muse recordings, every channel,
 *  90-day confirm-only retention. A section of the Neuro page, so its heading is an h2 under the page's h1. */
const SESSIONS_COMMAND = "list_sessions";

export type SessionsFieldProps = {
  data: SystemSnapshot; onRetry?: () => void; onStartSession?: () => void; adapter?: RecordingsAdapter;
  /** A session / recording id to open (Neuro's "Open recording ›", the journey chips, a route like neuro/sessions/<id>). */
  initialOpenId?: string | null;
  /** Back from a recording: the page clears the id from its route so the same recording can be opened again. */
  onClose?: () => void;
  /** Overrides the Hemi-Sync adapter (tests). */
  hemisync?: HemisyncAdapter;
};

const baseName = (path: string | null | undefined) => (path ? path.split("/").pop() ?? null : null);
const sameFile = (a: string | null | undefined, b: string | null | undefined) => { const x = baseName(a), y = baseName(b); return !!x && x === y; };

export function SessionsField({ data, onRetry, onStartSession, adapter: given, initialOpenId = null, onClose, hemisync }: SessionsFieldProps) {
  const live = useRecordingsAdapter(data.sessions, !given);
  const adapter = given ?? live;
  const list = adapter.list();
  const items = list.state === "unwired" ? [] : list.value;
  const [openId, setOpenId] = useState<string | null>(initialOpenId);
  const [filter, setFilter] = useState<Filter>("all");
  // A new id from the route opens that recording; no id (the History tab) shows the list.
  const [seenId, setSeenId] = useState(initialOpenId);
  if (seenId !== initialOpenId) { setSeenId(initialOpenId); setOpenId(initialOpenId); }
  const failed = data.unavailableSources.some((s) => s.command === SESSIONS_COMMAND);
  // A session id opens its recording: live recordings are listed by replay file name, so match through the saved session's file.
  const wanted = data.sessions.find((s) => s.id === openId);
  const open = items.find((r) => r.id === openId || (wanted && sameFile(r.replayFile, wanted.file_path))) ?? null;
  const shownItem = open ?? items[0] ?? null;
  const shownOwner = shownItem ? data.sessions.find((s) => s.id === shownItem.id || sameFile(shownItem.replayFile, s.file_path)) : null;
  const shownContext = useRecordingContext(shownItem ? (shownOwner?.id ?? shownItem.id) : null, data, hemisync);
  // N4: every session's card for the rail and the open session's report.
  const bio = useBioRecords();
  const hemiIds = useHemiIds();
  const cards = new Map<string, SessionCard>(items.map((r) => {
    const owner = data.sessions.find((s) => s.id === r.sessionId || s.id === r.id || sameFile(r.replayFile, s.file_path)) ?? null;
    const ids = [r.id, r.sessionId, owner?.id].filter((x): x is string => !!x);
    return [r.id, sessionCard(r, owner, ids.map((i) => bio.get(i)).find(Boolean) ?? null, ids.some((i) => hemiIds.has(i)) ? {} : null)];
  }));

  if (failed && items.length === 0) {
    return (
      <section className="nx-group sessions" aria-labelledby="nx-sec-sessions">
        <NxSection id="nx-sec-sessions" title="Sessions" line="Sensor sessions unavailable" />
        <Card>{onRetry && <Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Retry</Button>}</Card>
      </section>
    );
  }
  if (items.length === 0) {
    return (
      <section className="nx-group sessions rec-page" aria-labelledby="nx-sec-sessions">
        <NxSection id="nx-sec-sessions" title="Sessions" line="No recordings yet" />
        <Card title="Your Muse sessions will appear here" headingLevel={3}>
          <p className="sessions__copy">Every session saves the raw signal from each sensor (TP9, AF7, AF8, TP10, and AUX when the back-of-head electrode is detected) on this Mac, so you can scroll back through it later.</p>
          {onStartSession && <div><Button variant="primary" onClick={onStartSession}>Start session</Button></div>}
        </Card>
      </section>
    );
  }
  // Round 4 mock-up 17 (decision 0081): the list and the open recording side by side; the newest is open by default.
  const shown = open ?? items[0] ?? null;
  const totalMin = Math.round(items.reduce((sum, r) => sum + r.durationSecs / 60, 0));
  return (
    <section className="nx-group sessions rec-page nx-hist" aria-labelledby="nx-sec-sessions">
      <NxSection id="nx-sec-sessions" title="Sessions" line={<>{`${items.length} recording${items.length === 1 ? "" : "s"}, ${totalMin} min`} · every mode · newest first {wiredTag(list)}</>} />
      <RetentionCard adapter={adapter} />
      <div className="mb-grid nx-grid nx-hist__grid">
        <div data-area="list"><RecordingsRail list={list} selectedId={shown?.id ?? null} onOpen={setOpenId} filter={filter} onFilter={setFilter} cards={cards} /></div>
        <div data-area="detail">{shown && <RecordingDetail key={shown.id} embedded item={shown} adapter={adapter} context={shownContext} onBack={() => { setOpenId(null); onClose?.(); }}
          card={withHemiTitle(cards.get(shown.id) ?? null, shownContext)} noteId={shownOwner?.id ?? shown.id} />}</div>
      </div>
    </section>
  );
}

/** The open session's card names its Hemi-Sync track (the rail only knows that one was linked). */
const withHemiTitle = (card: SessionCard | null, ctx: RecordingContext): SessionCard | null =>
  card && card.mode === "hemisync" && ctx.hemisync ? { ...card, protocolName: ctx.hemisync.title } : card;

/** One recording's Hemi-Sync link, body context and "What helped?" note. Reads only; every part is optional. */
export function useRecordingContext(id: string | null, data: SystemSnapshot, given?: HemisyncAdapter): RecordingContext {
  const tick = useStoresTick();
  const adapter = useMemo(() => given ?? hemisyncAdapter(), [given]);
  const [note, setNote] = useState<{ id: string; text: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    loadKv(sessionNoteKey(id)).then((raw) => { if (live) setNote({ id, text: raw && raw.trim() ? raw : null }); }, () => { if (live) setNote({ id, text: null }); });
    return () => { live = false; };
  }, [id]);
  return useMemo(() => {
    if (!id) return { hemisync: null, body: null, note: null };
    const session = data.sessions.find((s) => s.id === id);
    const link = adapter.sessions();
    const linked = link.state === "unwired" ? null : link.value.find((s) => s.id === id) ?? null;
    const lib = adapter.library();
    const track = linked && lib.state !== "unwired" ? lib.value.waves.flatMap((w) => w.tracks).find((t) => t.id === linked.trackId) ?? null : null;
    return {
      hemisync: linked ? { title: track?.title ?? "Hemi-Sync track", wave: track ? `Wave ${track.wave} · ${track.waveName}` : null, rating: linked.rating, note: linked.note } : null,
      body: session ? parseBodyContext(session.body_context) : null,
      note: note?.id === id ? note.text : null,
    };
    // `tick` re-reads the Hemi-Sync adapter after its stores load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, data.sessions, adapter, note, tick]);
}
