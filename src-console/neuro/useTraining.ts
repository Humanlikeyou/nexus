import { useCallback, useEffect, useRef, useState } from "react";
import { invokeBound } from "../bridge";
import { PROTOCOLS } from "../legacy-core/lib/neurofeedback/protocols";
import { effectiveSettings, type ProtocolSettings } from "./protocolConfig";
import { INACTIVE_TRAINING, TrainingSession } from "./training";
import type { MuseTelemetry } from "./telemetryStore";

type SavedSettings = Record<string, Partial<ProtocolSettings>>;

/** `readTelemetry` is read on each 500 ms tick (no React subscription to live data). */
export function useTraining(readTelemetry: () => MuseTelemetry, active: boolean) {
  const [protocolId, setProtocolId] = useState("calm");
  /** N3: Feedback · Brain's protocol (feedbackProtocols.ts); null = the legacy band thresholds. */
  const [metricId, setMetricId] = useState<string | null>(null);
  const [state, setState] = useState(INACTIVE_TRAINING);
  const session = useRef<TrainingSession | null>(null);
  const [finished, setFinished] = useState<ReturnType<TrainingSession["summary"]> | null>(null);
  // N3 fixes: Pause on the live bar. While paused nothing is scored (no ticks), the sound stops and the clock
  // stands still; `total` is the paused time so far, `since` when the current pause began.
  const [pause, setPause] = useState<{ since: number | null; total: number }>({ since: null, total: 0 });
  const paused = pause.since != null;
  const live = useRef({ readTelemetry, active, paused });
  useEffect(() => { live.current = { readTelemetry, active, paused }; }, [readTelemetry, active, paused]);

  // Decision 0059: per-protocol settings, saved in <data>/neuro. Unreadable or missing means defaults.
  const [saved, setSaved] = useState<SavedSettings>({});
  useEffect(() => {
    let alive = true;
    invokeBound<SavedSettings>("neuro_protocol_settings_get").then((s) => { if (alive) setSaved(s ?? {}); }, () => {});
    return () => { alive = false; };
  }, []);
  const settingsFor = useCallback((id: string): ProtocolSettings | null => {
    const protocol = PROTOCOLS.find((item) => item.id === id);
    return protocol ? effectiveSettings(protocol, saved[id]) : null;
  }, [saved]);
  const saveSettings = useCallback(async (id: string, settings: ProtocolSettings | null) => {
    const next = await invokeBound<SavedSettings>("neuro_protocol_settings_set", { protocolId: id, settings });
    setSaved(next ?? {});
  }, []);

  const begin = useCallback(() => {
    const protocol = PROTOCOLS.find((item) => item.id === protocolId);
    const settings = protocol ? effectiveSettings(protocol, saved[protocol.id]) : null;
    session.current = protocol && settings ? new TrainingSession(protocol, { guided: true, settings, metric: metricId }) : null;
    setFinished(null);
    setPause({ since: null, total: 0 });
    setState(session.current?.state ?? INACTIVE_TRAINING);
  }, [protocolId, saved, metricId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (live.current.active && session.current && !live.current.paused) {
        setState({ ...session.current.tick(live.current.readTelemetry(), Date.now()) });
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  const advance = useCallback(() => { session.current?.advance(); if (session.current) setState({ ...session.current.state }); }, []);
  const summary = useCallback(() => session.current?.summary() ?? null, []);
  const finish = useCallback(() => {
    const done = session.current?.summary() ?? null;
    if (done?.guided && done.guided.trained_seconds > 0) setFinished(done);
    session.current = null;
    setPause({ since: null, total: 0 });
    setState(INACTIVE_TRAINING);
  }, []);
  const pauseSession = useCallback((now = Date.now()) => setPause((p) => (p.since != null ? p : { ...p, since: now })), []);
  const resume = useCallback((now = Date.now()) => setPause((p) => (p.since == null ? p : { since: null, total: p.total + Math.max(0, now - p.since) })), []);
  /** Milliseconds paused so far in this session (the live clock subtracts it). */
  const pausedMs = (now: number) => pause.total + (pause.since != null ? Math.max(0, now - pause.since) : 0);
  const dismissFinished = useCallback(() => setFinished(null), []);
  return { protocolId, setProtocolId, metricId, setMetricId, state, begin, advance, summary, finish, finished, dismissFinished, protocols: PROTOCOLS, settingsFor, saveSettings, paused, pause: pauseSession, resume, pausedMs };
}
