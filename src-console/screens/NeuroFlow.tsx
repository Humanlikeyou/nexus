import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { deriveElectrodeMode, isOutputAllowed } from "../legacy-core/lib/electrode/electrodePolicy";
import { useAudioFeedback } from "../legacy-core/hooks/useAudioFeedback";
import { loadKv, saveKv } from "../bridge";
import { AmaraLens } from "../components/AmaraLens/AmaraLens";
import { GOALS, NOTES_KEY, sessionNoteKey, SENSORS, goalOf, parseNotes, recommendedGoal, suggestedStrategy, type NfNote } from "../neuro/goals";
import { AUX_PROVEN, FIT_LABEL, HOLD_COPY, feedbackLevel, type ChannelFit } from "../neuro/training";
import { cueFor } from "../neuro/feedbackAudio";
import type { MuseTelemetry } from "../neuro/telemetryStore";
import type { useTraining } from "../neuro/useTraining";
import { useFeedbackSoundscape } from "../neuro/useFeedbackSoundscape";
import { useMindscapeSound } from "../neuro/mindscape/useMindscapeSound";
import type { MindscapeInput } from "../neuro/mindscape/sound";
import type { FeedbackView } from "../neuro/mindscape/viewPref";
import { MindscapeStage } from "./MindscapeStage";
import { speakLine } from "../neuro/amaraVoice";
import { loadSoundPrefs, peekSoundPrefs, saveSoundPrefs } from "../neuro/feedbackSoundPrefs";
import { useNow } from "../shell/useNow";
import type { RecordedSession } from "../types";
import { Button, Figure, Figures, SegmentedControl, Sparkline, TextArea } from "../ui";
import "./NeuroFlow.css";

type Training = ReturnType<typeof useTraining>;
/** The light should breathe with the brain, not flicker with each reading. */
const LENS_SMOOTHING = { attackMs: 420, releaseMs: 1300 };
const seconds = (value: number) => (value >= 60 ? `${Math.round(value / 60)} min` : `${Math.round(value)} s`);

/** Real AUX samples, or nothing. Output stays locked: isOutputAllowed() is false by policy. */
function ElectrodeLine({ aux }: { aux: MuseTelemetry["aux"] }) {
  const now = useNow(1_000).getTime();
  if (!aux) return null;
  const mode = deriveElectrodeMode(true, now - aux.lastPacketAt < 3_000, "live", 1);
  return <p className="nf-electrode" data-mode={mode}><i aria-hidden="true" />Myndlift electrode: {mode === "read" ? "reading" : "no signal"}{isOutputAllowed() ? "" : ", read only"}</p>;
}

function Lens({ state, level }: { state: "idle" | "thinking" | "speaking"; level: number }) {
  return <div className="nf-lens"><AmaraLens state={state} size={320} level={level} smoothing={LENS_SMOOTHING} decorative /></div>;
}

function useNotes() {
  const [notes, setNotes] = useState<NfNote[]>([]);
  useEffect(() => {
    let live = true;
    loadKv(NOTES_KEY).then((raw) => { if (live) setNotes(parseNotes(raw)); }, () => undefined);
    return () => { live = false; };
  }, []);
  const add = (note: NfNote) => {
    const next = [note, ...notes].slice(0, 200);
    setNotes(next);
    saveKv(NOTES_KEY, JSON.stringify(next)).catch(() => undefined);
  };
  return { notes, add };
}

