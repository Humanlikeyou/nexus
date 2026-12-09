import { CalibrationView } from "../neuro/CalibrationView";
import { BrainCircuit, Bluetooth, Play, RefreshCw, SlidersHorizontal, Square, Unplug } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { INITIAL_SNAPSHOT, invokeBound } from "../bridge";
import { dateTime } from "../lib/format";
import { parseBodyContext } from "../lib/noop";
import { MIN_SAMPLES, createBandHistory } from "../neuro/bandHistory";
import { useMuseTelemetry } from "../neuro/useMuseTelemetry";
import type { useTraining } from "../neuro/useTraining";
import { useNow } from "../shell/useNow";
import { Badge, Button, Card, InsetGroup, ListRow, Meter, Ring, Select, Sheet, StatTile, type Tone } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import { recoveryBand } from "./HealthScreen";
import { NeuroFlow } from "./NeuroFlow";
import { type MuseScreenProps, museSignalState } from "./muse";
import { LiveSignal } from "../neuro/LiveSignal";
import { useRecordingsAdapter } from "../neuro/useRecordingsAdapter";
import { HemisyncSection } from "./HemisyncSection";
import { NeuroTrends } from "./NeuroTrends";
import { BandPowersCard, BrainRingsCard, NxSection, SessionSteps, StartCard, trainedBands } from "./NeuroCards";
import { biofeedback, type RrStatus } from "../neuro/biofeedback";
import { BaselineCard, useBaseline } from "../neuro/CalibrationView";
import { BiofeedbackCard, BodyNowCard, ProtocolSettingsCard, TrainingRecordsCard } from "../neuro/TrainingView";
import { TrendsCard } from "../neuro/TrendsCard";
import { headMoved } from "../neuro/headMotion";
import { SessionsField } from "./SessionsScreen";
import { goalOf } from "../neuro/goals";
import "./NeuroScreen.css";
import { useSessionBands } from "../neuro/useSessionBands";
import { bioStore, useBio } from "../neuro/bio/bioStore";
import type { BioConfig } from "../neuro/bio/engine";
import { BioHowCard, BioLiveCard, BioStartCard, BioSummaryCard, KindPicker, ResonanceCard, ResonanceMissCard, restingFrom, useResonance, type SessionKind } from "./BioCards";

/** Decision 0082: the Start card's kind (Neurofeedback | Biofeedback) survives leaving the page. */
let kindMemo: SessionKind = "neuro";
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
};

export function NeuroField(props: NeuroFieldProps) {
  // Neuro redesign N1: one page. Calibration and the after-session rest are steps shown in place (they were
  // their own views, "neuro/calibration" and "neuro/calibration-after"; those ids now redirect here).
  // Decision 0081 (mock-up 18): "Calibrate, then start" calibrates first; when it is done (or skipped there) the session starts.
  const [startAfter, setStartAfter] = useState(false);
  const [panel, setPanel] = useState<"calibrate" | "after" | null>(null);
  // Mock-up 16: the step bar says whether this session was calibrated first or the calibration was skipped.
  const [calibration, setCalibration] = useState<"done" | "skipped">("skipped");
  const calibrationDone = (calibrated?: boolean) => { setPanel(null); if (startAfter) { setStartAfter(false); setCalibration(calibrated ? "done" : "skipped"); props.onStart(); } };
  const panelView = panel === "calibrate"
    ? <CalibrationView onDone={calibrationDone} />
    : panel === "after" ? <CalibrationView after onDone={() => setPanel(null)} /> : null;
  return (
    <NeuroMain {...props} panelView={panelView} onOpenCalibration={() => setPanel("calibrate")} onOpenAfterRest={() => setPanel("after")}
      onCalibrateThenStart={() => { setStartAfter(true); setPanel("calibrate"); }} onStart={() => { setCalibration("skipped"); props.onStart(); }} calibration={calibration} />
  );
}

