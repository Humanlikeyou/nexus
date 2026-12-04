import { CalibrationView } from "../neuro/CalibrationView";
import { TrainingView } from "../neuro/TrainingView";
import { BrainCircuit, Bluetooth, Inbox, Play, RefreshCw, Square, Unplug, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { INITIAL_SNAPSHOT, invokeBound } from "../bridge";
import { dateTime } from "../lib/format";
import { parseBodyContext } from "../lib/noop";
import { MIN_SAMPLES, createBandHistory } from "../neuro/bandHistory";
import { useMuseTelemetry } from "../neuro/useMuseTelemetry";
import type { useTraining } from "../neuro/useTraining";
import { useNow } from "../shell/useNow";
import type { RecordedSession } from "../types";
import { Badge, Button, Card, InsetGroup, ListRow, Meter, More, Ring, Select, StatTile, type Tone } from "../ui";
import { AmaraTake } from "../amaraTake/AmaraTakeCard";
import { recoveryBand } from "./HealthScreen";
import { NeuroFlow } from "./NeuroFlow";
import { type MuseScreenProps, museSignalState } from "./muse";
import { LiveSignal } from "../neuro/LiveSignal";
import { useRecordingsAdapter } from "../neuro/useRecordingsAdapter";
import { HemisyncSection } from "./HemisyncSection";
import { NeuroTrends } from "./NeuroTrends";
import { BandPowersCard, BrainRingsCard, LastSessionCard, NxSection, RecentSessionsCard, SessionSteps, SessionSummaryCard, StartCard, trainedBands } from "./NeuroCards";
import { biofeedback, type RrStatus } from "../neuro/biofeedback";
import { BaselineCard, useBaseline } from "../neuro/CalibrationView";
import { LiveBiofeedback, ProtocolSettingsCard, TrainingRecordsCard } from "../neuro/TrainingView";
import { goalOf } from "../neuro/goals";
import type { StepId } from "../neuro/NeuroSteps";
import "./NeuroScreen.css";
import { MuseJourney } from "../design1118/MuseJourney";
import { useSessionBands } from "../neuro/useSessionBands";
import { bioStore, useBio } from "../neuro/bio/bioStore";
import type { BioConfig } from "../neuro/bio/engine";
import { BioHowCard, BioLiveCard, BioRecentCard, BioStartCard, BioSummaryCard, KindPicker, ResonanceCard, ResonanceMissCard, restingFrom, useResonance, type SessionKind } from "./BioCards";

/** Decision 0082: the Start card's kind (Neurofeedback | Biofeedback) survives leaving the page. */
let kindMemo: SessionKind = "neuro";
/** The protocol to put back when a biofeedback session (recorded as "Recording only") ends. */
let protocolBeforeBio: string | null = null;

const MUSE_COMMAND = "get_muse_state";
const SESSIONS_COMMAND = "list_sessions";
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
  /** The route's view: "neuro/calibration" opens the optional pre-meditation calibration (decision 0058). */
  view?: string;
  onOpenCalibration?: () => void;
  onCloseCalibration?: () => void;
  /** Decision 0059: "neuro/training" opens protocol settings and session records. */
  onOpenTraining?: () => void;
  /** Decision 0059: "neuro/calibration-after" is the optional rest recording after a session. */
  onOpenAfterRest?: () => void;
  training: ReturnType<typeof useTraining>;
  /** Re-runs the snapshot load. Retry is hidden without it. */
  onRetry?: () => void;
  /** design-1110c C12: "Session history ›" on the Last session card. */
  onOpenHistory?: () => void;
  /** Muse session id of the running recording (Hemi-Sync links its track to it). */
  sessionId?: string | null;
  /** The last search found no headset: the note and "Search again" stay until one is found. */
  scanEmpty?: boolean;
  /** The session Stop just saved: a "Session saved" card shows until Done. */
  lastSavedId?: string | null;
  onDismissSaved?: () => void;
  /** Opens one saved session's recording in Neuro history (App's navigate). */
  onOpenRecording?: (sessionId: string) => void;
  /** Bumped by Neuro history's "Start session": focuses Find Muse or Start session once the page is up. */
  focusPrimary?: number;
  /** Overrides the first-load detection (refreshedAt still equals INITIAL_SNAPSHOT's). */
  loading?: boolean;
};