function GoalStep({ training, aux, lastNote, action }: { training: Training; aux: MuseTelemetry["aux"]; lastNote: NfNote | null; action: ReactNode }) {
  const protocol = training.protocols.find((item) => item.id === training.protocolId) ?? null;
  const goal = protocol ? goalOf(protocol.id) : null;
  const recommended = recommendedGoal(!!aux);
  const options = [...GOALS.map((item) => ({ value: item.id, label: item.title })), { value: "record", label: "Just record" }];
  return (
    <section className="nf-step" aria-label="Choose a goal">
      <h2 className="nf-step__title">What would you like from this session?</h2>
      <SegmentedControl label="Goal" value={goal?.id ?? "record"} options={options}
        onChange={(id) => training.setProtocolId(id === "record" ? "off" : GOALS.find((item) => item.id === id)!.protocolIds[0])} />
      {goal && protocol ? (
        <>
          <p className="nf-step__line">{goal.line}{recommended === goal.id && <span className="nf-recommended"> Recommended with your electrode.</span>}</p>
          {goal.protocolIds.length > 1 && (
            <SegmentedControl label="Session type" size="small" value={protocol.id} onChange={training.setProtocolId}
              options={goal.protocolIds.map((id) => ({ value: id, label: training.protocols.find((item) => item.id === id)?.name ?? id }))} />
          )}
          <p className="nf-strategy"><span>Try this</span>{suggestedStrategy(protocol)}</p>
          <p className="nf-meta">{protocol.defaultDurationMin} minutes{protocol.eyesClosed ? " · Eyes closed, soft sound guides you" : " · Watch the light, or close your eyes"}</p>
        </>
      ) : <p className="nf-step__line">Records your session with no feedback.</p>}
      {lastNote && <p className="nf-meta">Last time: {lastNote.note}</p>}
      <ElectrodeLine aux={aux} />
      <div className="nf-actions">{action}</div>
      <p className="nf-note">For relaxation and attention training. It isn't a medical treatment.</p>
    </section>
  );
}

function FitStep({ fit, ready, onContinue, aux, action }: { fit: Record<string, ChannelFit>; ready: boolean; onContinue: () => void; aux: MuseTelemetry["aux"]; action: ReactNode }) {
  return (
    <section className="nf-step" aria-label="Headband fit">
      <h2 className="nf-step__title">Settle the headband</h2>
      <p className="nf-step__line">Sit still and let the sensors find your skin. Moisten the forehead sensors if one stays poor.</p>
      <ul className="nf-fit" aria-label="Sensor contact">
        {SENSORS.map(({ channel, name }) => {
          const quality = fit[channel] ?? "none";
          return <li key={channel} data-quality={quality}><i aria-hidden="true" /><span>{name}</span><span className="nf-fit__state">{FIT_LABEL[quality]}</span></li>;
        })}
      </ul>
      <ElectrodeLine aux={aux} />
      <div className="nf-actions">
        <Button variant="primary" disabled={!ready} onClick={onContinue}>{ready ? "Begin baseline" : "Waiting for good contact"}</Button>
        {action}
      </div>
    </section>
  );
}

function BaselineStep({ closed, percent, hold, action }: { closed: boolean; percent: number; hold: string | null; action: ReactNode }) {
  return (
    <section className="nf-live" aria-label="Baseline">
      <Lens state="thinking" level={0} />
      <p className="nf-live__label">{closed ? "Close your eyes" : "Eyes open, look softly at the light"}</p>
      <p className="nf-live__sub" role="status">{hold ?? (closed ? "A soft bell will tell you when it's done." : "Twenty seconds, then eyes closed. This is your own starting point.")}</p>
      <div className="nf-progress" role="progressbar" aria-label="Baseline" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><i style={{ transform: `scaleX(${percent / 100})` }} /></div>
      <div className="nf-actions nf-actions--center">{action}</div>
    </section>
  );
}

/** Prompt 33 (mock-up 03): the score each second against the reward threshold, both 0–100. */
function TargetChart({ scores, threshold }: { scores: number[]; threshold: number | null }) {
  const W = 1000, H = 220;
  if (scores.length < 2) return <div className="nm-target nm-target--empty"><span className="nm-mute">Time in target · this session</span><p className="nm-empty">The line starts after a few seconds of clean signal.</p></div>;
  const y = (v: number) => 12 + (1 - v / 100) * (H - 24);
  const d = scores.map((v, i) => `${i ? "L" : "M"}${((i / (scores.length - 1)) * W).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const last = scores[scores.length - 1];
  return (
    <figure className="nm-target">
      <figcaption className="nm-mute">Time in target · this session</figcaption>
      <div className="nm-target__plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Score over the session, now ${Math.round(last)}${threshold != null ? `, target ${Math.round(threshold)}` : ""}`}>
          <path className="nm-target__area" d={`${d}L${W} ${H}L0 ${H}Z`} />
          {threshold != null && <line className="nm-target__goal" x1={0} x2={W} y1={y(threshold)} y2={y(threshold)} vectorEffect="non-scaling-stroke" />}
          <path className="nm-target__line" d={d} vectorEffect="non-scaling-stroke" />
        </svg>
        <i className="nm-target__dot" style={{ top: `${(y(last) / H) * 100}%` }} aria-hidden="true" />
        {threshold != null && <span className="nm-target__label" style={{ top: `${(y(threshold) / H) * 100}%` }}>target · adapts every 30 s</span>}
      </div>
    </figure>
  );
}