function NeuroMain({ onCalibrateThenStart, calibration = "skipped", panelView = null, view, onCloseRecording, data, devices, operation, error, sessionId = null, sessionStartedAt, sessionEndedAt, onScan, onConnect, onDisconnect, onStart, onStop, training, onRetry, loading, scanEmpty = false, lastSavedId = null, onDismissSaved, onOpenRecording, focusPrimary = 0, onOpenCalibration, onOpenAfterRest }: NeuroFieldProps & { onCalibrateThenStart?: () => void; calibration?: "done" | "skipped"; panelView?: ReactNode; onOpenCalibration?: () => void; onOpenAfterRest?: () => void }) {
  const telemetry = useMuseTelemetry(); // only this screen subscribes to live readings
  const history = useBandHistory();
  const now = useNow(); // 1 s tick scoped to this screen
  const recordings = useRecordingsAdapter(data.sessions);
  const withBands = useSessionBands(data.sessions); // band series for the newest few sessions (the brain rings)
  // Session settings (was Neuro › Training): a sheet over the page.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // "neuro/sessions/<id>" (and the old "neuro-history/<id>"): open that recording under Sessions and scroll there.
  const openSessionId = view?.startsWith("neuro/sessions/") ? view.slice("neuro/sessions/".length) || null : null;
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
  const [kind, setKindState] = useState<SessionKind>(kindMemo);
  const setKind = (k: SessionKind) => { kindMemo = k; setKindState(k); };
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
  const elapsedSeconds = running ? ((sessionEndedAt ?? now.getTime()) - sessionStartedAt) / 1000 : 0;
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
  const headActions = <div className="neuro__actions"><Button variant="secondary" icon={SlidersHorizontal} onClick={() => setSettingsOpen(true)}>Session settings</Button>{secondary}</div>;
  const header = (
    <>
      {/* Mock-up 14: eyebrow, 40 px headline, headset status and recovery now on one line. */}
      <header className="r3-hero">
        <div className="r3-hero__text">
          <span className="r3-hero__eyebrow">Mind–Body · Neuro</span>
          <h1 className="r3-hero__title">Neuro</h1>
          <p className="r3-hero__line nx-hero__line">
            <span className="nx-st" data-tone={failed ? "bad" : !connected ? "none" : deviceBadge.tone === "danger" ? "bad" : "good"}><i aria-hidden="true" />{failed ? "Out of reach" : deviceBadge.text}</span>
            {failed ? <span>Unavailable</span> : <span>{(kind === "bio" ? [band ? `Recovery now ${Math.round(recovery as number)}%` : null, restingHr != null ? `resting heart rate ${Math.round(restingHr)} bpm` : null] : [band ? `Recovery now ${Math.round(recovery as number)}%` : null, monthCount ? `${monthCount} session${monthCount === 1 ? "" : "s"} this month` : null, newest ? `last one ${dateTime(newest.start)}` : null]).filter(Boolean).join(" · ")}</span>}
          </p>
        </div>
        {!inSession && <div className="nx-hero__actions">{headActions}</div>}
      </header>
    </>
  );

  if (failed) {
    return (
      <div className="neuro page-inset" data-state="error">
        {header}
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
  const startLabel = idleGoal && plannedMin ? `${plannedMin}-minute ${idleGoal.title}` : "recording";
  const startAction = connected
    ? <Button variant="primary" className="nx-go__btn" onClick={onCalibrateThenStart ?? onStart} loading={operation === "starting"} disabled={busy}>{operation === "starting" ? BUSY_LABEL.starting : onCalibrateThenStart ? `Calibrate, then start ${startLabel}` : `Start ${startLabel}`}</Button>
    : <Button variant="primary" className="nx-go__btn" icon={Bluetooth} onClick={onScan} loading={operation === "scanning" || operation === "connecting"} disabled={busy || failed}>{operation === "scanning" || operation === "connecting" ? BUSY_LABEL[operation] : "Find Muse"}</Button>;
  const startSkip = connected && onCalibrateThenStart ? <button type="button" className="nx-link nx-link--inline" onClick={onStart} disabled={busy}>Skip calibration</button> : null;
  const startHint = !connected
    ? (operation === "scanning" ? "Searching for Muse…" : "No Muse connected. Turn it on, then Find Muse.")
    : `${onCalibrateThenStart ? "Eyes open, eyes closed, then train. " : ""}${idleProtocol ? `${idleProtocol.eyesClosed ? "Eyes closed; soft sound guides you." : "Watch the light, or close your eyes."}${plannedMin ? ` A bell rings at ${plannedMin} minutes.` : ""}` : "Records your session with no feedback."}`;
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
  const dismissDone = () => { onDismissSaved?.(); if (training.finished) training.dismissFinished(); if (bioDone) bioStore.dismiss(); };
  const ringsCard = <BrainRingsCard session={lastSession} sessions={sessions.length ? sessions : withBands} liveBands={liveBands} onOpen={onOpenRecording} />;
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
    <div className="neuro page-inset" data-modern={idle ? "" : undefined} data-phase={phase} data-state={!connected ? "empty" : streaming ? "streaming" : "ready"}>
      {header}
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
          {lastSavedId && <p className="neuro__footnote">Amara&apos;s Neuro take is updating with this session. It appears below the headline when it is ready.</p>}
          <div className="neuro__actions">
            {lastSavedId && onOpenRecording && <Button variant="plain" size="small" onClick={() => onOpenRecording(lastSavedId)}>Open recording ›</Button>}
            <Button variant="secondary" size="small" onClick={onOpenAfterRest} disabled={busy || !connected}>Record a 2-minute rest</Button>
            <Button variant="primary" size="small" onClick={dismissDone}>Done</Button>
          </div>
        </Card>
      )}
      {((running && !bio.run && !pendingBio) || (isDone && training.finished)) && !panelView && training.protocolId !== "off" && <SessionSteps stage={training.finished && !running ? "after" : state.stage} calibration={calibration} elapsed={elapsed} />}
      {isDone && bioDone && (
        <div className="bio-row">
          {bio.ended && <BioSummaryCard key={bio.ended.id} record={bio.ended} onOpenRecording={onOpenRecording} onDone={dismissDone} />}
          {bio.endedTest && !bio.endedTest.result && <ResonanceMissCard />}
        </div>
      )}
      {isDone && !bioDone && training.finished && (
        <div className="mb-section nx-card nx-flow nx-flow--done">
          <NeuroFlow training={training} telemetry={telemetry} sessions={data.sessions} running={false} action={primary} savedSessionId={lastSavedId} />
        </div>
      )}

      {/* Live (mock-up 03): calibration and the after-session rest are steps of the session, in place. */}
      {inSession && panelView && <div className="nx-card nx-panel">{panelView}</div>}
      {inSession && !panelView && bio.run && (
        <div className="bio-row">
          <BioLiveCard run={bio.run} />
          {bio.run.config.mode === "heart" || bio.run.config.mode === "body"
            ? <BioHowCard run={bio.run} restingHr={restingHr} />
            : <ResonanceCard result={resonance} connected={connected} busy running onRun={() => undefined} />}
        </div>
      )}
      {inSession && !panelView && !bio.run && pendingBio && (
        <div className="mb-grid nx-grid">
          <BioStartCard deviceName={deviceName} connected={connected} busy restingHr={restingHr} resonance={resonance} onStart={() => undefined} connectAction={null}
            kindPicker={<KindPicker kind="bio" onKind={() => undefined} disabled />} />
        </div>
      )}
      {inSession && !panelView && !bio.run && !pendingBio && (
        <>
          {/* Mock-up 16: the step and the light centre stage; right now, the live bands and the body beside it. */}
          <div className="mb-grid nx-grid nx-session">
            <div className="mb-section nx-card nx-flow" data-area="flow">
              <NeuroFlow training={training} telemetry={telemetry} sessions={data.sessions} running={running} action={primary} savedSessionId={lastSavedId} />
            </div>
            <div className="nx-side" data-area="side">
              <section className="mb-section nx-card" aria-labelledby="nx-now">
                <div className="mb-section__head"><h2 id="nx-now" className="mb-section__title">Right now</h2><Badge tone={statusBadge.tone}>{statusBadge.text}</Badge></div>
                {streaming && signal.tone === "danger" && <Badge tone="danger">Signal interrupted</Badge>}
                <div className="neuro__hero nx-now">
                  <StatTile className="neuro__session-time" label="Session" value={heroIdle ? "Ready" : elapsed} />
                  <StatTile label="In target so far" value={state.targetPercent == null ? DASH : `${Math.round(state.targetPercent)}%`} />
                  {showCalm && (
                    <Card className="neuro__calm" title={<>Calm <Badge tone="neutral">Beta</Badge></>} headingLevel={3} elevation={0}>
                      <Ring value={whole(state.calmPercent)} label="Calm" size="sm" color="var(--accent)" valueText={whole(state.calmPercent) == null ? undefined : `${whole(state.calmPercent)}% calm`}>
                        <span className="neuro__ring-value">{whole(state.calmPercent) == null ? DASH : `${whole(state.calmPercent)}%`}</span>
                      </Ring>
                    </Card>
                  )}
                  <StatTile label="Focus" value={heroIdle ? "Ready" : whole(state.focus)} />
                  <StatTile label="Calm" value={heroIdle ? "Ready" : whole(state.relaxation)} />
                </div>
                {running && state.phase === "calibrating" && <Meter className="neuro__calibration" label="Calibration" value={state.calibrationPercent} valueText={`${Math.round(state.calibrationPercent)}% calibrated`} />}
                <Select className="neuro__protocol" label="Protocol" value={training.protocolId} options={protocolOptions}
                  onChange={(e) => training.setProtocolId(e.target.value)} disabled={running || busy} />
              </section>
              <BandPowersCard bands={liveBands} live={live} acquiring={acquiring} sincePacket={sinceLastPacket} trained={trainedBands(training)} goalTitle={idleGoal?.title ?? null} history={history} />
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

      {/* Idle (mock-up 01): one start card beside the brainwave rings. */}
      {idle && kind === "bio" && (
        <>
          <div className="mb-grid nx-grid nx-start-row">
            <BioStartCard deviceName={deviceName} connected={connected} busy={busy} restingHr={restingHr} resonance={resonance} onStart={startBio}
              connectAction={startAction} kindPicker={<KindPicker kind={kind} onKind={setKind} disabled={busy} />}>
              {!connected && devicesNode}
            </BioStartCard>
          </div>
          <div className="bio-row">
            <ResonanceCard result={resonance} connected={connected} busy={busy} onRun={() => startBio({ mode: "resonance", scape: "quiet", minutes: 12, restingHr, rate: 6, swingGoal: 6 })} />
          </div>
          <div className="mb-grid nx-grid">{ringsCard}</div>
        </>
      )}
      {idle && kind !== "bio" && (
        <div className="mb-grid nx-grid nx-start-row">
          <StartCard training={training} deviceName={deviceName} connected={connected} last={lastSession} busy={busy}
            action={startAction} hint={startHint} skip={startSkip} kindPicker={<KindPicker kind={kind} onKind={setKind} disabled={busy} />}>
            {!connected && devicesNode}
          </StartCard>
          {ringsCard}
        </div>
      )}

      {/* Sessions (was the Neuro history tab): every recording, the open one beside the rail. */}
      {!inSession && (
        <SessionsField data={data} onRetry={onRetry} adapter={recordings} initialOpenId={openSessionId ?? (isDone ? lastSavedId : null)} onClose={onCloseRecording} />
      )}

      <section className="nx-group" aria-labelledby="nx-sec-hemi">
        <NxSection id="nx-sec-hemi" plain title="Hemi-Sync" line="Your track library, wave by wave, with what the Muse found while you listened." />
        <div className="nx-hemi">
          <HemisyncSection connected={connected} recording={running && !pendingSave} sessionId={sessionId} operation={operation} protocolId={training.protocolId} setProtocolId={training.setProtocolId} onStartMuse={onStart} onStopMuse={onStop} onFindMuse={onScan} onOpenRecording={onOpenRecording} />
        </div>
      </section>

      {/* Progress: one place for change over time, the resting baseline and the records. */}
      {!inSession && (
        <section className="nx-group" aria-labelledby="nx-sec-progress">
          <NxSection id="nx-sec-progress" title="Progress" line="Each point is one session's average, against your resting baseline. Not a medical measurement." />
          <div className="nx-time"><NeuroTrends recordings={recordings} /></div>
          <div className="mb-grid nx-grid nx-train">
            <div data-area="baseline" className="nx-baseline">
              {baseline ? <BaselineCard base={baseline} /> : <Card title="Your resting baseline"><p className="pk-note">No baseline yet. Calibrate before a session and it builds over time.</p></Card>}
              <div className="pk-actions"><Button size="small" variant="secondary" onClick={onOpenCalibration} disabled={busy || !connected}>{baseline ? "Recalibrate" : "Calibrate now"}</Button></div>
            </div>
            <div data-area="records"><TrainingRecordsCard protocols={training.protocols} /></div>
            <div data-area="trends"><TrendsCard protocols={training.protocols} /></div>
          </div>
        </section>
      )}

      <Sheet open={settingsOpen} title="Session settings" onClose={() => setSettingsOpen(false)}>
        <ProtocolSettingsCard training={training} disabled={running} />
      </Sheet>
    </div>
  );
}


/** Focuses the page's one primary action (Find Muse / Start session) when `signal` is raised; waits for the page to render. */
function useFocusPrimary(signal: number) {
  useEffect(() => {
    if (!signal) return;
    let frame = 0, tries = 0;
    const go = () => {
      const target = [...document.querySelectorAll<HTMLButtonElement>(".neuro button")].find((b) => /^(Find Muse|Start session|Start \d+-minute .+|Start recording)$/.test(b.textContent?.trim() ?? "") && !b.disabled);
      if (target) target.focus();
      else if (tries++ < 90) frame = requestAnimationFrame(go);
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
  }, [signal]);
}

/** 60 s band history (Decision 7); one buffer per mounted Neuro screen. */
function useBandHistory() {
  const store = useMemo(() => createBandHistory(), []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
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
