/**
 * Prompt 33, mock-up 04-live-biofeedback: a live biofeedback session, kept distinct in blue. The hero (pace,
 * heart or stillness, with the pacer against your heart), heart beat to beat, how the sound follows you, and the
 * soundscape card. Everything is from the bio engine's live state; nothing here is invented.
 */
import { useState } from "react";
import { bioStore, useBio } from "../../neuro/bio/bioStore";
import { BODY_BIRD_S, BREATHS_PER_BIRD, HEART_BIRD_S, METRIC_BIRD_S, pacer, rateAt, type BioState, type Scape } from "../../neuro/bio/engine";
import { feedbackProtocol } from "../../neuro/feedbackProtocols";
import { NmCard, NmSeg } from "./NmParts";
import { useHistory } from "./NmLive";

const SCAPE: Record<Scape, string> = { rain: "Rain", forest: "Forest", ocean: "Ocean", quiet: "Quiet" };
const NOUN: Record<Scape, string> = { rain: "Rain", forest: "Wind", ocean: "Waves", quiet: "Tone" };
const REWARD: Record<Scape, string> = { rain: "Birds", forest: "Birds", ocean: "Gulls", quiet: "Bells" };
const rateText = (r: number) => (Number.isInteger(r) ? String(r) : r.toFixed(1));
const MODE: Record<string, string> = { heart: "Heart", breath: "Breath", body: "Body", resonance: "Resonance" };

/** The last minute: the pacer (dashed) and your heart rate beat by beat (solid), which should rise and fall with it. */
function PacerChart({ run }: { run: BioState }) {
  // 40 s behind and 20 s ahead: the pacer runs on past "now"; your heart line ends at now.
  const W = 1000, H = 230, span = 60, ahead = 20;
  const el = run.elapsed, from = Math.max(0, el - (span - ahead)), to = from + span;
  const rate = rateAt(run.config, el);
  const pts = Array.from({ length: 241 }, (_, i) => { const t = from + (i / 240) * (to - from); return [((t - from) / span) * W, 20 + (1 - pacer(rateAt(run.config, t), t).size) * (H - 40)] as const; });
  const pace = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const newest = run.beats.length ? run.beats[run.beats.length - 1].at : 0;
  const beats = run.beats.filter((b) => b.at > newest - (el - from) * 1000);
  let heart = "";
  if (beats.length >= 4) {
    const lo = Math.min(...beats.map((b) => b.bpm)), hi = Math.max(...beats.map((b) => b.bpm)), t0 = newest - (el - from) * 1000;
    heart = beats.map((b, i) => `${i ? "L" : "M"}${(((b.at - t0) / 1000 / span) * W).toFixed(1)} ${(24 + (1 - (b.bpm - lo) / Math.max(1, hi - lo)) * (H - 48)).toFixed(1)}`).join("");
  }
  const now = pacer(rate, el);
  const x = ((el - from) / span) * W, y = 20 + (1 - now.size) * (H - 40);
  return (
    <figure className="nm-pacer">
      <figcaption className="nm-legend"><span><i data-k="dash" />pacer</span><span><i data-k="blue" />your heart rate</span></figcaption>
      <div className="nm-pacer__plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Breathing pacer, ${rateText(rate)} breaths a minute, against your heart rate over the last minute`}>
          <path className="nm-pacer__pace" d={pace} vectorEffect="non-scaling-stroke" />
          {heart && <path className="nm-pacer__heart" d={heart} vectorEffect="non-scaling-stroke" />}
        </svg>
        <span className="nm-pacer__now" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}><i aria-hidden="true" />{run.paused ? "paused" : now.phase === "in" ? "breathe in" : "breathe out"}</span>
      </div>
    </figure>
  );
}

/** Heart rate over the last two minutes against the goal (Heart), when there is no pacer. */
function HeartTrace({ run }: { run: BioState }) {
  const pts = run.trace.slice(-60);
  if (pts.length < 2) return <p className="nm-empty nm-pacer--empty">The line starts once the heart sensor has a few clean beats.</p>;
  const vals = pts.map((p) => p.bpm).concat(run.goalHr != null ? [run.goalHr] : []);
  const lo = Math.min(...vals) - 3, hi = Math.max(...vals) + 3, t0 = pts[0].t, t1 = Math.max(t0 + 1, pts[pts.length - 1].t);
  const W = 1000, H = 230, xf = (t: number) => ((t - t0) / (t1 - t0)) * W, yf = (v: number) => 12 + (1 - (v - lo) / (hi - lo)) * (H - 24);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${xf(p.t).toFixed(1)} ${yf(p.bpm).toFixed(1)}`).join("");
  return (
    <figure className="nm-pacer">
      <figcaption className="nm-legend">{run.goalHr != null && <span><i data-k="dash" />your goal {run.goalHr}</span>}<span><i data-k="blue" />heart rate</span></figcaption>
      <div className="nm-pacer__plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Heart rate over the last two minutes${run.goalHr != null ? `, against your goal of ${run.goalHr}` : ""}`}>
          {run.goalHr != null && <line className="nm-pacer__pace" x1={0} x2={W} y1={yf(run.goalHr)} y2={yf(run.goalHr)} vectorEffect="non-scaling-stroke" />}
          <path className="nm-pacer__heart" d={d} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
    </figure>
  );
}

