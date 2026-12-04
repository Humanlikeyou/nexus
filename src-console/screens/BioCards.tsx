/**
 * Decision 0082 (Round 5 mock-ups 19–20): biofeedback as its own session on the Neuro page.
 * Start card (Neurofeedback | Biofeedback, then Heart / Breath / Body, soundscape, length, volume),
 * the live session card for each mode, how the sound follows you, the resonance test and the summary.
 * Every number here is measured; anything not measured yet shows as not measured.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui";
import { bioStore, loadRecords, loadResonance, useBio } from "../neuro/bio/bioStore";
import {
  BODY_BIRD_S, BREATHS_PER_BIRD, DEFAULT_RATE, HEART_BIRD_S, HEART_GOAL_DROP, RESONANCE_RATES, RESONANCE_STAGE_S,
  levelWord, pacer, rateAt, sessionSeconds, type BioConfig, type BioMode, type BioRecord, type BioState, type ResonanceResult, type Scape,
} from "../neuro/bio/engine";
import { Seg } from "./NeuroCards";
import "./BioCards.css";

export type SessionKind = "neuro" | "bio";
type Mode = Exclude<BioMode, "resonance">;

const MODES: Array<{ id: Mode; title: string; line: string }> = [
  { id: "heart", title: "Heart", line: "Rain eases as your heart rate settles toward your goal. Birds when it stays down." },
  { id: "breath", title: "Breath", line: "A soft swell paces you at your resonance rate. Birds when your breathing matches it." },
  { id: "body", title: "Body", line: "Wind softens when you're still. Birds after a stretch of stillness." },
];
const SCAPES: Array<{ id: Scape; title: string; line: string }> = [
  { id: "rain", title: "Rain", line: "rain + birds" },
  { id: "forest", title: "Forest", line: "wind + birds" },
  { id: "ocean", title: "Ocean", line: "waves + gulls" },
  { id: "quiet", title: "Quiet", line: "soft tone only" },
];
const MODE_TITLE: Record<BioMode, string> = { heart: "Heart", breath: "Breath", body: "Body", resonance: "Resonance test" };
const SCAPE_TITLE: Record<Scape, string> = { rain: "Rain", forest: "Forest", ocean: "Ocean", quiet: "Quiet" };
const SOUND_NOUN: Record<Scape, string> = { rain: "Rain", forest: "Wind", ocean: "Waves", quiet: "Tone" };
const REWARD_NOUN: Record<Scape, string> = { rain: "bird", forest: "bird", ocean: "gull", quiet: "bell" };
const STATUS: Record<BioState["status"], { text: string; tone: "good" | "mid" | "none" }> = {
  starting: { text: "Starting", tone: "none" }, settling: { text: "Settling", tone: "good" }, calm: { text: "Calm", tone: "good" },
  held: { text: "Holding", tone: "mid" }, "in rhythm": { text: "In rhythm", tone: "good" }, "finding rhythm": { text: "Finding rhythm", tone: "none" },
  still: { text: "Still", tone: "good" }, moving: { text: "Moving", tone: "mid" }, paused: { text: "Paused", tone: "mid" },
};

export const clock = (s: number) => { const v = Math.max(0, Math.floor(s)); return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`; };
const rateText = (r: number) => (Number.isInteger(r) ? String(r) : r.toFixed(1));
const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const whenText = (iso: string) => { const d = new Date(iso), days = (Date.now() - d.getTime()) / 864e5; return days < 6 ? DAY.format(d) : DATE.format(d); };

/** The two kinds of session, side by side at the top of the Start card. */
export function KindPicker({ kind, onKind, disabled }: { kind: SessionKind; onKind: (k: SessionKind) => void; disabled?: boolean }) {
  return (
    <div className="bio-kind" role="group" aria-label="Kind of session">
      <button type="button" aria-pressed={kind === "neuro"} data-on={kind === "neuro" ? "" : undefined} disabled={disabled} onClick={() => onKind("neuro")}>
        <span className="nx-eyebrow bio-kind__k" data-tone="brain">Brain</span><b>Neurofeedback</b>
        <span className="mb-face__note">Your brainwaves drive the light and tone. Calibrate first, then train.</span>
      </button>
      <button type="button" aria-pressed={kind === "bio"} data-on={kind === "bio" ? "" : undefined} data-tone="body" disabled={disabled} onClick={() => onKind("bio")}>
        <span className="nx-eyebrow bio-kind__k" data-tone="body">Body</span><b>Biofeedback</b>
        <span className="mb-face__note">Your heart, breath and stillness drive the sound. No brainwaves needed.</span>
      </button>
    </div>
  );
}

