/**
 * Neuro redesign N5 (mock-up 01, Progress): four small charts over the last 7, 30 or 90 days. Individual alpha
 * peak (clear calibration fits only), calm time and birds per session, clean-time %, and the Heart / Breath HRV
 * estimates. Plain lines and bars, no rings; a chart with nothing saved in the window says so.
 */
import { useEffect, useId, useState } from "react";
import { invokeBound } from "../bridge";
import type { CalibrationReport } from "../bindings.gen";
import { loadRecords, useBio } from "../neuro/bio/bioStore";
import type { BioRecord } from "../neuro/bio/engine";
import { alphaPeakSeries, calmBirdsSeries, cleanSeries, PROGRESS_RANGES, ppgHeartSeries, trend, type Point, type ProgressRange } from "../neuro/progressSeries";
import type { RecordedSession } from "../types";
import { Seg } from "./NeuroCards";
import "./NeuroProgress.css";

const W = 240, H = 64, DAY = 86_400_000;

/** One small series across the window: a line with dots, or bars. The y range fits the data (with a floor of `minSpan`). */
export function MiniChart({ points, from, to, kind = "line", label, minSpan = 1, zeroBase = false }: { points: Point[]; from: number; to: number; kind?: "line" | "bar"; label: string; minSpan?: number; zeroBase?: boolean }) {
  if (!points.length) return <div className="np-chart np-chart--empty" role="img" aria-label={`${label}: nothing saved in this window`} />;
  const vals = points.map((p) => p.value);
  let lo = zeroBase ? 0 : Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < minSpan) { const mid = (hi + lo) / 2; lo = zeroBase ? 0 : mid - minSpan / 2; hi = zeroBase ? Math.max(hi, minSpan) : mid + minSpan / 2; }
  const x = (at: number) => ((at - from) / Math.max(1, to - from)) * (W - 8) + 4;
  const y = (v: number) => H - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (H - 8);
  return (
    <svg className="np-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}: ${points.length} point${points.length === 1 ? "" : "s"}, ${fmt(Math.min(...vals))} to ${fmt(Math.max(...vals))}`}>
      {kind === "bar"
        ? points.map((p) => <rect key={p.at} className="np-chart__bar" x={x(p.at) - 2} width={4} y={y(p.value)} height={Math.max(1, H - 4 - y(p.value))} rx={1} />)
        : <>
            {points.length > 1 && <path className="np-chart__line" d={points.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.value).toFixed(1)}`).join("")} />}
            {points.map((p) => <circle key={p.at} className="np-chart__dot" cx={x(p.at)} cy={y(p.value)} r={2.5} />)}
          </>}
    </svg>
  );
}
const fmt = (v: number) => (Math.abs(v) >= 10 ? String(Math.round(v)) : v.toFixed(1));

function Tile({ title, value, unit, change, note, children, estimate }: { title: string; value: string; unit?: string; change?: string | null; note: string; children: React.ReactNode; estimate?: boolean }) {
  const id = useId();
  return (
    <section className="mb-section nx-card np-tile" aria-labelledby={id}>
      <div className="np-tile__head"><h3 id={id} className="np-tile__title">{title}{estimate && <span className="np-tag">estimate</span>}</h3></div>
      <p className="np-tile__v"><b className="nx-num">{value}</b>{unit && <small> {unit}</small>}{change && <span className="mb-face__note"> · {change}</span>}</p>
      {children}
      <p className="mb-face__note">{note}</p>
    </section>
  );
}

const signed = (v: number | null, digits: number, unit = "") => (v == null ? null : `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(digits)}${unit} in this window`);

function useCalibrationReports(): CalibrationReport[] {
  const [r, setR] = useState<CalibrationReport[]>([]);
  useEffect(() => { let alive = true; invokeBound<CalibrationReport[]>("neuro_calibration_list", { limit: 500 }).then((x) => { if (alive && Array.isArray(x)) setR(x); }, () => undefined); return () => { alive = false; }; }, []);
  return r;
}
/** Every saved Heart / Breath record (older ones included); reloads when one ends. */
function useBioList(): BioRecord[] {
  const { ended } = useBio();
  const [list, setList] = useState<BioRecord[]>([]);
  useEffect(() => { let alive = true; void loadRecords().then((l) => { if (alive) setList(l); }); return () => { alive = false; }; }, [ended]);
  return list;
}

export function NeuroProgress({ sessions, now, found }: { sessions: RecordedSession[]; now: number; /** "What the Muse found" (Hemi-Sync draws into it). */ found?: React.ReactNode }) {
  const [days, setDays] = useState<ProgressRange>(30);
  const reports = useCalibrationReports();
  const bio = useBioList();
  const from = now - days * DAY;
  const alpha = alphaPeakSeries(reports, now, days);
  const sess = calmBirdsSeries(sessions, bio, now, days);
  const calm = sess.filter((p) => p.calmMin != null).map((p) => ({ at: p.at, value: p.calmMin as number }));
  const birds = sess.filter((p) => p.birds != null).map((p) => ({ at: p.at, value: p.birds as number }));
  const clean = cleanSeries(sessions, now, days);
  const heart = ppgHeartSeries(bio, now, days);
  const ta = trend(alpha), tc = trend(calm), tb = trend(birds), tq = trend(clean), tr = trend(heart.rmssdMs), th = trend(heart.coherence);
  const mean = (p: Point[]) => (p.length ? p.reduce((a, b) => a + b.value, 0) / p.length : null);
  const calmMean = mean(calm), birdsTotal = birds.reduce((a, b) => a + b.value, 0);
  return (
    <div className="np">
      <div className="np__range"><Seg small label="Progress window" value={days} options={PROGRESS_RANGES.map((d) => ({ value: d, label: `${d} days` }))} onChange={setDays} /></div>
      <div className="np__grid">
        <Tile title="Alpha peak" value={ta.latest == null ? "—" : ta.latest.toFixed(1)} unit={ta.latest == null ? undefined : "Hz"} change={signed(ta.change, 1, " Hz")}
          note={alpha.length ? `${alpha.length} calibration${alpha.length === 1 ? "" : "s"} with a clear peak` : "Shows once a calibration finds a clear alpha peak."}>
          <MiniChart points={alpha} from={from} to={now} label="Individual alpha peak, Hz" minSpan={1} />
        </Tile>
        <Tile title="Calm time and birds" value={calmMean == null ? "—" : calmMean.toFixed(1)} unit={calmMean == null ? undefined : "min calm a session"} change={birds.length ? `${birdsTotal} bird${birdsTotal === 1 ? "" : "s"}` : null}
          note={sess.length ? `${sess.length} session${sess.length === 1 ? "" : "s"} with the soundscape` : "Shows after a Feedback session with the soundscape."}>
          <MiniChart points={calm} from={from} to={now} kind="bar" zeroBase label="Calm time per session, minutes" minSpan={1} />
          <MiniChart points={birds} from={from} to={now} kind="bar" zeroBase label="Birds per session" minSpan={1} />
        </Tile>
        <Tile title="Clean time" value={tq.latest == null ? "—" : `${Math.round(tq.latest)}%`} change={signed(tq.change, 0, " pts")}
          note={clean.length ? "Usable signal while training (no blink, jaw or motion hold)" : "Shows after a Feedback · Brain session."}>
          <MiniChart points={clean} from={from} to={now} label="Clean-time percent per session" minSpan={10} />
        </Tile>
        <Tile title="Heart rhythm" estimate value={tr.latest == null ? "—" : String(Math.round(tr.latest))} unit={tr.latest == null ? undefined : "ms HRV"} change={th.latest == null ? null : `coherence ${th.latest.toFixed(2)}`}
          note={heart.rmssdMs.length || heart.coherence.length ? "RMSSD and coherence from Muse forehead PPG, per Heart / Breath session" : "Shows after a Feedback · Heart or Breath session."}>
          <MiniChart points={heart.rmssdMs} from={from} to={now} label="HRV RMSSD per session, ms, estimate" minSpan={10} />
          <MiniChart points={heart.coherence} from={from} to={now} label="Coherence per session, estimate" minSpan={0.2} />
        </Tile>
        {found && <div className="np__found">{found}</div>}
      </div>
      {tb.n > 0 && tc.n === 0 && <p className="mb-face__note">Older sessions saved birds but not calm time.</p>}
    </div>
  );
}