const share = (b: Record<string, number> | null, k: string) => {
  if (!b) return null;
  const t = ["delta", "theta", "alpha", "beta", "gamma"].reduce((a, x) => a + (b[x] ?? 0), 0);
  return t > 0 ? ((b[k] ?? 0) / t) * 100 : null;
};

function TrainingStep({ training, soundOn, onSound, action, volume, onVolume, view = "classic", bands = null }: { training: Training; soundOn: boolean; onSound: () => void; action: ReactNode; volume: number; onVolume: (v: number) => void; view?: FeedbackView; /** Live band power (relative), for the stat strip. */ bands?: Record<string, number> | null }) {
  const { state } = training;
  const protocol = training.protocols.find((item) => item.id === training.protocolId);
  // Decision 0059: visual feedback can be switched off in Neuro › Training (it is on by default).
  const visual = training.settingsFor?.(training.protocolId)?.visualFeedback ?? true;
  const level = visual ? feedbackLevel(state) : 0;
  const held = state.phase === "held";
  const paused = !!training.paused;
  // Prompt 33: the score line and the threshold under the hero (0–100), one point a second.
  const scoreNow = state.metric?.score == null ? null : state.metric.score * 100;
  const scores = useScoreHistory(scoreNow, !paused && !held);
  const threshold = state.metric?.threshold == null ? null : Math.min(98, state.metric.threshold * 100);
  const goal = protocol ? goalOf(protocol.id) : null;
  const eyebrow = ["Train", goal?.title, state.metric?.name ?? protocol?.name].filter(Boolean).join(" · ");
  const alpha = share(bands, "alpha"), theta = share(bands, "theta");
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);
  const dec = (v: number | null | undefined) => (v == null ? "—" : (v / 100).toFixed(2));
  return (
    <section className="nf-live nm-hero" aria-label="Live feedback" data-held={held || paused || undefined} data-view={view}>
      {/* N6: Mindscape is the same feedback drawn as a world (View on the live bar); Classic is the light. */}
      {view === "mindscape"
        ? <MindscapeStage hud={`${state.metric?.name ?? "Calm"} ${state.metric?.score == null ? "—" : `${Math.round(state.metric.score * 100)}%`}${state.signal?.action === "reward" ? " · the world is growing" : ""}`}
            input={{ score: state.metric?.score ?? (state.relaxation == null ? null : state.relaxation / 100), inTarget: state.signal?.action === "reward" && !state.signal.gated, held, jaw: state.hold === "jaw", follow: "brain", breathBpm: null, heartBpm: null, coherence: null, paused, reducedMotion: false }} />
        : <div className="nm-hero__glow" aria-hidden="true"><Lens state="speaking" level={paused ? 0 : level} /></div>}
      <span className="nm-hero__eyebrow">{eyebrow}</span>
      <div className="nm-hero__big"><b className="nm-num">{state.targetPercent == null ? "—" : `${Math.round(state.targetPercent)}%`}</b><span>in target</span></div>
      <p className="nm-hero__line"><span className="nf-live__label" role="status" aria-live="polite">{paused ? "Paused" : held ? "Feedback held" : state.label}</span><span className="nf-live__sub">{paused ? "Scoring, sound and the clock are paused. Resume when you are ready." : state.hold ? HOLD_COPY[state.hold] : protocol ? suggestedStrategy(protocol) : ""}</span></p>
      {view !== "mindscape" && <TargetChart scores={scores} threshold={threshold} />}
      <div className="nm-hero__strip">
        <dl className="nf-readout nm-readout">
          <div><dt>Alpha{state.auxSource ? " · back" : ""}</dt><dd data-tone="mint">{pct(alpha)}</dd></div>
          <div><dt>Theta</dt><dd>{pct(theta)}</dd></div>
          <div><dt>Focus</dt><dd>{dec(state.focus)}</dd></div>
          <div><dt>Calm</dt><dd data-tone="mint">{dec(state.relaxation)}</dd></div>
          {state.metric && <div><dt>{state.metric.name}</dt><dd>{state.metric.score == null ? "—" : `${Math.round(state.metric.score * 100)}%`}</dd></div>}
        </dl>
        <div className="nm-hero__fb"><span className="nm-mute">Feedback</span>
          <div className="nm-chips">
            <button type="button" className="nm-chip nm-chipbtn" data-tone={soundOn ? "mint" : "none"} aria-pressed={soundOn} onClick={onSound} aria-label={soundOn ? "Sound on" : "Sound off"}>Tone</button>
            <span className="nm-chip" data-tone={visual ? "mint" : "none"} title={visual ? "The light follows the score" : "Visual feedback is off in Session settings"}>Light</span>
            <label className="nm-chip nm-chip--vol"><span>Vol {Math.round(volume * 100)}%</span>
              <input type="range" min={0} max={100} value={Math.round(volume * 100)} disabled={!soundOn} aria-label="Volume" aria-valuetext={`${Math.round(volume * 100)}% (capped master)`} onChange={(e) => onVolume(Number(e.target.value) / 100)} />
            </label>
          </div>
        </div>
        {action}
      </div>
      {(state.delayMs != null || state.sound) && <p className="nm-hint nm-hero__delay">{[state.sound ? `${state.sound.birds} bird${state.sound.birds === 1 ? "" : "s"} so far` : null, state.delayMs != null ? `delay ${(state.delayMs / 1000).toFixed(1)} s` : null, state.auxSource ? "source: back-of-head electrode" : null].filter(Boolean).join(" · ")}</p>}
    </section>
  );
}