/** Night resting heart rate: the median of the last 7 nights NOOP has. */
export function restingFrom(days: Array<{ restingHr: number | null }> | undefined): number | null {
  const v = (days ?? []).slice(-7).map((d) => d.restingHr).filter((x): x is number => typeof x === "number" && x > 0).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : null;
}

export function useResonance(): ResonanceResult | null {
  const [r, setR] = useState<ResonanceResult | null>(null);
  const { endedTest } = useBio();
  useEffect(() => { let alive = true; void loadResonance().then((x) => { if (alive) setR(x); }); return () => { alive = false; }; }, [endedTest]);
  return r;
}

export type BioDraft = { mode: Mode; scape: Scape; minutes: number };
let draftMemo: BioDraft = { mode: "heart", scape: "rain", minutes: 10 };

export function BioStartCard({ deviceName, connected, busy, restingHr, resonance, kindPicker, onStart, connectAction, children }: {
  deviceName: string; connected: boolean; busy: boolean; restingHr: number | null; resonance: ResonanceResult | null;
  kindPicker: ReactNode; onStart: (config: BioConfig) => void; connectAction: ReactNode; children?: ReactNode;
}) {
  const [draft, setDraftState] = useState<BioDraft>(draftMemo);
  const setDraft = (d: Partial<BioDraft>) => setDraftState((prev) => (draftMemo = { ...prev, ...d }));
  const { volume } = useBio();
  const config: BioConfig = { ...draft, restingHr, rate: resonance?.rate ?? DEFAULT_RATE, swingGoal: swingGoalFrom(resonance) };
  return (
    <section className="mb-section nx-card nx-start bio-start" data-area="bio-start" aria-labelledby="nx-start">
      <div className="mb-section__head"><h2 id="nx-start" className="mb-section__title nx-start__title">Start a session</h2><span className="mb-face__aside">{connected ? `${deviceName} · forehead heart sensor and motion sensor` : "No headset connected"}</span></div>
      {kindPicker}
      <div className="nx-pick__col"><span className="mb-face__k">What should the sound follow?</span>
        <div className="bio-modes" role="group" aria-label="Biofeedback mode">
          {MODES.map((m) => (
            <button key={m.id} type="button" aria-pressed={draft.mode === m.id} data-on={draft.mode === m.id ? "" : undefined} disabled={busy} onClick={() => setDraft({ mode: m.id })}>
              <b>{m.title}</b><span className="mb-face__note">{m.line}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="nx-pick">
        <div className="nx-pick__col"><span className="mb-face__k">Soundscape</span>
          <div className="bio-scapes" role="group" aria-label="Soundscape">
            {SCAPES.map((s) => (
              <button key={s.id} type="button" aria-pressed={draft.scape === s.id} data-on={draft.scape === s.id ? "" : undefined} disabled={busy} onClick={() => setDraft({ scape: s.id })}>
                <b>{s.title}</b><span className="mb-face__note">{s.line}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="nx-pick__col"><span className="mb-face__k">How long</span>
          <Seg label="Session length" disabled={busy} value={draft.minutes} options={[5, 10, 20].map((m) => ({ value: m, label: `${m} min` }))} onChange={(m) => setDraft({ minutes: m })} />
          <label className="mb-face__k bio-vol" htmlFor="bio-vol">Volume · {Math.round(volume * 100)}%</label>
          <input id="bio-vol" className="bio-range" type="range" min={0} max={100} value={Math.round(volume * 100)} onChange={(e) => bioStore.setVolume(Number(e.target.value) / 100)} />
        </div>
      </div>
      <div className="nx-go">
        {connected
          ? <Button variant="primary" className="nx-go__btn bio-go" disabled={busy} loading={busy} onClick={() => onStart(config)}>{`Start ${draft.minutes}-minute ${MODE_TITLE[draft.mode]} session`}</Button>
          : connectAction}
        <p className="nx-go__hint bio-go__hint">Eyes closed is fine: the sound carries it. <button type="button" className="nx-link nx-link--inline" onClick={() => bioStore.preview(draft.scape)}>Preview the soundscape</button></p>
      </div>
      {children}
      <p className="mb-face__note">For relaxation. It isn&apos;t a medical treatment. Heart rate is a forehead estimate, not a medical reading.</p>
    </section>
  );
}

/** The swing that counts as in rhythm: half your best swing from the resonance test (at least 4 bpm), or 6 bpm until it has run. */
export function swingGoalFrom(r: ResonanceResult | null): number {
  const best = r ? Math.max(0, ...r.swings.map((s) => s.swing ?? 0)) : 0;
  return best > 0 ? Math.max(4, Math.round(best / 2)) : 6;
}

function Stat({ k, v, note, reward }: { k: string; v: ReactNode; note?: ReactNode; reward?: boolean }) {
  return <div className="nx-tile bio-stat" data-reward={reward ? "" : undefined}><span className="mb-face__note">{k}</span><b className="nx-num">{v}</b>{note && <span className="mb-face__note">{note}</span>}</div>;
}

/** Heart rate over the last two minutes, with the goal as a dashed line. */
function HeartChart({ trace, goal, label }: { trace: BioState["trace"]; goal: number | null; label: string }) {
  const pts = trace.slice(-60);
  if (pts.length < 2) return <div className="bio-chart bio-chart--empty"><p className="mb-face__note">The line starts once the heart sensor has a few clean beats.</p></div>;
  const vals = pts.map((p) => p.bpm).concat(goal != null ? [goal] : []);
  const lo = Math.min(...vals) - 3, hi = Math.max(...vals) + 3, t0 = pts[0].t, t1 = Math.max(t0 + 1, pts[pts.length - 1].t);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * 716 + 2, y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * 116;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.bpm).toFixed(1)}`).join(" ");
  return (
    <svg className="bio-chart" viewBox="0 0 720 140" role="img" aria-label={label}>
      {goal != null && <><line className="bio-chart__goal" x1="0" x2="720" y1={y(goal)} y2={y(goal)} /><text className="bio-chart__label" x="716" y={y(goal) - 6} textAnchor="end">your goal {goal}</text></>}
      <path className="bio-chart__halo" d={d} /><path className="bio-chart__line" d={d} />
    </svg>
  );
}

/** Beat-to-beat heart rate over the last minute: it should rise with each breath in and fall with each breath out. */
function BeatWave({ beats }: { beats: BioState["beats"] }) {
  const newest = beats.length ? beats[beats.length - 1].at : 0;
  const pts = beats.filter((b) => b.at > newest - 60_000);
  if (pts.length < 4) return <div className="bio-chart bio-chart--wave bio-chart--empty"><p className="mb-face__note">Your heart wave appears once the heart sensor has a few clean beats.</p></div>;
  const lo = Math.min(...pts.map((p) => p.bpm)) - 2, hi = Math.max(...pts.map((p) => p.bpm)) + 2, t0 = pts[0].at, t1 = pts[pts.length - 1].at;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(((p.at - t0) / Math.max(1, t1 - t0)) * 716 + 2).toFixed(1)} ${(6 + (1 - (p.bpm - lo) / (hi - lo)) * 98).toFixed(1)}`).join(" ");
  return <svg className="bio-chart bio-chart--wave" viewBox="0 0 720 110" role="img" aria-label="Your heart rate, beat by beat, over the last minute"><path className="bio-chart__line" d={d} /></svg>;
}

/** The pacer circle, animated every frame from the session clock. */
function Pacer({ run }: { run: BioState }) {
  const ref = useRef<HTMLDivElement>(null), word = useRef<HTMLSpanElement>(null);
  const live = useRef(run);
  useEffect(() => { live.current = run; }, [run]);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const r = live.current, el = r.paused ? r.elapsed : r.elapsed + (Date.now() - r.lastAt) / 1000;
      const from = r.config.mode === "resonance" ? Math.floor(el / RESONANCE_STAGE_S) * RESONANCE_STAGE_S : 0;
      const p = pacer(rateAt(r.config, el), el, from);
      if (ref.current) ref.current.style.setProperty("--bio-size", String(0.62 + 0.38 * p.size));
      if (word.current) word.current.textContent = r.paused ? "Paused" : p.phase === "in" ? "Breathe in" : "Breathe out";
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  const rate = rateAt(run.config, run.elapsed), p = pacer(rate, 0);
  return <div ref={ref} className="bio-pacer" role="img" aria-label={`Breathing pacer: breathe in as the circle grows, out as it shrinks, ${rateText(rate)} breaths a minute`}><span ref={word}>{p.phase === "in" ? "Breathe in" : "Breathe out"}</span></div>;
}

function Controls({ run }: { run: BioState }) {
  return (
    <div className="bio-controls">
      <label className="bio-sound"><span className="sr-only">Sound</span>
        <select value={run.config.scape} onChange={(e) => bioStore.setScape(e.target.value as Scape)} aria-label="Sound">
          {SCAPES.map((s) => <option key={s.id} value={s.id}>{`Sound: ${s.title}`}</option>)}
        </select>
      </label>
      <Button variant="secondary" onClick={() => (run.paused ? bioStore.resume() : bioStore.pause())}>{run.paused ? "Resume" : "Pause"}</Button>
      <Button variant="secondary" className="bio-end" onClick={() => bioStore.end()}>End session</Button>
    </div>
  );
}

/** The live session card: one big signal, the sound doing the work. */
export function BioLiveCard({ run }: { run: BioState }) {
  const c = run.config, total = sessionSeconds(c), st = STATUS[run.status];
  const head = (
    <div className="bio-stage__head">
      <h2 id="bio-live" className="bio-stage__title">{MODE_TITLE[c.mode]} · {SCAPE_TITLE[c.scape]}</h2>
      <span className="bio-stage__clock"><span className="nx-st" data-tone={st.tone}><i aria-hidden="true" />{st.text}</span><b className="nx-num bio-stage__time">{clock(run.elapsed)}</b>{c.mode !== "body" && <span className="mb-face__note">of {clock(total)}</span>}</span>
    </div>
  );
  const pct = run.countedS >= 10 ? `${Math.round((100 * run.goodS) / run.countedS)}%` : "—";
  if (c.mode === "heart") {
    const word = levelWord(run.level), was = run.peak && levelWord(run.peak.level) !== word ? `was ${levelWord(run.peak.level).toLowerCase()} ${run.peak.t > 0 ? `at ${clock(run.peak.t)}` : "at the start"}` : "since the start";
    return (
      <section className="bio-stage" data-area="bio-live" data-mode="heart" aria-labelledby="bio-live">
        {head}
        <div className="bio-big"><b className="nx-num">{run.hr == null ? "—" : Math.round(run.hr)}</b><span>bpm</span></div>
        <HeartChart trace={run.trace} goal={run.goalHr} label={`Heart rate over the last two minutes${run.goalHr != null ? `, against your goal of ${run.goalHr}` : ""}`} />
        <div className="bio-stats">
          <Stat k={`${SOUND_NOUN[c.scape]} now`} v={run.goalHr == null ? "Steady" : word} note={run.goalHr == null ? "eases once your goal is set" : was} />
          <Stat reward k="Birds" v={run.birds} note={`each = ${HEART_BIRD_S} s held calm`} />
          <Stat k="Calm so far" v={pct} note={run.goalHr == null ? "goal sets after the first minute" : "at or under your goal"} />
        </div>
        <Controls run={run} />
      </section>
    );
  }
  if (c.mode === "body") {
    return (
      <section className="bio-stage" data-area="bio-live" data-mode="body" aria-labelledby="bio-live">
        {head}
        <div className="bio-still"><span className="mb-face__note">Stillness</span>
          <div className="bio-bar" role="meter" aria-label="Stillness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(run.stillness * 100)}><span style={{ width: `${Math.round(run.stillness * 100)}%` }} /></div>
          <span className="mb-face__note">{SOUND_NOUN[c.scape]} calm as you settle · one {REWARD_NOUN[c.scape]} call after each {BODY_BIRD_S} s of stillness · {run.birds} so far{run.status === "held" ? " · motion sensor quiet: nothing is counted" : ""}</span>
        </div>
        <Controls run={run} />
      </section>
    );
  }
  const rate = rateAt(c, run.elapsed), p = pacer(rate, 0);
  const stage = Math.min(RESONANCE_RATES.length, Math.floor(run.elapsed / RESONANCE_STAGE_S) + 1);
  return (
    <section className="bio-stage" data-area="bio-live" data-mode={c.mode} aria-labelledby="bio-live">
      {head}
      <Pacer run={run} />
      <p className="mb-face__note bio-rate">{rateText(rate)} breaths a minute · {c.mode === "resonance" ? `rate ${stage} of ${RESONANCE_RATES.length}` : c.rate === DEFAULT_RATE ? "until you find your resonance rate" : "your resonance rate"} · in {p.inS.toFixed(1)} s, out {p.outS.toFixed(1)} s</p>
      <BeatWave beats={run.beats} />
      <div className="bio-stats">
        <Stat k="Heart swing per breath" v={run.lastSwing == null ? "—" : `${Math.round(run.lastSwing)} bpm`} note="bigger = more in rhythm" />
        {c.mode === "breath" && <Stat reward k="Birds" v={run.birds} note={`each = ${BREATHS_PER_BIRD} breaths in rhythm`} />}
        {c.mode === "breath" ? <Stat k="Breaths in rhythm" v={run.breaths ? `${Math.round((100 * run.breathsInRhythm) / run.breaths)}%` : "—"} note={`swing of ${c.swingGoal} bpm or more`} />
          : <Stat k="Breaths read" v={run.breaths} note="the first 30 s of each rate settle" />}
      </div>
      <Controls run={run} />
    </section>
  );
}

/** Beside a Heart or Body session: how the sound follows you, with the real goal. */
export function BioHowCard({ run, restingHr }: { run: BioState; restingHr: number | null }) {
  const c = run.config, noun = SOUND_NOUN[c.scape];
  const tiles: Array<[string, string]> = c.mode === "body" ? [
    [noun, `Calmer as you keep still; stronger when you move. It changes slowly, over seconds.`],
    [`${REWARD_NOUN[c.scape][0].toUpperCase()}${REWARD_NOUN[c.scape].slice(1)}s`, `One call after each ${BODY_BIRD_S} s of stillness. The goal is fixed for the whole session.`],
    ["Signal", "The headband's motion sensor. If it goes quiet, the sound holds steady and nothing is counted."],
  ] : [
    [noun, `Heavier when your heart rate is well above your goal; lighter as it comes down. It changes slowly, over seconds, never jumpy.`],
    [`${REWARD_NOUN[c.scape][0].toUpperCase()}${REWARD_NOUN[c.scape].slice(1)}s`, `One call each time you hold at or under your goal for ${HEART_BIRD_S} seconds. The goal is fixed for the whole session: it never gets harder because you did well.`],
    ["Your goal", run.goalHr != null
      ? `${run.goalHr} bpm: ${HEART_GOAL_DROP} under the ${run.startHr} you started at${restingHr != null ? `, never under your night resting rate of ${Math.round(restingHr)} (WHOOP, last 7 nights)` : ""}. Shown as the dashed line.`
      : `Set after the first minute: ${HEART_GOAL_DROP} bpm under where you start${restingHr != null ? `, never under your night resting rate of ${Math.round(restingHr)} (WHOOP, last 7 nights)` : ""}.`],
    ["Signal", `Forehead heart sensor · ${run.hr != null ? "good" : "not reading yet"}. If it drops out, the ${noun.toLowerCase()} holds steady and nothing is counted.`],
  ];
  return (
    <aside className="mb-section nx-card bio-side" data-area="bio-side" aria-labelledby="bio-how">
      <h2 id="bio-how" className="mb-section__title">How the sound follows you</h2>
      {tiles.map(([k, line]) => <div key={k} className="nx-tile"><b>{k}</b><span className="mb-face__note">{line}</span></div>)}
    </aside>
  );
}

/** Find your resonance rate: six rates, two minutes each; the biggest heart swing wins. */
export function ResonanceCard({ result, connected, busy, onRun, running }: { result: ResonanceResult | null; connected: boolean; busy: boolean; onRun: () => void; running?: boolean }) {
  const max = result ? Math.max(1, ...result.swings.map((s) => s.swing ?? 0)) : 1;
  return (
    <section className="mb-section nx-card bio-side" data-area="bio-side" aria-labelledby="bio-res">
      <div className="mb-section__head"><h2 id="bio-res" className="mb-section__title">Find your resonance rate</h2><span className="mb-face__note">once · about 12 min</span></div>
      <p className="mb-face__note bio-res__line">Breathe with the pacer at six rates, two minutes each. The rate where your heart swings most is yours.</p>
      {result ? (
        <>
          <div className="bio-res__bars" role="img" aria-label={`Heart swing per breath at each rate: ${result.swings.map((s) => `${rateText(s.rate)} is ${s.swing == null ? "not read" : `${Math.round(s.swing)} beats`}`).join(", ")}`}>
            {result.swings.map((s) => <span key={s.rate} data-best={s.rate === result.rate ? "" : undefined} style={{ height: `${Math.max(4, ((s.swing ?? 0) / max) * 100)}%` }} />)}
          </div>
          <div className="bio-res__axis">{result.swings.map((s) => <span key={s.rate} data-best={s.rate === result.rate ? "" : undefined}>{rateText(s.rate)}</span>)}</div>
          <div className="nx-tile"><span className="mb-face__note">Your resonance rate</span><b className="bio-res__rate">{rateText(result.rate)} breaths a minute</b><span className="mb-face__note">Measured {whenText(result.at)} · test again in a month</span></div>
        </>
      ) : (
        <div className="nx-tile"><span className="mb-face__note">Your resonance rate</span><b>Not measured yet</b><span className="mb-face__note">Breath sessions pace you at {DEFAULT_RATE} breaths a minute until you run the test.</span></div>
      )}
      {!running && <Button variant="secondary" disabled={!connected || busy} onClick={onRun}>{result ? "Run the test again" : "Run the test"}</Button>}
    </section>
  );
}

/** After a session: what was measured, what helped, and the recording. */
export function BioSummaryCard({ record, onOpenRecording, onDone }: { record: BioRecord; onOpenRecording?: (id: string) => void; onDone?: () => void }) {
  const [note, setNote] = useState(record.note);
  const [saved, setSaved] = useState(false);
  const tiles: Array<[string, ReactNode, boolean?]> = record.mode === "body"
    ? [["Still time", record.goodPct == null ? "—" : `${record.goodPct}%`], ["Calls", record.birds, true]]
    : [
      ["Heart rate", record.hrStart != null && record.hrEnd != null ? `${record.hrStart} → ${record.hrEnd} bpm` : "—"],
      [record.mode === "breath" ? "Breaths in rhythm" : "Calm time", record.goodPct == null ? "—" : `${record.goodPct}%`],
      ["Birds", record.birds, true],
      ["HRV (strap)", "after sync"],
    ];
  return (
    <section className="mb-section nx-card bio-side" data-area="bio-summary" aria-labelledby="bio-sum">
      <div className="mb-section__head"><h2 id="bio-sum" className="mb-section__title">Session summary · {MODE_TITLE[record.mode]}</h2><span className="mb-face__note">{clock(record.seconds)}</span></div>
      <div className="nx-tiles nx-tiles--2">{tiles.map(([k, v, reward]) => <div key={k} className="nx-tile"><span className="mb-face__note">{k}</span><b className="nx-num" data-reward={reward ? "" : undefined}>{v}</b></div>)}</div>
      <label className="mb-face__k" htmlFor="bio-note">What helped?</label>
      <textarea id="bio-note" className="bio-note" value={note} placeholder="Long out-breaths, a softer jaw…" onChange={(e) => { setNote(e.target.value); setSaved(false); }} />
      <div className="bio-controls bio-controls--start">
        <Button variant="primary" className="bio-go bio-go--small" onClick={() => { void bioStore.saveNote(note).then(() => setSaved(true)); }}>{saved ? "Saved" : "Save"}</Button>
        {record.sessionId && onOpenRecording && <Button variant="secondary" onClick={() => onOpenRecording(record.sessionId as string)}>Open recording</Button>}
        <Button variant="plain" onClick={() => { bioStore.dismiss(); onDone?.(); }}>Done</Button>
      </div>
    </section>
  );
}

/** After a resonance test that couldn't read enough clean breaths. */
export function ResonanceMissCard() {
  return (
    <section className="mb-section nx-card bio-side" data-area="bio-summary" aria-labelledby="bio-miss">
      <h2 id="bio-miss" className="mb-section__title">Resonance test</h2>
      <p className="mb-face__note">Not enough clean heartbeats to compare the rates. Moisten the forehead sensor, sit still, and run it again.</p>
      <Button variant="secondary" onClick={() => bioStore.dismiss()}>Done</Button>
    </section>
  );
}

/** Recent biofeedback sessions, newest first (saved on this Mac). */
export function BioRecentCard({ onOpenRecording }: { onOpenRecording?: (id: string) => void }) {
  const { ended } = useBio();
  const [list, setList] = useState<BioRecord[] | null>(null);
  useEffect(() => { let alive = true; const t = window.setTimeout(() => { void loadRecords().then((l) => { if (alive) setList(l); }); }, ended ? 300 : 0); return () => { alive = false; window.clearTimeout(t); }; }, [ended]);
  const DT = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="mb-section nx-card bio-recent" data-area="bio-recent" aria-labelledby="bio-recent">
      <div className="mb-section__head"><h2 id="bio-recent" className="mb-section__title">Biofeedback sessions</h2><span className="mb-face__note">newest first</span></div>
      {list == null ? <p className="mb-face__note">Reading…</p> : !list.length ? <p className="mb-face__note">Your first biofeedback session will appear here.</p> : (
        <ul className="bio-recent__list">
          {list.slice(0, 5).map((r) => (
            <li key={r.id} className="nx-tile bio-recent__row">
              <span><b>{MODE_TITLE[r.mode]} · {SCAPE_TITLE[r.scape]}</b><span className="mb-face__note"> · {DT.format(new Date(r.at))} · {clock(r.seconds)}</span></span>
              <span className="mb-face__note">{[r.hrStart != null && r.hrEnd != null ? `${r.hrStart} → ${r.hrEnd} bpm` : null, r.goodPct != null ? `${r.goodPct}% ${r.mode === "body" ? "still" : r.mode === "breath" ? "in rhythm" : "calm"}` : null, `${r.birds} ${r.scape === "ocean" ? "gulls" : r.scape === "quiet" ? "bells" : "birds"}`, r.note ? `“${r.note}”` : null].filter(Boolean).join(" · ")}</span>
              {r.sessionId && onOpenRecording && <button type="button" className="nx-link nx-link--inline" onClick={() => onOpenRecording(r.sessionId as string)}>Open recording ›</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export { MODE_TITLE };
