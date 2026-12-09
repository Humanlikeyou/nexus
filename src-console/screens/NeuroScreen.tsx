import { CalibrationView } from "../neuro/CalibrationView";
import { BrainCircuit, Bluetooth, Pause, Play, RefreshCw, Square, Unplug } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { INITIAL_SNAPSHOT, invokeBound, saveKv } from "../bridge";
import { dateTime } from "../lib/format";
import { parseBodyContext } from "../lib/noop";
import { MIN_SAMPLES } from "../neuro/bandHistory";
import { useMuseTelemetry } from "../neuro/useMuseTelemetry";
import type { useTraining } from "../neuro/useTraining";
import { useNow } from "../shell/useNow";
import { Badge, Button, Card, InsetGroup, ListRow, Meter, Select, Sheet, StatTile, type Tone } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import { recoveryBand } from "./HealthScreen";
import { NeuroFlow } from "./NeuroFlow";
import { type MuseScreenProps, museSignalState } from "./muse";
import { LiveSignal } from "../neuro/LiveSignal";
import { useRecordingsAdapter } from "../neuro/useRecordingsAdapter";
import { HemisyncSection } from "./HemisyncSection";
import { SessionFlow, liveSteps, type FlowStep } from "./NeuroCards";
import { LiveFlowBar, MotionGateSetting, SensorStrip, ViewSeg } from "./FeedbackCards";
import { MindscapeStage } from "./MindscapeStage";
import { loadView, peekView, resetView, saveView, type FeedbackView } from "../neuro/mindscape/viewPref";
import { DoubleBlink } from "../neuro/mindscape/scene";
import { postcards, useShownPostcard } from "../neuro/mindscape/postcards";
import { rateAt } from "../neuro/bio/engine";
import { DEFAULT_FEEDBACK_PREFS, brainMetricFor, feedbackProtocol, loadFeedbackPrefs, peekFeedbackPrefs, resetFeedbackPrefs, saveFeedbackPrefs, setMuseStreamAux, type FeedbackPrefs, type Follow } from "../neuro/feedbackProtocols";
import { AUX_PROVEN, channelFitNow, type ChannelFit } from "../neuro/training";
import { cleanNn, ppgIbis, rmssdEstimate } from "../neuro/bio/biosense";
import { PPG_HZ } from "../neuro/bio/beats";
import { useAuxFallback, useMuseBattery } from "../neuro/useMuseBattery";
import { biofeedback, type RrStatus } from "../neuro/biofeedback";
import { useBaseline } from "../neuro/CalibrationView";
import { BiofeedbackCard, BodyNowCard, ProtocolSettingsCard } from "../neuro/TrainingView";
import { headMoved } from "../neuro/headMotion";
import { GOALS, goalOf, sessionNoteKey, suggestedStrategy } from "../neuro/goals";
import "./NeuroScreen.css";
import { useSessionBands } from "../neuro/useSessionBands";
import { bioStore, useBio } from "../neuro/bio/bioStore";
import type { BioConfig } from "../neuro/bio/engine";
import { BioHowCard, BioLiveCard, BioSummaryCard, clock, migrateKind, restingFrom, useResonance, type SessionKind } from "./BioCards";
import { useResonancePace } from "../fitness/PaceTest";
import { useLiveHeartRate } from "../hooks/useLiveHeartRate";
import { useLastNote } from "./NeuroCards";
import { RetentionCard } from "./RecordingsPanels";
import { NmHeader, IdleStrip, NmStartCard, NmRingsCard, type TileMode, type DotTone } from "./nm/NmHome";
import { NmSessions, useSessionsModel } from "./nm/NmSessions";
import { NmBioSetup, NmRawSetup, resetBioDraft, type BioFollow } from "./nm/NmModes";
import { NmProgress } from "./nm/NmProgress";
import { NfSetup as NmNfSetup, NmPicker, nmPlanSteps } from "./nm/NmSetup";
import { RecordingDetail } from "./RecordingsPanels";

/** Decision 0082 / N2 / N3: the Start card's mode (one of three tiles) survives leaving the page. N2's "neuro" and "bio" read as Feedback. */
let kindMemo: SessionKind | null = null;
/** The neurofeedback protocol to put back when the Feedback tile is picked again after Just record. */
let nfProtocolMemo: string | null = null;
/** N2: the 3-step plan's optional steps (Calibrate first, Rest & compare after) survive leaving the page. */
let planMemo = { calibrate: true, rest: false };
/** N2: Just record's length (0 = open-ended) and label. */
let rawMemo = { minutes: 0, label: "" };
/** Tests only: forget the Start card choices kept for this app run. */
export function resetStartMemos() { bioFollowMemo = null; resetBioDraft(); kindMemo = null; nfProtocolMemo = null; planMemo = { calibrate: true, rest: false }; rawMemo = { minutes: 0, label: "" }; resetFeedbackPrefs(); resetView(); }
/** Prompt 33: Biofeedback's Follow (Heart, Breath or Body) for this app run. */
let bioFollowMemo: BioFollow | null = null;
/** The protocol to put back when a biofeedback session (recorded as "Recording only") ends. */
let protocolBeforeBio: string | null = null;

const MUSE_COMMAND = "get_muse_state";
const DASH = "—";

const BUSY_LABEL = { scanning: "Searching…", connecting: "Connecting…", starting: "Starting…", stopping: "Stopping…", disconnecting: "Disconnecting…" } as const;

export function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
export function rssiText(rssi: number | null | undefined) {
  if (rssi == null) return "Signal strength unavailable";
  return rssi > -65 ? "Strong signal" : rssi > -80 ? "Fair signal" : "Weak signal";
}
const whole = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);

export type NeuroFieldProps = MuseScreenProps & {
  /** The route's view: "neuro", or "neuro/sessions[/<id>]" to open Sessions (and one recording) on the page.
   *  Neuro redesign N1: Calibration, Training, the after-session rest and Neuro history are part of this page now. */
  view?: string;
  /** Clears the opened recording from the route (App's navigate back to "neuro"). */
  onCloseRecording?: () => void;
  training: ReturnType<typeof useTraining>;
  /** Re-runs the snapshot load. Retry is hidden without it. */
  onRetry?: () => void;
  /** Muse session id of the running recording (Hemi-Sync links its track to it). */
  sessionId?: string | null;
  /** The last search found no headset: the note and "Search again" stay until one is found. */
  scanEmpty?: boolean;
  /** The session Stop just saved: a "Session saved" card shows until Done. */
  lastSavedId?: string | null;
  onDismissSaved?: () => void;
  /** Opens one saved session's recording under Sessions on this page (App's navigate to "neuro/sessions/<id>"). */
  onOpenRecording?: (sessionId: string) => void;
  /** Bumped to focus Find Muse or Start session once the page is up. */
  focusPrimary?: number;
  /** Overrides the first-load detection (refreshedAt still equals INITIAL_SNAPSHOT's). */
  loading?: boolean;
  /** N2: Biofeedback's resonance pace is found once, by Breathe › Resonance › Find my pace; this opens it. */
  onOpenResonancePace?: () => void;
};

