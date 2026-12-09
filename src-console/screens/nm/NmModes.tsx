/**
 * Prompt 33, mock-up 02-start-modes (and 01-picker-open): each mode's own setup inside the Start card.
 * Biofeedback: Follow your Heart / Breath / Body, the meter, soundscape, resonance pace, length, volume, Start.
 * Hemi-Sync: the wave journey, up next, what the Muse found, All tracks / Mark done, Play & record.
 * Raw recording: length, label, where it is saved, Record.
 */
import { useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { bioStore, useBio } from "../../neuro/bio/bioStore";
import { DEFAULT_RATE, type BioConfig, type ResonanceResult, type Scape } from "../../neuro/bio/engine";
import { isBioMetric } from "../../neuro/bio/bioMetric";
import type { HemisyncTrack, HemisyncWave, HemisyncTrackStats } from "../../neuro/hemisync/adapters";
import { swingGoalFrom } from "../BioCards";
import { NmSeg } from "./NmParts";

export type BioFollow = "heart" | "breath" | "body";
const FOLLOW_LINE: Record<BioFollow, string> = {
  heart: "Sound eases as your heart rhythm settles",
  breath: "Sound eases as breath meets your resonance pace",
  body: "Sound eases as you keep still",
};
const SCAPES: Array<{ id: Scape; title: string; glyph: string }> = [
  { id: "rain", title: "Rain", glyph: "☂" }, { id: "forest", title: "Forest", glyph: "♣" }, { id: "ocean", title: "Ocean", glyph: "≈" }, { id: "quiet", title: "Quiet", glyph: "·" },
];
let draftMemo: { scape: Scape; minutes: number } = { scape: "forest", minutes: 10 };
/** Tests only. */
export function resetBioDraft() { draftMemo = { scape: "forest", minutes: 10 }; }
const PACE_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
const rateText = (r: number) => (Number.isInteger(r) ? String(r) : r.toFixed(1));

export function NmBioSetup({ follow, onFollow, protocolId, picker, connected, busy, restingHr, resonance, pace, onRetestPace, onStart, connectAction }: {
  follow: BioFollow; onFollow: (f: BioFollow) => void; protocolId: string; picker: ReactNode;
  connected: boolean; busy: boolean; restingHr: number | null; resonance: ResonanceResult | null; pace: { bpm: number; at: number | null } | null;
  onRetestPace?: () => void; onStart: (config: BioConfig) => void; connectAction: ReactNode;
}) {
  const [draft, setDraftState] = useState(draftMemo);
  const setDraft = (d: Partial<typeof draftMemo>) => setDraftState((prev) => (draftMemo = { ...prev, ...d }));
  const { volume } = useBio();
  const rate = pace?.bpm ?? resonance?.rate ?? DEFAULT_RATE;
  const best = resonance ? Math.max(0, ...resonance.swings.map((s) => s.swing ?? 0)) : 0;
  const config: BioConfig = follow === "body"
    ? { ...draft, mode: "body", restingHr, rate, swingGoal: swingGoalFrom(resonance), metric: null }
    : { ...draft, mode: follow, restingHr, rate, swingGoal: swingGoalFrom(resonance), protocol: protocolId, metric: isBioMetric(protocolId) ? protocolId : null };
  return (
    <div className="nm-setup nm-bio">
      <div className="nm-pick"><span className="nm-k">Follow your</span>
        <div className="nm-fill"><NmSeg label="Follow your" disabled={busy} value={follow} onChange={onFollow} options={[{ value: "heart", label: "Heart" }, { value: "breath", label: "Breath" }, { value: "body", label: "Body" }]} /></div>
        <span className="nm-hint nm-hint--2">{FOLLOW_LINE[follow]}</span>
      </div>
      {follow !== "body" && picker}
      <div className="nm-pick"><span className="nm-k">Soundscape</span>
        <div className="nm-scapes" role="group" aria-label="Soundscape">
          {SCAPES.map((sc) => <button key={sc.id} type="button" aria-pressed={draft.scape === sc.id} disabled={busy} onClick={() => setDraft({ scape: sc.id })}><span aria-hidden="true">{sc.glyph}</span>{sc.title}</button>)}
        </div>
      </div>
      {follow === "breath" && (
        <div className="nm-pace" role="group" aria-label="Your resonance pace">
          <div><span className="nm-mute">Your resonance pace</span><b className="nm-num">{rateText(rate)} breaths/min</b>
            <small className="nm-mute">{pace ? `Tested ${pace.at ? PACE_DAY.format(new Date(pace.at * 1000)) : "with Find my pace"}${best > 0 ? ` · swing peak ${Math.round(best)} bpm` : ""}` : resonance ? "From your earlier resonance test" : "A starting pace until Find my pace runs (strap on)"}</small></div>
          {onRetestPace && <button type="button" className="nm-btn" disabled={busy} onClick={onRetestPace}>{pace ? "Retest" : "Find my pace"}</button>}
        </div>
      )}
      <div className="nm-lenvol">
        <NmSeg size="s" label="Session length" disabled={busy} value={draft.minutes} options={[5, 10, 15, 20].map((m) => ({ value: m, label: m === 20 ? "20 min" : String(m) }))} onChange={(m) => setDraft({ minutes: m })} />
        <span className="nm-vol">
          <label htmlFor="nm-bio-vol">Volume</label>
          <input id="nm-bio-vol" type="range" min={0} max={100} value={Math.round(volume * 100)} onChange={(e) => bioStore.setVolume(Number(e.target.value) / 100)} aria-valuetext={`${Math.round(volume * 100)}%`} />
          <span aria-hidden="true">·</span>
          <button type="button" className="nm-vol__preview" onClick={() => bioStore.preview(draft.scape)}>▶ Preview</button>
        </span>
      </div>
      {connected
        ? <button type="button" className="nm-btn nm-btn--go nm-btn--wide" data-size="l" data-tone="blue" disabled={busy} onClick={() => onStart(config)}>{`Start biofeedback · ${draft.minutes} min`}</button>
        : connectAction}
    </div>
  );
}

export function NmRawSetup({ minutes, onMinutes, label, onLabel, busy, action, hint }: { minutes: number; onMinutes: (m: number) => void; label: string; onLabel: (v: string) => void; busy: boolean; action: ReactNode; hint?: string | null }) {
  return (
    <div className="nm-setup nm-raw">
      <p className="nm-lede">Records raw EEG, heart and motion with no sound or feedback — for a baseline day, a nap, or reading.</p>
      <div className="nm-pick"><span className="nm-k">Length</span>
        <div className="nm-fill"><NmSeg label="Recording length" disabled={busy} value={minutes} onChange={onMinutes} options={[{ value: 5, label: "5" }, { value: 10, label: "10" }, { value: 0, label: "Open-ended" }]} /></div>
      </div>
      <div className="nm-pick"><label className="nm-k" htmlFor="nm-raw-label">Label</label>
        <input id="nm-raw-label" className="nm-input" placeholder="Reading · eyes open" value={label} maxLength={80} disabled={busy} onChange={(e) => onLabel(e.target.value)} aria-describedby="nm-raw-saved" />
      </div>
      <p className="nm-saved" id="nm-raw-saved"><i aria-hidden="true" />Saved to Sessions → Raw · kept 90 days{minutes ? ` · stops at ${minutes} min` : ""}</p>
      {action}
      {hint && <p className="nm-hint">{hint}</p>}
    </div>
  );
}

const ROMAN = ["0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const mins = (ms: number | null) => (ms == null ? null : `${Math.max(1, Math.round(ms / 60_000))} min`);

/** The Hemi-Sync setup as mock-up 02 draws it. The section keeps the player, rating and import logic. */
export function NmHemiSetup({ waves, doneIds, upNext, stats, connected, playing, busy, onPlay, onMarkDone, allTracks, status, empty, emptyAction, notes }: {
  waves: HemisyncWave[]; doneIds: Set<string>; upNext: HemisyncTrack | null; stats: HemisyncTrackStats[]; connected: boolean; playing: boolean; busy: boolean;
  onPlay: () => void; onMarkDone?: () => void; allTracks: ReactNode; status?: ReactNode; empty: ReactNode | null; emptyAction?: ReactNode; notes?: ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const tracks = waves.flatMap((w) => w.tracks);
  const cur = upNext ? waves.findIndex((w) => w.wave === upNext.wave) : waves.length - 1;
  const done = tracks.filter((t) => doneIds.has(t.id)).length;
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const calmAll = stats.filter((s) => s.sessions > 0 && s.calmAvg != null).map((s) => s.calmAvg as number);
  const usual = calmAll.length ? calmAll.reduce((a, b) => a + b, 0) / calmAll.length : null;
  const bestRows = stats.filter((s) => s.sessions > 0 && s.calmAvg != null && byId.has(s.trackId)).sort((a, b) => (b.calmAvg ?? 0) - (a.calmAvg ?? 0)).slice(0, 3);
  if (empty) return <div className="nm-setup nm-hemi" role="region" aria-label="Hemi-Sync setup">{empty}{emptyAction}{notes}</div>;
  return (
    <div className="nm-setup nm-hemi" role="region" aria-label="Hemi-Sync setup">
      <div className="nm-pick" data-testid="wave-journey">
        <div className="nm-journey__head"><span className="nm-k">Wave journey</span><span className="nm-mute">Wave {Math.max(1, cur + 1)} of {waves.length} · {done} of {tracks.length} tracks</span></div>
        <div className="nm-journey" role="img" aria-label={`Wave ${Math.max(1, cur + 1)} of ${waves.length}; ${done} of ${tracks.length} tracks done`}>
          {waves.map((w, i) => <div key={w.wave} data-state={i < cur ? "done" : i === cur ? "now" : undefined}><i /><small>{i === 0 || i === cur || i === waves.length - 1 ? w.waveName : String(w.wave || i + 1)}</small></div>)}
        </div>
      </div>
      {upNext && (
        <div className="nm-upnext">
          <button type="button" className="nm-upnext__play" aria-label={`Play ${upNext.title}`} disabled={busy || playing} onClick={onPlay}><Play aria-hidden="true" fill="currentColor" /></button>
          <div><small className="nm-mute">Up next · Wave {ROMAN[upNext.wave] ?? upNext.wave}</small><b>{upNext.waveName} — {upNext.title}</b><small className="nm-mute">{[mins(upNext.durationMs), "Muse records alongside"].filter(Boolean).join(" · ")}</small></div>
        </div>
      )}
      <div className="nm-pick"><span className="nm-k">Best for you · what the Muse found</span>
        {bestRows.length ? (
          <ol className="nm-best">{bestRows.map((r, i) => <li key={r.trackId}><span>{i + 1}</span><b>{byId.get(r.trackId)?.title}</b><em className="nm-num">{usual != null && bestRows.length > 1 && r.calmAvg != null && Math.round(r.calmAvg - usual) > 0 ? `calm +${Math.round(r.calmAvg - usual)}` : `calm ${((r.calmAvg ?? 0) / 100).toFixed(2)}`}</em></li>)}</ol>
        ) : <p className="nm-empty">Shows after your first Hemi-Sync session with the Muse on.</p>}
      </div>
      <div className="nm-chips">
        <button type="button" className="nm-chip nm-chipbtn" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>All tracks</button>
        {onMarkDone && upNext && <button type="button" className="nm-chip nm-chipbtn" disabled={playing} onClick={onMarkDone} aria-label={`Mark ${upNext.title} done`}>Mark done</button>}
      </div>
      {showAll && <div className="nm-alltracks">{allTracks}</div>}
      {status}
      <button type="button" className="nm-btn nm-btn--go nm-btn--wide" data-size="l" data-tone="violet" aria-disabled={!connected || undefined} disabled={busy || playing || !upNext} onClick={onPlay}>
        {`Play & record${upNext && mins(upNext.durationMs) ? ` · ${mins(upNext.durationMs)}` : ""}`}
      </button>
      {notes}
    </div>
  );
}