export function NeuroField(props: NeuroFieldProps) {
  // Decision 0081 (mock-up 18): "Calibrate, then start" opens Calibration; when it is done (or skipped there) the session starts.
  const [startAfter, setStartAfter] = useState(false);
  // Mock-up 16: the step bar says whether this session was calibrated first or the calibration was skipped.
  const [calibration, setCalibration] = useState<"done" | "skipped">("skipped");
  const calibrationDone = (calibrated?: boolean) => { props.onCloseCalibration?.(); if (startAfter) { setStartAfter(false); setCalibration(calibrated ? "done" : "skipped"); props.onStart(); } };
  const calibrateThenStart = props.onOpenCalibration ? () => { setStartAfter(true); props.onOpenCalibration?.(); } : undefined;
  // Decision 0058: Neuro › Calibration is its own view ("neuro/calibration"), reached from the header.
  // Mock-up 18: the step strip opens each step's view.
  const onStep = (id: StepId) => (id === "calibration" ? props.onOpenCalibration : id === "after" ? props.onOpenAfterRest : props.onOpenTraining)?.();
  if (props.view === "neuro/calibration") return <div className="neuro page-inset"><CalibrationView onDone={calibrationDone} onStep={onStep} /></div>;
  if (props.view === "neuro/calibration-after") return <div className="neuro page-inset"><CalibrationView after onDone={() => (props.onOpenTraining ?? props.onCloseCalibration)?.()} onStep={onStep} /></div>;
  if (props.view === "neuro/training") return <div className="neuro page-inset"><TrainingView training={props.training} running={props.sessionStartedAt != null} onDone={props.onCloseCalibration} onRecordAfter={props.onOpenAfterRest} onStep={onStep} /></div>;
  return <NeuroMain {...props} onCalibrateThenStart={calibrateThenStart} onStart={() => { setCalibration("skipped"); props.onStart(); }} calibration={calibration} />;
}

