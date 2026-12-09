/**
 * Neuro redesign N4 (mock-ups 01, 05): what one session was, at the top of its detail under Sessions. Score over
 * time with the calm zones shaded, clean time and artifact counts, the calibration before it, the Heart / Breath
 * HRV estimates, the soundscape's totals, the session's label (editable) and the Mindscape postcard slot (N6).
 * Shows only what the session saved: an older record gets fewer rows, never an invented one.
 */
import { useEffect, useId, useState } from "react";
import { invokeBound, saveKv } from "../bridge";
import type { CalibrationReport } from "../bindings.gen";
import { sessionNoteKey } from "../neuro/goals";
import { calibrationFor, calmText, calmZones, sparkPath, type SessionCard } from "../neuro/sessionSummary";
import { Button, TextField } from "../ui";
import { useSessionPostcard } from "../neuro/mindscape/postcards";
import "./MindscapeStage.css";
import "./SessionReport.css";

const W = 600, H = 120;

/** The score line (0–100) over the session, calm zones (at least half the time in target) shaded behind it. */
export function ScoreChart({ card }: { card: SessionCard }) {
  const n = card.score.length;
  const path = sparkPath(card.score, W, H - 8);
  if (!path) return <p className="mb-face__note">No score timeline was saved for this session.</p>;
  const x = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);
  const step = n > 1 ? W / (n - 1) : W;
  const zones = calmZones(card.inTarget);
  const what = card.scoreKind === "protocol" ? card.protocolName ?? "Protocol score" : "Calm";
  return (
    <figure className="sr-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${what} over the session, 0 to 100; ${zones.length} calm zone${zones.length === 1 ? "" : "s"} shaded`}>
        {zones.map(([a, b]) => <rect key={a} className="sr-chart__zone" x={Math.max(0, x(a) - step / 2)} width={Math.min(W, x(b) - x(a) + step)} y={0} height={H} />)}
        <line className="sr-chart__mid" x1={0} x2={W} y1={(H - 8) / 2 + 4} y2={(H - 8) / 2 + 4} />
        <path className="sr-chart__line" d={path} transform="translate(0 4)" />
      </svg>
      <figcaption className="mb-face__note">{what}, start to finish · shaded: calm zones (in target at least half the time)</figcaption>
    </figure>
  );
}

function useCalibrations(): CalibrationReport[] | null {
  const [reports, setReports] = useState<CalibrationReport[] | null>(null);
  useEffect(() => {
    let alive = true;
    invokeBound<CalibrationReport[]>("neuro_calibration_list", { kind: "pre_meditation", limit: 200 }).then((r) => { if (alive) setReports(Array.isArray(r) ? r : []); }, () => { if (alive) setReports([]); });
    return () => { alive = false; };
  }, []);
  return reports;
}

/** The session's label: the same saved note Just record's label and "What helped?" write. Only the note changes. */
function LabelField({ noteId, initial }: { noteId: string; initial: string | null }) {
  const [text, setText] = useState(initial ?? "");
  const [saved, setSaved] = useState(initial ?? "");
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) { setSeen(initial); setText(initial ?? ""); setSaved(initial ?? ""); }
  const [err, setErr] = useState(false);
  const save = () => { const t = text.trim(); saveKv(sessionNoteKey(noteId), t).then(() => { setSaved(t); setErr(false); }, () => setErr(true)); };
  return (
    <form className="sr-label" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <TextField label="Session label" placeholder="Eyes soft, breathe low" value={text} maxLength={160} onChange={(e) => setText(e.target.value)} error={err ? "The label couldn't be saved. Nothing was changed." : undefined} inline />
      <Button type="submit" variant="secondary" size="small" disabled={text.trim() === saved}>{text.trim() === saved && saved ? "Saved" : "Save label"}</Button>
    </form>
  );
}