export function NmBioHero({ run, hrv, paceTested, moving }: { run: BioState; hrv: number | null; paceTested: boolean; /** Head moving now (gyroscope), for stillness. */ moving: boolean | null }) {
  const c = run.config;
  const still = useHistory(c.mode === "body" ? run.stillness * 100 : moving == null ? null : moving ? 0 : 100, !run.paused, 60);
  const stillness = c.mode === "body" ? run.stillness * 100 : still.length ? still.reduce((a, b) => a + b, 0) / still.length : null;
  const proto = feedbackProtocol(c.protocol);
  const rate = rateAt(c, run.elapsed);
  const onPace = run.breaths ? Math.round((100 * run.breathsInRhythm) / run.breaths) : null;
  const calm = c.metric ? (run.metric == null ? null : run.metric) : run.countedS >= 10 ? run.goodS / run.countedS : null;
  const big = c.mode === "breath" || c.mode === "resonance"
    ? { v: rateText(rate), unit: `breaths / min · ${c.mode === "resonance" ? "finding your pace" : paceTested ? "your resonance pace" : "a starting pace"}` }
    : c.mode === "body" ? { v: `${Math.round(run.stillness * 100)}%`, unit: "still · keep the body quiet" }
      : { v: run.hr == null ? "—" : String(Math.round(run.hr)), unit: run.goalHr != null ? `bpm · easing toward ${run.goalHr}` : "bpm · your goal sets after the first minute" };
  const line = c.mode === "breath" ? `The ${REWARD[c.scape].toLowerCase()} come in when breath and heart line up.`
    : c.mode === "body" ? `One ${REWARD[c.scape].toLowerCase().replace(/s$/, "")} call for each ${BODY_BIRD_S} s you keep still.`
      : c.metric ? `The ${NOUN[c.scape].toLowerCase()} lightens as ${proto?.name ?? "the score"} rises.` : `The ${NOUN[c.scape].toLowerCase()} softens as your heart settles.`;
  const statusWord = run.paused ? "Paused" : run.status === "held" ? "Holding: the heart sensor dropped out, nothing is counted" : null;
  return (
    <section className="nm-card nm-herocard nm-biohero" data-tint="blue" data-area="bio-live" data-mode={c.mode} aria-labelledby="bio-live">
      <span className="nm-hero__eyebrow" data-tone="blue">Biofeedback · {MODE[c.mode]} · {SCAPE[c.scape]}</span>
      <h2 id="bio-live" className="sr-only">{proto?.name ?? MODE[c.mode]} · {SCAPE[c.scape]}</h2>
      <div className="nm-hero__big"><b className="nm-num">{big.v}</b><span>{big.unit}</span></div>
      <p className="nm-hero__line"><span role="status">{statusWord ?? line}</span></p>
      {c.mode === "breath" || c.mode === "resonance" ? <PacerChart run={run} /> : c.mode === "heart" ? <HeartTrace run={run} /> : <div className="nm-pacer nm-pacer--still"><span className="nm-hbar" aria-hidden="true"><span data-tone="blue" style={{ width: `${Math.round(run.stillness * 100)}%` }} /></span></div>}
      <dl className="nf-readout nm-readout nm-hero__strip nm-biostrip">
        <div><dt>Heart</dt><dd>{run.hr == null ? "—" : <>{Math.round(run.hr)} <small>bpm</small></>}</dd></div>
        {c.mode !== "heart" && c.mode !== "body" && <div><dt>On pace</dt><dd data-tone="blue">{onPace == null ? "—" : `${onPace}%`}</dd></div>}
        <div><dt>Calm</dt><dd>{calm == null ? "—" : calm.toFixed(2)}</dd></div>
        <div><dt>Stillness</dt><dd>{stillness == null ? "—" : `${Math.round(stillness)}%`}</dd></div>
        <div><dt>HRV now</dt><dd data-tone="blue">{hrv == null ? "—" : <>{Math.round(hrv)} <small>ms</small></>}</dd></div>
      </dl>
    </section>
  );
}