/** One score a second while live, the last 15 minutes. */
function useScoreHistory(value: number | null, on: boolean): number[] {
  const [list, setList] = useState<number[]>([]);
  const last = useRef(0);
  useEffect(() => {
    if (!on || value == null || !Number.isFinite(value)) return;
    const now = Date.now();
    if (now - last.current < 1000) return;
    last.current = now;
    setList((prev) => [...prev, Math.max(0, Math.min(100, value))].slice(-900));
  }, [value, on]);
  return list;
}

function SummaryStep({ training, sessions, onNote, lastStrategy }: { training: Training; sessions: RecordedSession[]; onNote: (note: string) => void; lastStrategy: string }) {
  const done = training.finished!;
  const guided = done.guided!;
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  const target = done.time_in_target_pct;
  const held = Object.values(guided.held_seconds).reduce((sum, value) => sum + value, 0);
  const worst = (Object.entries(guided.held_seconds) as Array<[keyof typeof HOLD_COPY, number]>).sort((a, b) => b[1] - a[1])[0];
  const trend = useMemo(() => [...sessions].sort((a, b) => a.start.localeCompare(b.start)).map((session) => session.summary.time_in_target_pct).filter((value): value is number => typeof value === "number").slice(-12), [sessions]);
  const ratio = guided.alpha_eyes_closed_ratio;
  return (
    <section className="nf-step" aria-label="Session summary">
      <h2 className="nf-step__title">{done.feedback?.protocol_name ?? done.protocol_name}</h2>
      <p className="nf-summary__figure">{target == null ? "—" : `${Math.round(target)}%`}<span>of clean time in your target</span></p>
      <Figures>
        <Figure label="Trained" value={seconds(guided.trained_seconds)} />
        <Figure label="Held" value={seconds(held)} />
        <Figure label="Threshold" value={`${Math.round(guided.reward_schedule.threshold_scale * 100)}%`} />
        {done.heart_rate && <Figure label="Heart rate (estimate)" value={`${done.heart_rate.bpm} bpm`} />}
        {done.feedback && <Figure label="Birds" value={String(done.feedback.birds)} />}
        {done.feedback && <Figure label="Calm time" value={seconds(done.feedback.calm_seconds)} />}
      </Figures>
      {held > 0 && worst[1] > 0 && <p className="nf-meta">Most of the held time was {worst[0] === "blink" ? "blinks" : worst[0] === "jaw" ? "jaw tension" : worst[0] === "movement" ? "movement" : worst[0] === "dropout" ? "signal dropouts" : "poor contact"}. Held time is never counted.</p>}
      {ratio !== null && <p className="nf-meta">{ratio >= 1.2 ? `Alpha rose ${ratio.toFixed(1)}× with your eyes closed, a good sign the signal was clean.` : "Alpha barely changed with your eyes closed, so the fit may have been loose."}</p>}
      {trend.length >= 2 && (
        <div className="nf-trend"><h3>Time in target, last {trend.length} sessions</h3><Sparkline values={trend} label={`Time in target, last ${trend.length} sessions`} format={(value) => `${Math.round(value)}%`} size="lg" /></div>
      )}
      <form className="nf-noteform" onSubmit={(event) => { event.preventDefault(); if (note.trim()) { onNote(note.trim()); setSaved(true); } }}>
        <TextArea id="nf-note" label="What helped?" description={`You were offered: ${lastStrategy}`} rows={2} value={note} onChange={(event) => { setNote(event.target.value); setSaved(false); }} placeholder="Where your attention went, what you tried" />
        <div className="nf-actions">
          <Button type="submit" variant="secondary" disabled={!note.trim() || saved}>{saved ? "Saved" : "Save note"}</Button>
          <Button variant="plain" onClick={training.dismissFinished}>Done</Button>
        </div>
      </form>
    </section>
  );
}