export function NeuroField(props: NeuroFieldProps) {
  // Neuro redesign N1: one page. Calibration and the after-session rest are steps shown in place (they were
  // their own views, "neuro/calibration" and "neuro/calibration-after"; those ids now redirect here).
  // N2: one 3-step flow, Calibrate · Train · Rest & compare. Calibrate and Rest & compare are switches on the
  // Start card; with Calibrate on, Start calibrates first, then the session starts when it is done (or skipped there).
  const [startAfter, setStartAfter] = useState(false);
  const [panel, setPanel] = useState<"calibrate" | "after" | null>(null);
  // Mock-up 16: the step line says whether this session was calibrated first or the calibration was skipped.
  const [calibration, setCalibration] = useState<"done" | "skipped">("skipped");
  const [plan, setPlanState] = useState(planMemo);
  const setPlan = (p: Partial<typeof planMemo>) => setPlanState((prev) => (planMemo = { ...prev, ...p }));
  const [rest, setRest] = useState<"off" | "next" | "now" | "done">("off");
  // Rest & compare on: once the neurofeedback session is saved, the 2-minute rest opens in place.
  const restPending = useRef(false);
  const { lastSavedId } = props;
  useEffect(() => { if (lastSavedId && restPending.current) { restPending.current = false; setPanel("after"); setRest("now"); } }, [lastSavedId]);
  const calibrationDone = (calibrated?: boolean) => { setPanel(null); if (startAfter) { setStartAfter(false); setCalibration(calibrated ? "done" : "skipped"); props.onStart(); } };
  const panelView = panel === "calibrate"
    ? <CalibrationView onDone={calibrationDone} />
    : panel === "after" ? <CalibrationView after onDone={(recorded) => { setPanel(null); setRest(recorded ? "done" : "off"); }} /> : null;
  const startNf = () => {
    restPending.current = plan.rest;
    setRest(plan.rest ? "next" : "off");
    if (plan.calibrate) { setStartAfter(true); setPanel("calibrate"); } else { setCalibration("skipped"); props.onStart(); }
  };
  return (
    <NeuroMain {...props} panelView={panelView} onOpenCalibration={() => setPanel("calibrate")} onOpenAfterRest={() => { setRest("now"); setPanel("after"); }}
      onStartNf={startNf} plan={plan} setPlan={setPlan} restStep={rest} onResetFlow={() => setRest("off")}
      onStart={() => { restPending.current = false; setRest("off"); setCalibration("skipped"); props.onStart(); }} calibration={panel === "calibrate" ? "now" : calibration} />
  );
}