/** Heart, beat to beat (Muse PPG): the swing with each breath. */
export function NmBeatCard({ run }: { run: BioState }) {
  const [firstSwing, setFirst] = useState<number | null>(null);
  if (firstSwing == null && run.lastSwing != null) setFirst(run.lastSwing);
  const newest = run.beats.length ? run.beats[run.beats.length - 1].at : 0;
  const pts = run.beats.filter((b) => b.at > newest - 40_000);
  let d = "";
  if (pts.length >= 4) {
    const lo = Math.min(...pts.map((p) => p.bpm)) - 2, hi = Math.max(...pts.map((p) => p.bpm)) + 2, t0 = pts[0].at, t1 = pts[pts.length - 1].at;
    d = pts.map((p, i) => `${i ? "L" : "M"}${(((p.at - t0) / Math.max(1, t1 - t0)) * 1000).toFixed(1)} ${(8 + (1 - (p.bpm - lo) / (hi - lo)) * 144).toFixed(1)}`).join("");
  }
  return (
    <NmCard title="Heart, beat to beat" aside="Muse PPG" className="nm-beat">
      {d ? (
        <svg className="nm-beat__plot" viewBox="0 0 1000 160" preserveAspectRatio="none" role="img" aria-label="Your heart rate, beat by beat, over the last 40 seconds">
          <path className="nm-beat__area" d={`${d}L1000 160L0 160Z`} />
          <path className="nm-beat__line" d={d} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : <p className="nm-empty nm-beat__plot">Your heart wave appears once the forehead sensor has a few clean beats.</p>}
      <p className="nm-mute nm-beat__cap">{run.lastSwing == null ? "Swing per breath · reading" : `Swing per breath ${Math.round(run.lastSwing)} bpm${firstSwing != null && Math.round(firstSwing) !== Math.round(run.lastSwing) ? ` · ${run.lastSwing > firstSwing ? "up" : "down"} from ${Math.round(firstSwing)} at start` : ""}`}</p>
    </NmCard>
  );
}

/** How the sound follows you: cause → what you hear, per mode, with the engine's real rules. */
export function howRows(run: BioState): Array<[string, string]> {
  const s = run.config.scape, noun = NOUN[s], reward = REWARD[s];
  if (run.config.metric) return [[`${feedbackProtocol(run.config.protocol)?.name ?? "Score"} rises`, `${noun} lightens`], [`At goal ${METRIC_BIRD_S} s`, `${reward} join, one by one`], ["Sensor drops out", `${noun} holds steady`], ["Head moves", "Nothing is counted"]];
  if (run.config.mode === "body") return [["Body still", `${noun} settles`], [`${BODY_BIRD_S} s still`, `One ${reward.toLowerCase().replace(/s$/, "")} call`], ["You move", `${noun} grows`], ["Motion sensor quiet", "Nothing is counted"]];
  if (run.config.mode === "heart") return [["Heart slows", s === "rain" ? "Rain softens to drizzle" : `${noun} softens`], [`At your goal ${HEART_BIRD_S} s`, `${reward} join, one by one`], ["Sensor drops out", `${noun} holds steady`], ["Head moves", "Nothing is counted"]];
  return [["Breath on pace", `${reward} join, one by one`], ["Heart swings in time", `${BREATHS_PER_BIRD} in rhythm, one call`], ["Sensor drops out", "Nothing is counted"], ["Head moves", "Nothing is counted"]];
}
export function NmHowCard({ run }: { run: BioState }) {
  return (
    <NmCard title="How the sound follows you" className="nm-how">
      <ul className="nm-how__rows">{howRows(run).map(([k, v]) => <li key={k}><span>{k}</span><i aria-hidden="true">→</i><span>{v}</span></li>)}</ul>
    </NmCard>
  );
}

/** The soundscape: its name and volume, the rewards so far, and a switch to another sound. */
export function NmScapeCard({ run }: { run: BioState }) {
  const { volume } = useBio();
  const s = run.config.scape;
  return (
    <NmCard title={SCAPE[s]} aside={`Vol ${Math.round(volume * 100)}%`} className="nm-scape">
      <div className="nm-scape__birds"><span className="nm-mute">{REWARD[s]}</span>
        <span className="nm-scape__dash" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <i key={i} data-on={i < Math.min(5, run.birds) ? "" : undefined} />)}</span>
        <span className="nm-scape__count">{run.birds} so far</span></div>
      <div className="nm-scape__ctl">
        <NmSeg size="s" label="Sound" value={s} onChange={(v) => bioStore.setScape(v)} options={(["rain", "forest", "ocean", "quiet"] as Scape[]).map((x) => ({ value: x, label: SCAPE[x] }))} />
        <input type="range" min={0} max={100} value={Math.round(volume * 100)} aria-label="Volume" onChange={(e) => bioStore.setVolume(Number(e.target.value) / 100)} />
      </div>
    </NmCard>
  );
}