/** The session itself: goal, fit, baseline, training, summary. The lens is the feedback. */
export function NeuroFlow({ training, telemetry, sessions, running, action, savedSessionId = null, view = "classic" }: { training: Training; telemetry: MuseTelemetry; sessions: RecordedSession[]; running: boolean; action: ReactNode; /** The session just saved: the "What helped?" note is stored with its id and shown in its recording. */ savedSessionId?: string | null; /** N6: Classic (the light) or Mindscape. */ view?: FeedbackView }) {
  const aux = AUX_PROVEN ? telemetry.aux : null;
  const { state } = training;
  const { notes, add } = useNotes();
  const { init, setMode, cleanup, setMuted, playBell, applyCue } = useAudioFeedback();
  const protocol = training.protocols.find((item) => item.id === training.protocolId);
  const [soundOn, setSoundOnState] = useState(false);
  const armedRef = useRef(false);
  // N3 fixes: the master volume and on/off are kept in settings and come back next session.
  const [soundPrefs, setSoundPrefs] = useState(() => peekSoundPrefs());
  useEffect(() => { let alive = true; void loadSoundPrefs().then((p) => { if (alive) setSoundPrefs(p); }); return () => { alive = false; }; }, []);
  const setSoundOn = (on: boolean) => { setSoundOnState(on); setSoundPrefs(saveSoundPrefs({ on })); };
  // Settings that arrive after Start still win over the protocol's default.
  const savedOn = soundPrefs?.on ?? null;
  useEffect(() => { if (savedOn != null && armedRef.current) setSoundOnState(savedOn); }, [savedOn]);
  const stage = running ? state.stage : undefined;
  const prev = useRef(stage);
  const strategy = protocol ? suggestedStrategy(protocol) : "";

  // Sound can only start from his click, which is the session's Start button.
  const audioOn = useRef(false);
  useEffect(() => {
    if (!running) return;
    if (!armedRef.current) {
      armedRef.current = true;
      setSoundOnState(peekSoundPrefs()?.on ?? !!protocol?.eyesClosed);
    }
    // Recording only (and Hemi-Sync, which switches to it) makes no sound: init() starts a continuous drone and 432 Hz tone.
    // A protocol that changes to a real one mid-run starts audio then; back to "off" tears it down.
    if (protocol && !audioOn.current) {
      audioOn.current = true;
      // Decision 0059: the protocol's chosen sound (it was always the tone before).
      // N3: "Soundscape" is the Muse-style rain/wind + birds (useFeedbackSoundscape); the old engine only rings bells then.
      const chosen = training.settingsFor?.(protocol.id)?.sound ?? "soundscape";
      try { init(); setMode(chosen === "soundscape" ? "silent" : chosen); } catch { /* no audio on this machine: the light still works */ }
    } else if (!protocol && audioOn.current) {
      audioOn.current = false;
      try { cleanup(); } catch { /* nothing to close */ }
    }
  }, [running, protocol, init, setMode, cleanup, training]);
  useEffect(() => () => { if (audioOn.current) { audioOn.current = false; try { cleanup(); } catch { /* nothing to close */ } } }, [cleanup]);
  useEffect(() => {
    if (running) return;
    armedRef.current = false;
    if (audioOn.current) { audioOn.current = false; try { cleanup(); } catch { /* nothing to close */ } }
  }, [running, cleanup]);
  useEffect(() => { setMuted(!soundOn); }, [soundOn, setMuted]);

  // Amara says each calibration step (eyes open, eyes closed, done), like the Muse app's narration.
  const spoken = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (spoken.current === stage) return;
    const from = spoken.current; spoken.current = stage;
    if (stage === "baseline-open") void speakLine("calibration_open");
    else if (stage === "baseline-closed") void speakLine("calibration_closed");
    else if (stage === "training" && from === "baseline-closed") void speakLine("calibration_done");
  }, [stage]);
  // Bells carry the session when his eyes are closed.
  useEffect(() => {
    if (prev.current !== stage && (prev.current === "baseline-open" || prev.current === "baseline-closed")) {
      try { playBell(prev.current === "baseline-open" ? "countdown" : "start"); } catch { /* the words still show */ }
    }
    prev.current = stage;
  }, [stage, playBell]);
  // Decision 0059: one cue per state. Held (gated, paused) has its own quiet sound, never the reward cue.
  const cue = running && !training.paused ? cueFor({ stage, phase: state.phase, signal: state.signal }) : "off";
  const volume = soundPrefs?.volume ?? training.settingsFor?.(training.protocolId)?.volume ?? 0.7;
  const setLiveVolume = (v: number) => setSoundPrefs(saveSoundPrefs({ volume: v }));
  const scapeSound = running && stage === "training" && soundOn && !training.paused && (training.settingsFor?.(training.protocolId)?.sound ?? "soundscape") === "soundscape";
  // N6: in Mindscape the soundscape is the Mindscape pad (the same reward: a chime where a bird would sing).
  useFeedbackSoundscape(state.sound, scapeSound && view !== "mindscape", volume);
  const bands = telemetry.bandsValid !== false ? telemetry.bands : null;
  const msInput: MindscapeInput | null = scapeSound && view === "mindscape" ? {
    calm: state.metric?.score ?? (state.relaxation == null ? 0.5 : state.relaxation / 100), focus: state.focus == null ? 0.5 : state.focus / 100,
    alpha: bands ? bands.alpha / 100 : 0.25, theta: bands ? bands.theta / 100 : 0.2, beta: bands ? bands.beta / 100 : 0.2,
    breathBpm: null, hrBpm: null, artifact: { jaw: state.hold === "jaw", blink: state.hold === "blink" }, rewardEdge: !!state.sound?.bird,
  } : null;
  useMindscapeSound(scapeSound && view === "mindscape", msInput, volume);
  useEffect(() => {
    try { applyCue(cue, volume); } catch { /* the light still works */ }
  }, [cue, volume, applyCue]);

  // The planned length is a bell, never an automatic stop: the session ends when he stops it.
  const plannedMin = training.settingsFor?.(training.protocolId)?.durationMin ?? null;
  const trainingSince = useRef<number | null>(null);
  const rang = useRef(false);
  useEffect(() => {
    if (stage !== "training") { trainingSince.current = null; rang.current = false; return; }
    trainingSince.current ??= Date.now();
    if (!rang.current && plannedMin != null && Date.now() - trainingSince.current - (training.pausedMs?.(Date.now()) ?? 0) >= plannedMin * 60_000) {
      rang.current = true;
      try { playBell("end"); } catch { /* the words still show */ }
    }
  }, [stage, state, plannedMin, playBell, training]);

  if (training.finished && !running) return <SummaryStep training={training} sessions={sessions} lastStrategy={strategy} onNote={(note) => {
    add({ at: new Date().toISOString(), protocol: training.finished!.protocol_name, targetPercent: training.finished!.time_in_target_pct, strategy, note, ...(savedSessionId ? { sessionId: savedSessionId } : {}) });
    if (savedSessionId) saveKv(sessionNoteKey(savedSessionId), note).catch(() => undefined);
  }} />;
  if (!running || !state.stage) {
    if (running) return <div className="nf-actions">{action}</div>; // a plain recording: the live readings below are the screen
    return <GoalStep training={training} aux={aux} lastNote={notes[0] ?? null} action={action} />;
  }
  if (state.stage === "fit") return <FitStep fit={state.fit ?? {}} ready={!!state.fitReady} onContinue={training.advance} aux={aux} action={action} />;
  if (state.stage !== "training") return <BaselineStep closed={state.stage === "baseline-closed"} percent={state.calibrationPercent} hold={state.hold ? HOLD_COPY[state.hold] : null} action={action} />;
  return <TrainingStep training={training} soundOn={soundOn} onSound={() => setSoundOn(!soundOn)} action={action} volume={volume} onVolume={setLiveVolume} view={view} bands={bands} />;
}