function NeuroMain({ onStartNf, plan = planMemo, setPlan, restStep = "off", onResetFlow, onOpenResonancePace, calibration = "skipped", panelView = null, view, onCloseRecording, data, devices, operation, error, sessionId = null, sessionStartedAt, sessionEndedAt, onScan, onConnect, onDisconnect, onStart, onStop, training, onRetry, loading, scanEmpty = false, lastSavedId = null, onDismissSaved, onOpenRecording, focusPrimary = 0, onOpenCalibration, onOpenAfterRest }: NeuroFieldProps & {
  onStartNf?: () => void; plan?: typeof planMemo; setPlan?: (p: Partial<typeof planMemo>) => void; restStep?: "off" | "next" | "now" | "done"; onResetFlow?: () => void;
  calibration?: "done" | "skipped" | "now"; panelView?: ReactNode; onOpenCalibration?: () => void; onOpenAfterRest?: () => void;
}) {
  const telemetry = useMuseTelemetry(); // only this screen subscribes to live readings
  const now = useNow(); // 1 s tick scoped to this screen
  const recordings = useRecordingsAdapter(data.sessions);
  const withBands = useSessionBands(data.sessions); // band series for the newest few sessions (the brain rings)
  // Session settings (was Neuro › Training): a sheet over the page.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // "neuro/sessions/<id>" (and the old "neuro-history/<id>"): open that recording under Sessions and scroll there.
  const openSessionId = view?.startsWith("neuro/sessions/") ? view.slice("neuro/sessions/".length) || null : null;
  // Prompt 33: the session picked on the rail; a new route id (Open recording, a link) wins again.
  const [railPick, setRailPick] = useState<string | null>(null);
  const [routeSeen, setRouteSeen] = useState(openSessionId);
  if (routeSeen !== openSessionId) { setRouteSeen(openSessionId); setRailPick(null); }
  useEffect(() => {
    if (!view?.startsWith("neuro/sessions")) return;
    let frame = 0, tries = 0;
    const go = () => {
      const el = document.getElementById("nx-sec-sessions");
      if (el) el.scrollIntoView?.({ block: "start" });
      else if (tries++ < 60) frame = requestAnimationFrame(go);
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
  }, [view]);
  useFocusPrimary(focusPrimary);
  const baseline = useBaseline();
  // Decision 0061: the strap's beat-to-beat status (read once; it changes only when the strap syncs).
  const [rr, setRr] = useState<RrStatus | null>(null);
  useEffect(() => { let alive = true; invokeBound<RrStatus>("noop_rr_status").then((r) => { if (alive) setRr(r); }, () => undefined); return () => { alive = false; }; }, []);
  // Decision 0082: biofeedback sessions (Heart, Breath, Body) and the resonance test.
  const bio = useBio();
  const resonance = useResonance();
  const [kind, setKindState] = useState<SessionKind>(() => migrateKind(kindMemo) ?? (training.protocolId === "off" ? "raw" : "feedback"));
  // N3: Feedback's Follow (Brain / Heart / Breath) and the protocol picked for each, saved (migrated from N2's modes).
  const [prefs, setPrefsState] = useState<FeedbackPrefs>(() => peekFeedbackPrefs() ?? DEFAULT_FEEDBACK_PREFS);
  useEffect(() => { let alive = true; void loadFeedbackPrefs().then((p) => { if (alive) setPrefsState(p); }); return () => { alive = false; }; }, []);
  const setPrefs = (p: Partial<FeedbackPrefs>) => setPrefsState((prev) => { const next = { ...prev, ...p }; saveFeedbackPrefs(next); return next; });
  const follow: Follow = prefs.follow;
  const goalId = training.protocolId !== "off" ? goalOf(training.protocolId).id : GOALS[0].id;
  const brainMetric = brainMetricFor(prefs, goalId);
  const setMetricId = training.setMetricId;
  // The brain protocol rides into the next session; Heart / Breath sessions don't use it.
  useEffect(() => { setMetricId?.(kind === "feedback" && follow === "brain" ? brainMetric : null); }, [kind, follow, brainMetric, setMetricId]);
  // F1: AUX streams only while following Brain (the AUX preset); PPG wins everywhere else. Read by muse.rs at stream start.
  // Taisun 2026-12-09 (prompt 31): his headset's 5th electrode streams under both presets but carries no usable
  // signal yet (railing, ~900 uV steps), so Brain keeps the heart sensor (p50) until AUX_PROVEN is set.
  const auxWanted = AUX_PROVEN && kind === "feedback" && follow === "brain";
  useEffect(() => { if (sessionStartedAt === null) setMuseStreamAux(auxWanted); }, [auxWanted, sessionStartedAt]);
  const battery = useMuseBattery();
  const auxFellBack = useAuxFallback(sessionStartedAt);
  const pace = useResonancePace();
  // Prompt 33 (mock-up 01): the idle strip's pulse comes from the strap when the Muse isn't streaming.
  const strapHeart = useLiveHeartRate();
  const lastNote = useLastNote();
  const model = useSessionsModel(data, recordings);
  // Prompt 33 (mock-up 02): Biofeedback follows Heart, Breath or Body (Body is the engine's stillness mode, back as in the mock-up).
  const [bioFollow, setBioFollowState] = useState<BioFollow>(() => bioFollowMemo ?? (prefs.follow === "breath" ? "breath" : "heart"));
  const setBioFollow = (f: BioFollow) => { bioFollowMemo = f; setBioFollowState(f); if (f !== "body") setPrefs({ follow: f }); };
  // N6: the live screen's view (Classic or Mindscape), kept in settings.
  const [liveView, setViewState] = useState<FeedbackView>(() => peekView() ?? "classic");
  useEffect(() => { let alive = true; void loadView().then((v) => { if (alive) setViewState(v); }); return () => { alive = false; }; }, []);
  const setView = (v: FeedbackView) => { saveView(v); setViewState(v); };
  // N6: two quick blinks pause a session shown as Mindscape (Resume is on the live bar).
  const blinkCount = telemetry.quality?.blinks ?? 0;
  const lastBlinks = useRef(blinkCount);
  const doubleBlink = useRef(new DoubleBlink());
  const brainLive = sessionStartedAt !== null && !bio.run && training.state.stage === "training" && !training.paused;
  const bioLive = !!bio.run && !bio.run.paused;
  useEffect(() => {
    const prev = lastBlinks.current; lastBlinks.current = blinkCount;
    if (liveView !== "mindscape" || blinkCount <= prev || !(brainLive || bioLive)) return;
    let fire = false;
    for (let i = prev; i < blinkCount; i++) fire = doubleBlink.current.blink(Date.now()) || fire;
    if (fire) { if (bioLive) bioStore.pause(); else training.pause?.(); }
  }, [blinkCount, liveView, brainLive, bioLive, training]);
  // N6: the Mindscape postcard is stored with the session once it is saved.
  useEffect(() => { if (lastSavedId && postcards.hasPending()) void postcards.saveFor(lastSavedId); }, [lastSavedId]);
  const postcard = useShownPostcard();
  const [hemiPlaying, setHemiPlaying] = useState(false);
  const [hemiEl, setHemiEl] = useState<HTMLDivElement | null>(null);
  const foundEl: HTMLDivElement | null = null;
  // N2: Just record is protocol "off"; Neurofeedback puts the goal's protocol back.
  const setKind = (k: SessionKind) => {
    kindMemo = k; setKindState(k);
    if (k === "raw" && training.protocolId !== "off") { nfProtocolMemo = training.protocolId; training.setProtocolId("off"); }
    if (k === "feedback" && training.protocolId === "off") training.setProtocolId(nfProtocolMemo ?? GOALS[0].protocolIds[0]);
  };
  const [raw, setRawState] = useState(rawMemo);
  const setRaw = (p: Partial<typeof rawMemo>) => setRawState((prev) => (rawMemo = { ...prev, ...p }));
  // A Just record session: its label becomes the session's note once saved; a set length stops it on time.
  const rawRun = useRef<{ label: string; minutes: number } | null>(null);
  useEffect(() => {
    const r = rawRun.current;
    if (!r || !lastSavedId) return;
    rawRun.current = null;
    if (r.label.trim()) saveKv(sessionNoteKey(lastSavedId), r.label.trim()).catch(() => undefined);
  }, [lastSavedId]);
  const nowMs = now.getTime();
  useEffect(() => {
    const r = rawRun.current;
    if (r && r.minutes > 0 && sessionStartedAt != null && sessionEndedAt == null && operation === null && nowMs - sessionStartedAt >= r.minutes * 60_000) onStop();
  }, [nowMs, sessionStartedAt, sessionEndedAt, operation, onStop]);
  const pendingBio = bio.pending;
  const bioRunning = sessionStartedAt !== null;
  const setProtocolId = training.setProtocolId;
  // 1. Recording only, 2. start the Muse recording once the protocol is set, 3. start the sound once it records.
  useEffect(() => {
    if (!pendingBio) return;
    if (error) { bioStore.cancel(); return; }
    if (training.protocolId !== "off") return;
    if (!bioRunning && operation === null) { onStart(); return; }
    if (bioRunning && !bio.run) bioStore.start(pendingBio, { sessionId, finished: onStop });
  }, [pendingBio, training.protocolId, bioRunning, operation, error, bio.run, sessionId, onStart, onStop, setProtocolId]);
  useEffect(() => { if (bio.run) bioStore.setSessionId(sessionId); }, [bio.run, sessionId]);
  // The recording was stopped some other way (Stop, disconnect): end the sound and the counting too.
  useEffect(() => { if (bio.run && !bioRunning && !pendingBio) bioStore.end(); }, [bio.run, bioRunning, pendingBio]);
  // Put the neurofeedback protocol back once the biofeedback recording has stopped.
  useEffect(() => { if (!bio.run && !pendingBio && !bioRunning && protocolBeforeBio) { setProtocolId(protocolBeforeBio); protocolBeforeBio = null; } }, [bio.run, pendingBio, bioRunning, setProtocolId]);
  const startBio = (config: BioConfig) => {
    if (protocolBeforeBio == null && training.protocolId !== "off") protocolBeforeBio = training.protocolId;
    setProtocolId("off");
    bioStore.request(config);
  };

  if (loading ?? data.refreshedAt === INITIAL_SNAPSHOT.refreshedAt) return <NeuroSkeleton />;


  const failed = data.unavailableSources.some((s) => s.command === MUSE_COMMAND);
  const { connected, streaming } = data.muse;
  const busy = operation !== null;
  const running = sessionStartedAt !== null;
  const pendingSave = sessionEndedAt !== null;
  // N3 fixes: a paused session's clock stands still (Pause on the live bar).
  const elapsedSeconds = running ? Math.max(0, ((sessionEndedAt ?? now.getTime()) - sessionStartedAt - (training.pausedMs?.(sessionEndedAt ?? now.getTime()) ?? 0)) / 1000) : 0;
  const elapsed = mmss(elapsedSeconds);
  const signal = museSignalState(data, telemetry);
  const acquiring = streaming && telemetry.sampleCount < MIN_SAMPLES;
  const live = streaming && !acquiring;
  const sessions = withBands.filter((s) => s.device_type === "muse");
  const state = training.state;
  const showCalm = running && training.protocolId !== "off";

  const deviceName = data.muse.device_name || "Muse";
  const deviceBadge: { tone: Tone; text: string } = !connected
    ? { tone: "neutral", text: `${deviceName} · Disconnected` }
    : streaming
      ? { tone: signal.tone === "danger" ? "danger" : "success", text: `${deviceName} · ${signal.tone === "danger" ? "Signal interrupted" : "Streaming"}` }
      : { tone: "info", text: `${deviceName} · Connected` };
  const recovery = data.noop.today?.recovery ?? null;
  const band = recoveryBand(recovery);
  const restingHr = restingFrom(data.noop.recentDays);
  const museSessions = data.sessions.filter((s) => s.device_type === "muse");
  const monthKey = new Date(now).toISOString().slice(0, 7);
  const monthCount = museSessions.filter((s) => s.start.slice(0, 7) === monthKey).length;
  const newest = museSessions[0] ?? null;
  // Neuro redesign N1 (mock-ups 01, 03, 05): one page in three states. Live while a session (or its calibration
  // or after-session rest) runs; Done once it is saved, until Done; Idle otherwise.
  const inSession = running || streaming || pendingSave || !!bio.run || !!pendingBio || panelView != null;
  const isDone = !inSession && (lastSavedId != null || training.finished != null || bio.ended != null || bio.endedTest != null);
  const idle = !inSession && !isDone;

  // One prominent primary action; Disconnect only when connected and idle.
  const primary = pendingSave
    ? <Button variant="primary" icon={RefreshCw} onClick={onStop} loading={operation === "stopping"} disabled={busy}>{operation === "stopping" ? BUSY_LABEL.stopping : "Retry Save"}</Button>
    : running || streaming
      ? <Button variant="destructive" icon={Square} onClick={onStop} loading={operation === "stopping"} disabled={busy}>{operation === "stopping" ? BUSY_LABEL.stopping : "Stop session"}</Button>
      : connected
        ? <Button variant="primary" icon={Play} onClick={onStart} loading={operation === "starting"} disabled={busy}>{operation === "starting" ? BUSY_LABEL.starting : "Start session"}</Button>
        : <Button variant="primary" icon={Bluetooth} onClick={onScan} loading={operation === "scanning" || operation === "connecting"} disabled={busy || failed}>{operation === "scanning" || operation === "connecting" ? BUSY_LABEL[operation] : "Find Muse"}</Button>;
  const secondary = connected && !running && !streaming
    ? <Button variant="secondary" icon={Unplug} onClick={onDisconnect} loading={operation === "disconnecting"} disabled={busy}>{operation === "disconnecting" ? BUSY_LABEL.disconnecting : "Disconnect"}</Button>
    : null;

  // Session settings and Disconnect under the headline; calibration is a step of the session (Start card) or Recalibrate (Progress).
  const headActions = secondary ? <div className="neuro__actions">{secondary}</div> : null;
  // N3 (mock-picker 03): the live header's sensor strip: contacts, AUX, Muse PPG heart and HRV estimate, motion, signal chip.
  const nowMs2 = now.getTime();
  const stripFit: Partial<Record<string, ChannelFit>> = training.state.fit && Object.keys(training.state.fit).length
    ? training.state.fit : Object.fromEntries(["TP9", "AF7", "AF8", "TP10"].map((c) => [c, channelFitNow(telemetry, c, nowMs2)]));
  const stripFollow: Follow | null = kind === "feedback" ? (bio.run ? (bio.run.config.mode === "heart" ? "heart" : "breath") : follow) : null;
  const sensorStrip = inSession && data.muse.streaming ? (
    <SensorStrip fit={stripFit} quality={telemetry.quality ?? null} follow={stripFollow} auxOn={auxWanted && stripFollow === "brain" && !auxFellBack} auxUnproven={!AUX_PROVEN && stripFollow === "brain"} auxFellBack={auxFellBack}
      heartBpm={biofeedback(telemetry, nowMs2, rr).heartRate?.bpm ?? null} hrvMs={ppgHrv(telemetry, nowMs2)}
      moving={telemetry.gyro && nowMs2 - telemetry.gyro.lastPacketAt < 1500 ? headMoved(telemetry.gyro.samples) : null}
      device={data.muse.device_name || "Muse"} battery={battery} />
  ) : null;
  // Mock-picker 03: in a session the line under the headline says what runs and where it is.
  const sessionLine = !inSession ? null : bio.run
    ? `${feedbackProtocol(bio.run.config.protocol)?.name ?? (bio.run.config.mode === "heart" ? "Heart" : "Breath")} · ${clock(bio.run.elapsed)} / ${bio.run.config.minutes}:00`
    : kind === "feedback" && training.protocolId !== "off"
      ? `${goalOf(training.protocolId).title} · ${training.paused ? "Paused" : state.stage === "training" ? "Train" : state.label || "Live"} ${elapsed}`
      : `Recording ${elapsed}`;
  const header = (
    <>
      {/* Mock-up 14: eyebrow, 40 px headline, headset status and recovery now on one line. */}
      <header className="r3-hero">
        <div className="r3-hero__text">
          <span className="r3-hero__eyebrow">Mind–Body · Neuro</span>
          <h1 className="r3-hero__title">Neuro</h1>
          <p className="r3-hero__line nx-hero__line">
            <span className="nx-st" data-tone={failed ? "bad" : !connected ? "none" : deviceBadge.tone === "danger" ? "bad" : "good"}><i aria-hidden="true" />{failed ? "Out of reach" : deviceBadge.text}</span>
            {failed ? <span>Unavailable</span> : sessionLine ? <span>{sessionLine}</span> : <span>{(kind === "feedback" && follow !== "brain" ? [band ? `Recovery now ${Math.round(recovery as number)}%` : null, restingHr != null ? `resting heart rate ${Math.round(restingHr)} bpm` : null] : [band ? `Recovery now ${Math.round(recovery as number)}%` : null, monthCount ? `${monthCount} session${monthCount === 1 ? "" : "s"} this month` : null, newest ? `last one ${dateTime(newest.start)}` : null]).filter(Boolean).join(" · ")}</span>}
          </p>
        </div>
        {!inSession && headActions && <div className="nx-hero__actions">{headActions}</div>}
        {sensorStrip && <div className="nx-hero__actions fb-hero-strip">{sensorStrip}</div>}
      </header>
    </>
  );

  // Prompt 33 (mock-up 01): the idle header. Sensor dots from the live fit while streaming; pulse from the Muse
  // forehead sensor while streaming, else the strap's live heart rate; motion; the headset and its battery.
  const streamingNow = data.muse.streaming && telemetry.source === "live";
  const dotTone = (f: ChannelFit | undefined): DotTone => (!streamingNow || !f || f === "none" ? "off" : f === "good" ? "good" : "mid");
  const auxLive = recordings.liveAux();
  const auxOnNow = streamingNow && AUX_PROVEN && auxLive.state !== "unwired" && auxLive.value.detected;
  const museHeart = streamingNow ? biofeedback(telemetry, nowMs2, rr).heartRate?.bpm ?? null : null;
  const idleDots = [
    ...(["TP9", "AF7", "AF8", "TP10"] as const).map((c) => ({ name: c, tone: dotTone(stripFit[c]), title: streamingNow ? `${c}: ${stripFit[c] ?? "no signal"}` : `${c}: read while the Muse streams` })),
    { name: "Back", tone: (auxOnNow ? "good" : "off") as DotTone, title: AUX_PROVEN ? "Back of head (AUX)" : "Back of head (AUX): off until the 5th electrode is proven" },
  ];
  const nmLine = failed ? "Muse out of reach · try again in a moment"
    : [band ? `Recovery ${Math.round(recovery as number)}% today` : null, `${monthCount} session${monthCount === 1 ? "" : "s"} this month`].filter(Boolean).join(" · ");
  const headMenu = failed ? null : connected
    ? (!running && !streaming ? <button type="button" className="nm-btn" data-size="s" onClick={onDisconnect} disabled={busy}>{operation === "disconnecting" ? BUSY_LABEL.disconnecting : "Disconnect"}</button> : null)
    : <button type="button" className="nm-btn" data-size="s" onClick={onScan} disabled={busy}>{operation === "scanning" || operation === "connecting" ? BUSY_LABEL[operation] : "Find Muse"}</button>;
  const nmHead = (
    <NmHeader line={nmLine} right={
      <IdleStrip dots={idleDots} heart={museHeart ?? strapHeart?.bpm ?? null} heartSource={museHeart != null ? "Muse PPG · forehead" : strapHeart ? "Strap · live" : "No pulse reading"}
        moving={streamingNow && telemetry.gyro && nowMs2 - telemetry.gyro.lastPacketAt < 1500 ? headMoved(telemetry.gyro.samples) : null}
        device={deviceName.replace(/^Muse.*$/, "Muse")} status={failed ? "Out of reach" : !connected ? "Not connected" : `${streaming ? "Streaming" : "Connected"}${battery != null ? ` · ${Math.round(battery)}%` : ""}`}
        statusTone={connected && !failed ? "mint" : "none"} menu={headMenu} />} />
  );

  if (failed) {
    return (
      <div className="neuro page-inset nm" data-state="error">
        {nmHead}
        <Card className="neuro__alert" data-tone="danger" role="alert" title="Muse status couldn't be read" headingLevel={2}>
          <p className="neuro__callout">Amara OS couldn't reach the Muse bridge. Try again in a moment.</p>
          {onRetry && <Button variant="secondary" size="small" icon={RefreshCw} onClick={onRetry}>Try Again</Button>}
        </Card>
      </div>
    );
  }

  const protocolOptions = [{ value: "off", label: "Recording only" }, ...training.protocols.map((p) => ({ value: p.id, label: p.name }))];
  const statusBadge: { tone: Tone; text: string } = !running
    ? { tone: "neutral", text: training.protocolId === "off" ? "Recording only" : "Ready to calibrate" }
    : state.phase === "held"
      ? { tone: "warning", text: state.label }
      : { tone: state.signal?.action === "reward" ? "success" : "neutral", text: state.label };

  const liveAux = recordings.liveAux();
  const sinceLastPacket = telemetry.lastPacketAt ? Math.max(0, Math.round((now.getTime() - telemetry.lastPacketAt) / 1000)) : null;
  const heroIdle = connected && !streaming && !running;
  const saved = lastSavedId && !running ? data.sessions.find((s) => s.id === lastSavedId) ?? null : null;
  const savedBody = saved ? parseBodyContext(saved.body_context) : null;
  const lastSession = sessions[0] ?? withBands[0] ?? null;
  // Live band power for the "Now" ring: only while Muse is really streaming (no second BLE connection; same telemetry as the readings below).
  // Decision 0057: bands are a reading only when all four channels have a second of samples; otherwise a dash, never 0 %.
  const bandsLive = live && telemetry.bandsValid !== false;
  const liveBands = bandsLive ? telemetry.bands : null;
  const bioReading = biofeedback(telemetry, now.getTime(), rr);
  const moving = telemetry.gyro && now.getTime() - telemetry.gyro.lastPacketAt < 1500 ? headMoved(telemetry.gyro.samples) : null;

  // Mock-up 14 is the idle page; a running, saving or just-finished session keeps the guided flow.
  const idleProtocol = training.protocols.find((p) => p.id === training.protocolId) ?? null;
  const idleGoal = idleProtocol ? goalOf(idleProtocol.id) : null;
  const plannedMin = idleProtocol ? training.settingsFor?.(idleProtocol.id)?.durationMin ?? idleProtocol.defaultDurationMin : null;
  // N2 (mock-ups 01, 02): each mode's own Start. Neurofeedback's shows the whole plan's length.
  const totalMin = plannedMin != null ? plannedMin + (plan.calibrate ? 2 : 0) + (plan.rest ? 2 : 0) : null;
  // Prompt 33: the mock-up's big mint Start (Find Muse while no headset is connected).
  const findMuseBig = <button type="button" className="nm-btn nm-btn--go" data-size="l" onClick={onScan} disabled={busy || failed}>{operation === "scanning" || operation === "connecting" ? BUSY_LABEL[operation] : "Find Muse"}</button>;
  const startAction = connected
    ? <button type="button" className="nm-btn nm-btn--go" data-size="l" onClick={onStartNf ?? onStart} disabled={busy || !idleProtocol}>{operation === "starting" ? BUSY_LABEL.starting : totalMin != null ? `Start · ${totalMin} min` : "Start"}</button>
    : findMuseBig;
  const findMuseWide = <button type="button" className="nm-btn nm-btn--go nm-btn--wide" data-size="l" onClick={onScan} disabled={busy || failed}>{operation === "scanning" || operation === "connecting" ? BUSY_LABEL[operation] : "Find Muse"}</button>;
  const rawAction = connected
    ? <button type="button" className="nm-btn nm-btn--go nm-btn--wide" data-size="l" data-tone="quiet" onClick={() => { rawRun.current = { label: raw.label, minutes: raw.minutes }; onStart(); }} disabled={busy}>{operation === "starting" ? BUSY_LABEL.starting : raw.minutes ? `Record · ${raw.minutes} min` : "Record"}</button>
    : findMuseWide;
  const startHint = !connected
    ? (operation === "scanning" ? "Searching for Muse…" : "No Muse connected. Turn it on, then Find Muse.")
    : idleProtocol ? `${idleProtocol.eyesClosed ? "Eyes closed; soft sound guides you." : "Watch the light, or close your eyes."}${plannedMin ? ` A bell rings at ${plannedMin} minutes.` : ""}` : "Pick a goal to train.";
  const devicesNode = (devices.length > 0 || operation === "scanning") ? (
    <InsetGroup title="Nearby headsets" className="neuro__group" aria-live="polite" footer={devices.length ? undefined : "Looking for headsets… Scanning takes about five seconds."}>
      {devices.map((device) => (
        <ListRow key={device.address} icon={BrainCircuit} title={device.name} subtitle={rssiText(device.rssi)}
          accessory={<Button size="small" onClick={() => onConnect(device)} disabled={busy} loading={operation === "connecting"}>{operation === "connecting" ? BUSY_LABEL.connecting : "Connect"}</Button>} />
      ))}
    </InsetGroup>
  ) : scanEmpty ? (
    <div className="d18-note" role="status" aria-live="polite">
      <p>No Muse found. Put it in pairing mode (hold the power button until the light pulses), then search again.</p>
      <Button size="small" variant="secondary" icon={Bluetooth} onClick={onScan} disabled={busy || failed}>Search again</Button>
    </div>
  ) : null;
  const phase = inSession ? "live" : isDone ? "done" : "idle";
  const bioDone = bio.ended != null || bio.endedTest != null;
  const dismissDone = () => { onDismissSaved?.(); onResetFlow?.(); postcards.dismiss(); if (training.finished) training.dismissFinished(); if (bioDone) bioStore.dismiss(); };
  const viewSeg = <ViewSeg value={liveView} onChange={setView} />;
  // N2: the Start card is the idle page's lead; it stays up as the setup while biofeedback starts, and as the
  // Hemi-Sync player while a track plays.
  const showStart = idle || (kind === "feedback" && !!pendingBio && !bio.run) || (kind === "hemi" && hemiPlaying);
  const startBusy = busy || !idle;
  const nfTrainMin = plannedMin;
  // N3: one picker per Follow. Brain remembers a protocol per goal; Heart and Breath one each.
  const pickedId = follow === "brain" ? brainMetric : follow === "heart" ? prefs.heart : prefs.breath;
  const nmPicker = <NmPicker follow={follow} value={pickedId} disabled={startBusy}
    onChange={(id) => setPrefs(follow === "brain" ? { brain: { ...prefs.brain, [goalId]: id } } : follow === "heart" ? { heart: id } : { breath: id })} />;
  // Prompt 33: four tiles. Neurofeedback is Feedback following Brain; Biofeedback follows Heart, Breath or Body.
  const tile: TileMode = kind === "feedback" ? (follow === "brain" ? "nf" : "bio") : kind;
  const setTile = (t: TileMode) => {
    if (t === "nf") { setKind("feedback"); setPrefs({ follow: "brain" }); }
    else if (t === "bio") { setKind("feedback"); if (follow === "brain") setPrefs({ follow: bioFollow === "breath" ? "breath" : "heart" }); }
    else setKind(t);
  };
  const startSetup = kind === "feedback"
    ? <>
        {follow === "brain"
          ? <NmNfSetup training={training} busy={startBusy} action={startAction} hint={connected ? null : startHint} picker={nmPicker}
              tryText={lastNote?.note ?? (idleProtocol ? suggestedStrategy(idleProtocol) : null)} tryFrom={!!lastNote}
              steps={nmPlanSteps({ calibrate: plan.calibrate, rest: plan.rest, trainMin: nfTrainMin, trainLine: feedbackProtocol(brainMetric)?.name ?? idleProtocol?.name ?? "Pick a goal", busy: startBusy,
                onCalibrate: () => setPlan?.({ calibrate: !plan.calibrate }), onRest: () => setPlan?.({ rest: !plan.rest }) })} />
          : <NmBioSetup follow={bioFollow} onFollow={setBioFollow} protocolId={pickedId} picker={<NmPicker follow={follow} value={pickedId} disabled={startBusy} label="Meter" heartAndBreath
              onChange={(id) => { const f = feedbackProtocol(id)?.follow === "breath" ? "breath" : "heart"; bioFollowMemo = f; setBioFollowState(f); setPrefs(f === "heart" ? { follow: f, heart: id } : { follow: f, breath: id }); }} />}
              connected={connected} busy={startBusy} restingHr={restingHr} resonance={resonance} pace={pace} onRetestPace={onOpenResonancePace} onStart={startBio} connectAction={findMuseWide} />}
      </>
    : kind === "hemi"
        ? <div className="nx-setup nx-setup--hemi" ref={setHemiEl} />
        : <NmRawSetup minutes={raw.minutes} onMinutes={(m) => setRaw({ minutes: m })} label={raw.label} onLabel={(v) => setRaw({ label: v })} busy={startBusy} action={rawAction} hint={!connected ? startHint : null} />;
  const ringsCard = <NmRingsCard session={lastSession} sessions={sessions.length ? sessions : withBands} liveBands={liveBands} now={nowMs} />;
  const diagnostics = (
    <details className="neuro__disclosure">
      <summary>Signal diagnostics</summary>
      <InsetGroup className="neuro__group">
        <ListRow title="Last packet" value={<span className="neuro__num">{sinceLastPacket == null ? "None" : `${sinceLastPacket}s ago`}</span>} />
        {Object.entries(telemetry.channels).map(([channel, values]) => (
          <ListRow key={channel} title={channel} value={<span className="neuro__num">{values.length.toLocaleString()} buffered</span>} />
        ))}
      </InsetGroup>
    </details>
  );

  return (
    <div className="neuro page-inset nm" data-modern={idle ? "" : undefined} data-phase={phase} data-state={!connected ? "empty" : streaming ? "streaming" : "ready"}>
      {inSession ? header : nmHead}
      {!inSession && <AmaraTake page="neuro" className="neuro__take" />}

      {error && (
        <Card className="neuro__alert" data-tone="danger" role="alert">
          <p className="neuro__callout">{error}</p>
          <Button variant="secondary" size="small" onClick={running ? onStop : onScan} disabled={busy}>{running ? "Retry Stop and Save" : "Try Again"}</Button>
        </Card>
      )}
      {pendingSave && (
        <Card className="neuro__alert" data-tone="warning" role="status">
          <p className="neuro__callout">Recording stopped at <span className="neuro__num">{elapsed}</span>. Saving is pending; keep Amara OS open.</p>
        </Card>
      )}

      {/* Done (mock-up 05): the saved bar, then the session itself under Sessions below. */}
      {isDone && !bioDone && (
        <Card className="neuro__alert nx-done" role="status" title="Session saved" headingLevel={2}>
          <p className="neuro__callout">
            {saved ? <>{Math.max(1, Math.round(saved.duration_secs / 60))} min · focus {whole(saved.summary.avg_focus) ?? DASH} · calm {whole(saved.summary.avg_relaxation) ?? DASH}</> : lastSavedId ? "Saved on this Mac. Reading it back…" : "Your session has ended."}
            {savedBody ? <> · recovery that day {savedBody.recovery != null ? `${Math.round(savedBody.recovery)}%` : DASH}{savedBody.hrv_ms != null ? ` · HRV ${Math.round(savedBody.hrv_ms)} ms` : ""}</> : null}
          </p>
          {training.finished?.feedback && (
            <p className="neuro__callout fb-done-counts" data-testid="done-sound">
              <span>{training.finished.feedback.birds} bird{training.finished.feedback.birds === 1 ? "" : "s"}</span>
              <span>calm {clock(training.finished.feedback.calm_seconds)}</span>
              {training.finished.feedback.protocol_name && <span>{training.finished.feedback.protocol_name}</span>}
            </p>
          )}
          {lastSavedId && <p className="neuro__footnote">Amara&apos;s Neuro take is updating with this session. It appears below the headline when it is ready.</p>}
          <div className="neuro__actions">
            {lastSavedId && onOpenRecording && <Button variant="plain" size="small" onClick={() => onOpenRecording(lastSavedId)}>Open recording ›</Button>}
            {restStep !== "done" && <Button variant="secondary" size="small" onClick={onOpenAfterRest} disabled={busy || !connected}>Record a 2-minute rest</Button>}
            <Button variant="primary" size="small" onClick={dismissDone}>Done</Button>
          </div>
        </Card>
      )}
      {/* N2: one 3-step line, Calibrate · Train · Rest & compare (mock-ups 03, 05). */}
      {kind === "feedback" && !bio.run && !pendingBio && (running || panelView != null) && training.protocolId !== "off" && (
        <LiveFlowBar title={`${idleGoal?.title ?? "Feedback"} · ${feedbackProtocol(brainMetric)?.name ?? idleProtocol?.name ?? ""}`}
          sub={`Feedback · Brain${calibration === "done" ? " · calibrated first" : calibration === "now" ? " · calibrating" : ""}`}
          steps={liveSteps({ stage: state.stage, calibration, elapsed, trainMin: plannedMin, rest: restStep })}
          elapsed={elapsed} total={plannedMin ? `${plannedMin}:00` : null} view={running && panelView == null ? viewSeg : undefined}
          action={<>{running && panelView == null && !pendingSave && training.pause && <Button variant="secondary" icon={training.paused ? Play : Pause} onClick={() => (training.paused ? training.resume() : training.pause())} disabled={busy}>{training.paused ? "Resume" : "Pause"}</Button>}{primary}</>} />
      )}
      {kind === "feedback" && !bio.run && !pendingBio && !running && panelView == null && isDone && training.finished && training.protocolId !== "off" && (
        <SessionFlow label="Session steps" steps={liveSteps({ stage: "after", calibration, elapsed, trainMin: plannedMin, rest: restStep })} />
      )}
      {inSession && !panelView && bio.run && (
        <LiveFlowBar title={`${feedbackProtocol(bio.run.config.protocol)?.name ?? (bio.run.config.mode === "heart" ? "Heart" : "Breath")} · ${bio.run.config.scape[0].toUpperCase()}${bio.run.config.scape.slice(1)}`}
          sub={`Feedback · ${bio.run.config.mode === "heart" ? "Heart" : "Breath"} · no calibration needed`} steps={bioSteps(bio.run.config.minutes, bio.run.config.mode === "heart" ? "Follow" : "Breathe")}
          elapsed={clock(bio.run.elapsed)} total={`${bio.run.config.minutes}:00`} view={viewSeg}
          action={<Button variant="secondary" icon={bio.run.paused ? Play : Pause} onClick={() => (bio.run?.paused ? bioStore.resume() : bioStore.pause())}>{bio.run.paused ? "Resume" : "Pause"}</Button>} />
      )}
      {/* N6: the postcard of the world this session grew (Mindscape), saved with it. */}
      {isDone && postcard && postcard.sessionId === lastSavedId && (
        <figure className="mb-section nx-card ms-postcard" aria-label="Mindscape postcard">
          <img src={postcard.url} alt="Mindscape postcard: the last scene of this session" />
          <figcaption className="mb-face__note">Your Mindscape postcard, saved with this session. It is also in the session&apos;s detail under Sessions.</figcaption>
        </figure>
      )}
      {isDone && bioDone && (
        <div className="bio-row">
          {bio.ended && <BioSummaryCard key={bio.ended.id} record={bio.ended} onOpenRecording={onOpenRecording} onDone={dismissDone} />}
        </div>
      )}
      {isDone && !bioDone && training.finished && (
        <div className="mb-section nx-card nx-flow nx-flow--done">
          <NeuroFlow training={training} telemetry={telemetry} sessions={data.sessions} running={false} action={primary} savedSessionId={lastSavedId} />
        </div>
      )}

      {/* Live (mock-up 03): calibration and the after-session rest are steps of the session, in place. */}
      {inSession && panelView && <div className="nx-card nx-panel">{panelView}</div>}
      {inSession && !panelView && bio.run && liveView === "mindscape" && (
        <MindscapeStage hud={`${bio.run.config.mode === "heart" ? "Heart" : "Breath"} · ${bio.run.metric == null ? "warming up" : `${Math.round(bio.run.metric * 100)}%`}`}
          input={{ score: bio.run.metric ?? null, inTarget: bio.run.status === "calm" || bio.run.status === "in rhythm", held: bio.run.status === "held", jaw: !!telemetry.quality?.jaw,
            follow: bio.run.config.mode === "heart" ? "heart" : "breath", breathBpm: bio.run.config.mode === "breath" ? rateAt(bio.run.config, bio.run.elapsed) : null,
            heartBpm: bio.run.hr, coherence: bio.run.config.metric === "hrv_coherence" ? bio.run.metric ?? null : null, paused: bio.run.paused, reducedMotion: false }} />
      )}
      {inSession && !panelView && bio.run && (
        <div className="bio-row">
          <BioLiveCard run={bio.run} />
          <BioHowCard run={bio.run} restingHr={restingHr} />
        </div>
      )}
      {/* Idle (mock-up 01): the Start card beside the brainwave rings. Mock-up 02: each mode's own setup. */}
      {showStart && (
        <div className="nm-row nm-row--start">
          <NmStartCard mode={tile} onMode={setTile} disabled={busy || !idle}
            onSettings={tile === "nf" ? () => setSettingsOpen(true) : undefined} deviceLine={connected ? `${deviceName}${strapHeart ? " · strap connected" : ""}` : "No headset connected"} devices={!connected ? devicesNode : null}>
            {startSetup}
          </NmStartCard>
          {idle && ringsCard}
        </div>
      )}
      {inSession && !panelView && !bio.run && !pendingBio && (
        <>
          {/* Mock-up 16: the step and the light centre stage; right now, the live bands and the body beside it. */}
          <div className="mb-grid nx-grid nx-session">
            <div className="mb-section nx-card nx-flow" data-area="flow">
              <NeuroFlow training={training} telemetry={telemetry} sessions={data.sessions} running={running} action={kind === "feedback" && training.protocolId !== "off" ? null : primary} savedSessionId={lastSavedId} view={liveView} />
            </div>
            <div className="nx-side" data-area="side">
              <section className="mb-section nx-card" aria-labelledby="nx-now">
                <div className="mb-section__head"><h2 id="nx-now" className="mb-section__title">Right now</h2><Badge tone={statusBadge.tone}>{statusBadge.text}</Badge></div>
                {streaming && signal.tone === "danger" && <Badge tone="danger">Signal interrupted</Badge>}
                <div className="neuro__hero nx-now">
                  <StatTile className="neuro__session-time" label="Session" value={heroIdle ? "Ready" : elapsed} />
                  <StatTile label="In target so far" value={state.targetPercent == null ? DASH : `${Math.round(state.targetPercent)}%`} />
                  {showCalm && state.metric && <StatTile label={state.metric.name} value={state.metric.score == null ? DASH : `${Math.round(state.metric.score * 100)}%`} />}
                  <StatTile label="Focus" value={heroIdle ? "Ready" : whole(state.focus)} />
                  <StatTile label="Calm" value={heroIdle ? "Ready" : whole(state.relaxation)} />
                </div>
                {running && state.phase === "calibrating" && <Meter className="neuro__calibration" label="Calibration" value={state.calibrationPercent} valueText={`${Math.round(state.calibrationPercent)}% calibrated`} />}
                <Select className="neuro__protocol" label="Protocol" value={training.protocolId} options={protocolOptions}
                  onChange={(e) => training.setProtocolId(e.target.value)} disabled={running || busy} />
              </section>
            </div>
          </div>
          <div className="mb-grid nx-grid nx-session-body">
            <div data-area="body"><BodyNowCard read={bioReading} moving={moving} /></div>
            <div data-area="sensors"><BiofeedbackCard read={bioReading} /></div>
          </div>
          <div className="nx-card nx-signal nx-signal--live">
            <LiveSignal trace={telemetry.trace ?? telemetry.channels} aux={liveAux} streaming={streaming}>{diagnostics}</LiveSignal>
          </div>
        </>
      )}

      {/* Sessions (was the Neuro history tab): every recording, the open one beside the rail. */}
      {!inSession && (
        <NmSessions data={data} model={model} openId={railPick ?? openSessionId ?? (isDone ? lastSavedId : null)} onOpen={(id) => { setRailPick(id); if (!id) onCloseRecording?.(); }} now={nowMs} onManage={() => setSettingsOpen(true)} expiring={(() => { const r = recordings.retention(); return r.state === "unwired" ? 0 : r.value.expiring.length; })()}
          full={(item, _card, ctx, owner, close) => <RecordingDetail key={item.id} embedded item={item} adapter={recordings} context={ctx} onBack={() => { close(); onCloseRecording?.(); }} card={_card} noteId={owner?.id ?? item.id} />} />
      )}


      {!inSession && <NmProgress sessions={museSessions} cards={[...model.cards.values()]} baseline={baseline} now={nowMs} />}

      {/* Hemi-Sync stays mounted here so a playing track survives page states; it draws its setup into the
          Start card's Hemi-Sync tile and What the Muse found into Progress. */}
      <HemisyncSection connected={connected} recording={running && !pendingSave} sessionId={sessionId} operation={operation} protocolId={training.protocolId} setProtocolId={training.setProtocolId}
        onStartMuse={onStart} onStopMuse={onStop} onFindMuse={onScan} onOpenRecording={onOpenRecording} slots={{ setup: hemiEl, found: foundEl }} onPlayingChange={setHemiPlaying} />

      <Sheet open={settingsOpen} title="Session settings" onClose={() => setSettingsOpen(false)}>
        <MotionGateSetting />
        <ProtocolSettingsCard training={training} disabled={running} />
        <div className="nm-go" style={{ justifyContent: "flex-start" }}><Button size="small" variant="secondary" onClick={() => { setSettingsOpen(false); onOpenCalibration?.(); }} disabled={busy || !connected}>{baseline ? "Recalibrate now" : "Calibrate now"}</Button><span className="nm-hint">Records your resting baseline (2 min, eyes open then closed).</span></div>
        <RetentionCard adapter={recordings} />
      </Sheet>
    </div>
  );
}


/** N3: a Heart / Breath session's steps on the live flow bar: Check · Follow (or Breathe) · Done. */
function bioSteps(minutes: number, title: string): FlowStep[] {
  return [
    { title: "Check", sub: "heart + motion", state: "done" },
    { title, sub: `${minutes}:00`, state: "now" },
    { title: "Done", sub: "summary", state: "next" },
  ];
}

/** N3: Muse PPG HRV (RMSSD of clean beats in the last 30 s). From the forehead it is an estimate. */
function ppgHrv(t: { ppg?: { samples: number[]; lastPacketAt: number } | null; source?: string | null }, now: number): number | null {
  if (!t.ppg || t.source !== "live" || now - t.ppg.lastPacketAt > 3000) return null;
  return rmssdEstimate(cleanNn(ppgIbis(t.ppg.samples, PPG_HZ).map(([, ibi]) => ibi)));
}

/** Focuses the page's one primary action (Find Muse / Start session) when `signal` is raised; waits for the page to render. */
function useFocusPrimary(signal: number) {
  useEffect(() => {
    if (!signal) return;
    let frame = 0, tries = 0;
    const go = () => {
      const target = [...document.querySelectorAll<HTMLButtonElement>(".neuro button")].find((b) => /^(Find Muse|Start session|Start · \d+ min|Start|Record( · \d+ min)?|Start biofeedback · \d+ min)$/.test(b.textContent?.trim() ?? "") && !b.disabled);
      if (target) target.focus();
      else if (tries++ < 90) frame = requestAnimationFrame(go);
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
  }, [signal]);
}


function NeuroSkeleton() {
  return (
    <div className="neuro page-inset" data-state="loading" aria-busy="true" aria-label="Loading Neuro">
      <header className="neuro__header"><div className="neuro__title-row"><h1>Neuro</h1><span className="neuro__skel neuro__skel--badge" /></div></header>
      <span className="neuro__skel neuro__skel--strip" />
      <div className="neuro__hero">{[0, 1, 2].map((i) => <span key={i} className="neuro__skel neuro__skel--tile" />)}</div>
      <div className="neuro__row">
        <Card title="Band powers"><span className="neuro__skel neuro__skel--block" /></Card>
        <Card title="Signal"><span className="neuro__skel neuro__skel--block" /></Card>
      </div>
    </div>
  );
}