export function SessionReport({ card, noteId, note }: { card: SessionCard; noteId: string; note: string | null }) {
  const id = useId();
  const reports = useCalibrations();
  const postcard = useSessionPostcard(noteId);
  const cal = reports ? calibrationFor(card.startedAt, reports) : null;
  const heartish = card.mode === "heart" || card.mode === "breath";
  const a = card.artifacts;
  const tiles: Array<[string, string, string?]> = [
    ...(card.cleanPct != null ? [["Clean time", `${Math.round(card.cleanPct)}%`, "usable signal while training"] as [string, string, string]] : []),
    ...(a ? ([["Jaw", a.unit === "events" ? String(a.jaw) : `${Math.round(a.jaw)} s`, a.unit], ["Blink", a.unit === "events" ? String(a.blink) : `${Math.round(a.blink)} s`, a.unit], ["Motion", a.unit === "events" ? String(a.motion) : `${Math.round(a.motion)} s`, a.unit]] as Array<[string, string, string]>) : []),
    ...(card.birds != null ? [["Birds", String(card.birds), "soundscape"] as [string, string, string]] : []),
    ...(card.calmSeconds != null ? [["Calm time", calmText(card.calmSeconds), "held in the target"] as [string, string, string]] : []),
    ...(card.goodPct != null && card.calmSeconds == null ? [[card.mode === "body" ? "Still" : "At or under goal", `${Math.round(card.goodPct)}%`, "older record"] as [string, string, string]] : []),
  ];
  return (
    <section className="mb-section nx-card sr" aria-labelledby={`${id}-t`} data-mode={card.mode}>
      <div className="sr__head">
        <h3 id={`${id}-t`} className="sr__title">{card.modeLabel}{card.protocolName ? ` · ${card.protocolName}` : ""}</h3>
        {card.avgScore != null && <span className="nx-st" data-tone="good"><i aria-hidden="true" />{card.scoreKind === "protocol" ? "score" : "calm"} {card.avgScore}</span>}
      </div>
      {card.mode === "brain" && <ScoreChart card={card} />}
      {tiles.length > 0 && (
        <ul className="sr__tiles" aria-label="How the session went">
          {tiles.map(([k, v, s]) => <li key={k} className="nx-tile"><span className="mb-face__note">{k}</span><b className="nx-num">{v}</b>{s && <span className="mb-face__note">{s}</span>}</li>)}
        </ul>
      )}
      <div className="sr__facts">
        {card.mode === "brain" && (
          <div className="sr__fact" aria-label="Calibration">
            <span className="sr__k">Calibration</span>
            {cal ? <p>{cal.alphaOpen != null && cal.alphaClosed != null ? `α eyes open ${Math.round(cal.alphaOpen)}% → closed ${Math.round(cal.alphaClosed)}%` : "Recorded"}{cal.alphaPeakHz != null ? ` · alpha peak ${cal.alphaPeakHz.toFixed(1)} Hz` : ""} · {cal.epochs} clean epochs</p>
              : <p className="mb-face__note">{reports == null ? "Reading…" : "No calibration recorded just before this session."}</p>}
            {(card.relaxationBaseline != null || card.alphaRatio != null) && <p className="mb-face__note">Baseline: {[card.relaxationBaseline != null ? `calm ${Math.round(card.relaxationBaseline)}` : null, card.alphaRatio != null ? `alpha ×${card.alphaRatio.toFixed(1)} eyes closed` : null].filter(Boolean).join(" · ")}</p>}
          </div>
        )}
        {heartish && (
          <div className="sr__fact" aria-label="Heart rhythm">
            <span className="sr__k">Heart rhythm · Muse PPG</span>
            {card.ppg ? <p>HRV {card.ppg.rmssdMs != null ? `${card.ppg.rmssdMs} ms` : "—"} <small>RMSSD · estimate</small> · coherence {card.ppg.coherence != null ? card.ppg.coherence.toFixed(2) : "—"} <small>estimate</small></p>
              : <p className="mb-face__note">HRV and coherence weren&apos;t saved for this session.</p>}
          </div>
        )}
        {(card.hrStart != null || card.goalHr != null) && (
          <div className="sr__fact"><span className="sr__k">Heart rate</span><p>{card.hrStart != null && card.hrEnd != null ? `${card.hrStart} → ${card.hrEnd} bpm` : ""}{card.goalHr != null ? `${card.hrStart != null ? " · " : ""}goal ${card.goalHr} bpm` : ""}</p></div>
        )}
      </div>
      <LabelField noteId={noteId} initial={note} />
      {postcard
        ? <figure className="sr__postcard sr__postcard--on"><span className="sr__k">Mindscape postcard</span><img src={postcard} alt="Mindscape postcard: the last scene of this session" /></figure>
        : <div className="sr__postcard" role="img" aria-label="Mindscape postcard: none for this session">
            <span className="sr__k">Mindscape postcard</span>
            <span className="mb-face__note">A still of your Mindscape scene appears here after a Mindscape session.</span>
          </div>}
    </section>
  );
}