function NeuroMain({ onCalibrateThenStart, calibration = "skipped", data, devices, operation, error, sessionId = null, sessionStartedAt, sessionEndedAt, onScan, onConnect, onDisconnect, onStart, onStop, training, onRetry, loading, onOpenHistory, scanEmpty = false, lastSavedId = null, onDismissSaved, onOpenRecording, focusPrimary = 0, onOpenCalibration, onOpenTraining }: NeuroFieldProps & { onCalibrateThenStart?: () => void; calibration?: "done" | "skipped" }) {
  const telemetry = useMuseTelemetry(); // only this screen subscribes to live readings
  const history = useBandHistory();
  const now = useNow(); // 1 s tick scoped to this screen
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const recordings = useRecordingsAdapter(data.sessions);
  const withBands = useSessionBands(data.sessions); // band series for the newest few sessions (the brain rings)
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
  const sessionsFailed = data.unavailableSources.some((s) => s.command === SESSIONS_COMMAND);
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
  const selected = sessions.find((s) => s.id === selectedId) ?? null;
  const selectedSummary = selected ?? sessions[0] ?? null;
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
  const idle = !running && !streaming && !pendingSave && !training.finished && !bio.run && !pendingBio;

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

  // Mock-up 15: Calibrate (optional), Training, Disconnect, the same bordered buttons, under the tabs.
  const headActions = (onOpenCalibration || onOpenTraining || secondary) ? <div className="neuro__actions">{onOpenCalibration && <Button variant="secondary" onClick={onOpenCalibration}>Calibrate (optional)</Button>}{onOpenTraining && <Button variant="secondary" onClick={onOpenTraining}>Training</Button>}{secondary}</div> : null;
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
        {idle && headActions && <div className="nx-hero__actions">{headActions}</div>}
      </header>
      {!idle && (secondary || (onOpenCalibration && !running && !streaming)) && <div className="neuro__actions">{secondary}{onOpenCalibration && !running && !streaming && <Button variant="plain" onClick={onOpenCalibration}>Calibrate (optional)</Button>}{onOpenTraining && !running && !streaming && <Button variant="plain" onClick={onOpenTraining}>Training</Button>}</div>}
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
  const recoveryNow = typeof data.noop.today?.recovery === "number" ? data.noop.today.recovery : null;
  // Live band power for the "Now" ring: only while Muse is really streaming (no second BLE connection; same telemetry as the readings below).
  // Decision 0057: bands are a reading only when all four channels have a second of samples; otherwise a dash, never 0 %.
  const bandsLive = live && telemetry.bandsValid !== false;
  const liveBands = bandsLive ? telemetry.bands : null;
  const bioReading = biofeedback(telemetry, now.getTime(), rr);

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

  return (
    <div className="neuro page-inset" data-modern={idle ? "" : undefined} data-state={!connected ? "empty" : streaming ? "streaming" : "ready"}>
      {header}
      {!running && !streaming && <AmaraTake page="neuro" className="neuro__take" />}

      {error && (
        <Card className="neuro__alert" data-tone="danger" role="alert">
          <p className="neuro__callout">{error}</p>
          <Button variant="secondary" size="small" onClick={running ? onStop : onScan} disabled={busy}>{running ? "Retry Stop and Save" : "Try Again"}</Button>
        </Card>
      )}
      {lastSavedId && !running && !(bio.ended && bio.ended.sessionId === lastSavedId) && (
        <Card className="neuro__alert" role="status" title="Session saved" headingLevel={2}>
          <p className="neuro__callout">
            {saved ? <>{Math.max(1, Math.round(saved.duration_secs / 60))} min · focus {whole(saved.summary.avg_focus) ?? DASH} · calm {whole(saved.summary.avg_relaxation) ?? DASH}</> : "Saved on this Mac. Reading it back…"}
            {savedBody ? <> · recovery that day {savedBody.recovery != null ? `${Math.round(savedBody.recovery)}%` : DASH}{savedBody.hrv_ms != null ? ` · HRV ${Math.round(savedBody.hrv_ms)} ms` : ""}</> : null}
          </p>
          <p className="neuro__footnote">Amara&apos;s Neuro take is updating with this session. It appears below the headline when it is ready.</p>
          <div className="neuro__actions">
            {onOpenRecording && <Button variant="primary" size="small" onClick={() => onOpenRecording(lastSavedId)}>Open recording ›</Button>}
            <Button variant="secondary" size="small" onClick={onDismissSaved}>Done</Button>
          </div>
        </Card>
      )}
      {pendingSave && (
        <Card className="neuro__alert" data-tone="warning" role="status">
          <p className="neuro__callout">Recording stopped at <span className="neuro__num">{elapsed}</span>. Saving is pending; keep Amara OS open.</p>
        </Card>
      )}

      {bio.run ? (
        <div className="bio-row">
          <BioLiveCard run={bio.run} />
          {bio.run.config.mode === "heart" || bio.run.config.mode === "body"
            ? <BioHowCard run={bio.run} restingHr={restingHr} />
            : <ResonanceCard result={resonance} connected={connected} busy running onRun={() => undefined} />}
        </div>
      ) : pendingBio ? (
        <div className="mb-grid nx-grid">
          <BioStartCard deviceName={deviceName} connected={connected} busy restingHr={restingHr} resonance={resonance} onStart={() => undefined} connectAction={null}
            kindPicker={<KindPicker kind="bio" onKind={() => undefined} disabled />} />
        </div>
      ) : idle && kind === "bio" ? (
        <>
          {(bio.ended || bio.endedTest) && (
            <div className="bio-row">
              {bio.ended && <BioSummaryCard key={bio.ended.id} record={bio.ended} onOpenRecording={onOpenRecording} onDone={onDismissSaved} />}
              {bio.endedTest && !bio.endedTest.result && <ResonanceMissCard />}
              <ResonanceCard result={resonance} connected={connected} busy={busy} onRun={() => startBio({ mode: "resonance", scape: "quiet", minutes: 12, restingHr, rate: 6, swingGoal: 6 })} />
              <BioRecentCard onOpenRecording={onOpenRecording} />
            </div>
          )}
          <div className="mb-grid nx-grid">
            <BioStartCard deviceName={deviceName} connected={connected} busy={busy} restingHr={restingHr} resonance={resonance} onStart={startBio}
              connectAction={startAction} kindPicker={<KindPicker kind={kind} onKind={setKind} disabled={busy} />}>
              {!connected && devicesNode}
            </BioStartCard>
          </div>
          {!(bio.ended || bio.endedTest) && <div className="bio-row">
            <ResonanceCard result={resonance} connected={connected} busy={busy} onRun={() => startBio({ mode: "resonance", scape: "quiet", minutes: 12, restingHr, rate: 6, swingGoal: 6 })} />
            <BioRecentCard onOpenRecording={onOpenRecording} />
          </div>}
          <div className="mb-grid nx-grid">
            <LastSessionCard session={lastSession} sessions={sessions.length ? sessions : withBands} onOpen={onOpenRecording} onOpenHistory={onOpenHistory} />
            <BrainRingsCard session={lastSession} sessions={sessions.length ? sessions : withBands} liveBands={liveBands} onOpen={onOpenRecording} />
          </div>
        </>
      ) : idle ? (
        <div className="mb-grid nx-grid">
          <StartCard training={training} deviceName={deviceName} connected={connected} last={lastSession} busy={busy}
            action={startAction} hint={startHint} skip={startSkip} kindPicker={<KindPicker kind={kind} onKind={setKind} disabled={busy} />}>
            {!connected && devicesNode}
          </StartCard>
          <LastSessionCard session={lastSession} sessions={sessions.length ? sessions : withBands} onOpen={onOpenRecording} onOpenHistory={onOpenHistory} />
          <BrainRingsCard session={lastSession} sessions={sessions.length ? sessions : withBands} liveBands={liveBands} onOpen={onOpenRecording} />
        </div>
      ) : !connected
          ? (
            <>
            {/* design-1118a: last session is the hero; recovery that day and recovery now stay separate. */}
            <MuseJourney session={lastSession} sessions={sessions.length ? sessions : data.sessions}
              recoveryNow={recoveryNow} onOpenHistory={onOpenHistory} onOpenSession={onOpenRecording}
              status={<span className="d18-chip" role="status">{operation === "scanning" ? "Searching for Muse" : "No Muse connected"}</span>} action={primary}
              devices={(devices.length > 0 || operation === "scanning") ? (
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
              ) : null} />
            </>
          )
          : (
            <>
              {(heroIdle || (live && !running)) && !pendingSave && lastSession && (
                <MuseJourney hideNext liveBands={liveBands} session={lastSession} sessions={sessions.length ? sessions : data.sessions} recoveryNow={recoveryNow} onOpenHistory={onOpenHistory} onOpenSession={onOpenRecording} action={null} />
              )}
              {(running || training.finished) && training.protocolId !== "off" && <SessionSteps stage={training.finished && !running ? "after" : state.stage} calibration={calibration} elapsed={elapsed} />}
              {/* Mock-up 16: the step and the light centre stage; right now and the live bands beside it. */}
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
                    <div className="nx-tiles nx-tiles--2 nx-bio" aria-label="Biofeedback, right now">
                      <div className="nx-tile"><span className="mb-face__note">Heart rate (estimate)</span><b className="nx-num nx-num--mid">{bioReading.heartRate ? `${bioReading.heartRate.bpm} bpm` : DASH}</b><span className="mb-face__note">forehead PPG · not a medical reading</span></div>
                      <div className="nx-tile"><span className="mb-face__note">HRV · from the strap</span><b className="nx-num">{bioReading.hrv.state === "available" ? "In the session record" : "Not available"}</b><span className="mb-face__note">{bioReading.hrv.state === "available" ? "RMSSD over this session, after you stop" : "No beat-to-beat intervals have synced"}</span></div>
                    </div>
                    <Select className="neuro__protocol" label="Protocol" value={training.protocolId} options={protocolOptions}
                      onChange={(e) => training.setProtocolId(e.target.value)} disabled={running || busy} />
                  </section>
                  <BandPowersCard bands={liveBands} live={live} acquiring={acquiring} sincePacket={sinceLastPacket} trained={trainedBands(training)} goalTitle={idleGoal?.title ?? null} history={history} />
                </div>
              </div>
              <More label="Live signal and diagnostics" open={streaming ? true : undefined}>
                <LiveSignal trace={telemetry.trace ?? telemetry.channels} aux={liveAux} streaming={streaming}>
                  <details className="neuro__disclosure">
                    <summary>Signal diagnostics</summary>
                    <InsetGroup className="neuro__group">
                      <ListRow title="Last packet" value={<span className="neuro__num">{sinceLastPacket == null ? "None" : `${sinceLastPacket}s ago`}</span>} />
                      {Object.entries(telemetry.channels).map(([channel, values]) => (
                        <ListRow key={channel} title={channel} value={<span className="neuro__num">{values.length.toLocaleString()} buffered</span>} />
                      ))}
                    </InsetGroup>
                  </details>
                </LiveSignal>
              </More>
            </>
          )}

      {/* Decision 0081 (Round 4 mock-up 15): every section open on the page, nothing folded away. */}
      {idle && (
        <section className="nx-group" aria-labelledby="nx-sec-live">
          <NxSection id="nx-sec-live" title="Live" line="What the headset reads right now. Relative power, 1–45 Hz. Not a medical measurement." />
          <div className="mb-grid nx-grid">
            <BandPowersCard bands={liveBands} live={live} acquiring={acquiring} sincePacket={sinceLastPacket} trained={trainedBands(training)} goalTitle={idleGoal?.title ?? null} history={history} />
            <div className="nx-card nx-signal" data-area="signal">
              <LiveSignal trace={telemetry.trace ?? telemetry.channels} aux={liveAux} streaming={streaming}>
                <details className="neuro__disclosure">
                  <summary>Signal diagnostics</summary>
                  <InsetGroup className="neuro__group">
                    <ListRow title="Last packet" value={<span className="neuro__num">{sinceLastPacket == null ? "None" : `${sinceLastPacket}s ago`}</span>} />
                    {Object.entries(telemetry.channels).map(([channel, values]) => (
                      <ListRow key={channel} title={channel} value={<span className="neuro__num">{values.length.toLocaleString()} buffered</span>} />
                    ))}
                  </InsetGroup>
                </details>
              </LiveSignal>
            </div>
          </div>
        </section>
      )}
      <section className="nx-group" aria-labelledby="nx-sec-hemi">
        <NxSection id="nx-sec-hemi" plain title="Hemi-Sync" line="Your track library, wave by wave, with what the Muse found while you listened." />
        <div className="nx-hemi">
        <HemisyncSection connected={connected} recording={running && !pendingSave} sessionId={sessionId} operation={operation} protocolId={training.protocolId} setProtocolId={training.setProtocolId} onStartMuse={onStart} onStopMuse={onStop} onFindMuse={onScan} onOpenRecording={onOpenRecording} />
        </div>
      </section>
      <section className="nx-group" aria-labelledby="nx-sec-time">
        <NxSection id="nx-sec-time" title="Over time" line="Each point is one session's average. Not a medical measurement." />
        <div className="nx-time"><NeuroTrends recordings={recordings} /></div>
      </section>
      {idle && (
        <div className="mb-grid nx-grid">
          <RecentSessionsCard sessions={sessions} failed={sessionsFailed} onOpenHistory={onOpenHistory} selectedId={selectedSummary?.id ?? null} onSelect={setSelectedId} />
          <SessionSummaryCard session={selectedSummary} onOpen={onOpenRecording} />
        </div>
      )}
      {idle && (
        <section className="nx-group" aria-labelledby="nx-sec-train">
          <NxSection id="nx-sec-train" title="Training and calibration" line="Your resting baseline, each protocol's settings, your session records and the body sensors. Settings change only when no session is running." />
          <div className="mb-grid nx-grid nx-train">
            <div data-area="baseline">{baseline ? <BaselineCard base={baseline} /> : <Card title="Your resting baseline"><p className="pk-note">No baseline yet. Calibrate before a session and it builds over time.</p>{onOpenCalibration && <div className="pk-actions"><Button size="small" variant="secondary" onClick={onOpenCalibration}>Calibrate now</Button></div>}</Card>}</div>
            <div data-area="protocol"><ProtocolSettingsCard training={training} disabled={running} /></div>
            <div data-area="records"><TrainingRecordsCard protocols={training.protocols} /></div>
            <div data-area="bio"><LiveBiofeedback /></div>
          </div>
        </section>
      )}

      {!idle && (
        <div className="neuro__row neuro__row--sessions">
          <InsetGroup title="Recent sessions" className="neuro__sessions"
            footer={sessionsFailed ? "Saved sessions couldn't be read." : sessions.length ? undefined : "Your first completed session will appear here."}>
            {sessions.slice(0, 5).map((s) => (
              <ListRow key={s.id} icon={Inbox} title={dateTime(s.start)} onSelect={() => setSelectedId(s.id === selectedId ? null : s.id)} selected={s.id === selectedId}
                subtitle={<span className="neuro__num">{Math.max(1, Math.round(s.duration_secs / 60))} min · {s.data_points.toLocaleString()} samples · calm {whole(s.summary.avg_relaxation) ?? DASH}</span>} />
            ))}
          </InsetGroup>
          {selected && <SessionPanel session={selected} onClose={() => setSelectedId(null)} onOpen={onOpenRecording} />}
        </div>
      )}
    </div>
  );
}

function SessionPanel({ session, onClose, onOpen }: { session: RecordedSession; onClose: () => void; onOpen?: (sessionId: string) => void }) {
  const s = session.summary;
  return (
    <Card as="aside" className="neuro__panel" title="Session summary" headingLevel={2}
      accessory={<Button variant="plain" size="small" iconOnly icon={X} aria-label="Close session summary" onClick={onClose} />}>
      <p className="neuro__callout">{dateTime(session.start)} · <span className="neuro__num">{mmss(session.duration_secs)}</span></p>
      <div className="neuro__panel-tiles">
        <StatTile label={<>Calm <Badge tone="neutral">Beta</Badge></>} value={whole(s.calm_pct)} unit="%" />
        <StatTile label="In target" value={whole(s.time_in_target_pct)} unit="%" />
        <StatTile label="Avg focus" value={whole(s.avg_focus)} />
        <StatTile label="Avg calm" value={whole(s.avg_relaxation)} />
      </div>
      <p className="neuro__footnote"><span className="neuro__num">{session.data_points.toLocaleString()}</span> samples recorded on this Mac.</p>
      {onOpen && <Button variant="secondary" size="small" onClick={() => onOpen(session.id)}>Open recording ›</Button>}
    </Card>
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
