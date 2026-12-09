/**
 * Decision 0082: the running biofeedback session as an external store, so the session and its sound keep
 * going if the page is left mid-session. It reads the same Muse telemetry the Neuro page shows (no second
 * connection): forehead PPG for the heart, the gyroscope for stillness. The Muse recording itself is the
 * normal one (started and stopped by the page with the protocol "Recording only"); this store only adds the
 * sound, the counts and the summary.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { loadKv, saveKv } from "../../bridge";
import { headMoved } from "../headMotion";
import { museTelemetry, type MuseTelemetry } from "../telemetryStore";
import { findBeats, heartNow, PPG_HZ } from "./beats";
import { bioRecord, initBio, pacer, rateAt, resonanceResult, sessionSeconds, stepBio, RESONANCE_STAGE_S, type BioConfig, type BioRecord, type BioState, type ResonanceResult, type Scape } from "./engine";
import { createSoundscape } from "./soundscape";
import { BeatCollector, BioMetric, SessionPpgEstimates } from "./bioMetric";
import { loadSoundPrefs, peekSoundPrefs, saveSoundPrefs } from "../feedbackSoundPrefs";

export const BIO_RECORDS_KEY = "biofeedback-sessions";
export const RESONANCE_KEY = "biofeedback-resonance";
/** No packet for this long and the signal counts as gone (held). */
const STALE_MS = 3000;
const TICK_MS = 250;

export type BioSnapshot = {
  run: BioState | null;
  /** The record of the session that just ended, until Done. */
  ended: BioRecord | null;
  /** The resonance test that just ended: its result, or null when no rate had enough clean breaths. */
  endedTest: { result: ResonanceResult | null } | null;
  volume: number;
  /** A session asked for: waiting for the Muse recording to start (the page starts it, then calls start). */
  pending: BioConfig | null;
};

let snap: BioSnapshot = { run: null, ended: null, endedTest: null, volume: 0.6, pending: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (next: Partial<BioSnapshot>) => { snap = { ...snap, ...next }; emit(); };

const sound = createSoundscape();
let timer: number | null = null;
let unsubscribe: (() => void) | null = null;
let onFinished: (() => void) | null = null;
let museSessionId: string | null = null;
/** N3: beats for the scored Heart / Breath protocols, and the protocol itself. */
let collector = new BeatCollector();
let metric: BioMetric | null = null;
let metricCalm: number | null = null;
/** N4: the session's PPG HRV estimates, kept with its record. */
let estimates = new SessionPpgEstimates();
let lastMetricAt = 0;
let lastPpgAt = 0;

/** N3: feed new PPG into the beat collector and re-score once a second. */
function scoreMetric(t: MuseTelemetry, now: number, elapsed: number) {
  if (!metric) return null;
  if (t.ppg && t.ppg.lastPacketAt !== lastPpgAt && now - t.ppg.lastPacketAt < STALE_MS) { lastPpgAt = t.ppg.lastPacketAt; if (now - lastMetricAt >= 1000) { collector.add(t.ppg.samples, t.ppg.lastPacketAt, PPG_HZ); lastMetricAt = now; const nn = collector.nn(); metricCalm = metric.update(nn, elapsed).calm; estimates.add(nn); } }
  return metricCalm;
}

/** Heart and motion from one telemetry snapshot. */
export function readBody(t: MuseTelemetry, now: number) {
  const ppgFresh = t.ppg && now - t.ppg.lastPacketAt < STALE_MS ? t.ppg : null;
  const beats = ppgFresh ? findBeats(ppgFresh.samples, PPG_HZ) : null;
  const hr = heartNow(beats);
  const absolute = beats && ppgFresh && hr != null ? beats.rates.map((r) => ({ at: ppgFresh.lastPacketAt + r.t * 1000, bpm: r.bpm })) : [];
  const gyroFresh = t.gyro && now - t.gyro.lastPacketAt < STALE_MS ? t.gyro : null;
  return { hr, beats: absolute, moved: gyroFresh ? headMoved(gyroFresh.samples) : null };
}

function tick() {
  const run = snap.run;
  if (!run) return;
  const now = Date.now();
  const t = museTelemetry.getSnapshot();
  const { state, bird } = stepBio(run, { now, ...readBody(t, now), metric: scoreMetric(t, now, run.elapsed) });
  if (bird) sound.reward();
  const swell = state.config.mode === "breath" || state.config.mode === "resonance"
    ? pacer(rateAt(state.config, state.elapsed), state.elapsed, state.config.mode === "resonance" ? Math.floor(state.elapsed / RESONANCE_STAGE_S) * RESONANCE_STAGE_S : 0).size
    : null;
  sound.set(state.paused ? 0 : state.level, swell);
  if (state.done) { finish(state); return; }
  set({ run: state });
}

function stopLoop() {
  if (timer != null) window.clearInterval(timer);
  timer = null;
  unsubscribe?.(); unsubscribe = null;
}

function finish(state: BioState) {
  stopLoop();
  sound.stop();
  const done = onFinished; onFinished = null;
  if (state.config.mode === "resonance") {
    const result = resonanceResult(state, new Date());
    if (result) void saveKv(RESONANCE_KEY, JSON.stringify(result)).catch(() => undefined);
    set({ run: null, endedTest: { result }, ended: null });
  } else {
    set({ run: null, ended: { ...bioRecord(state, `bio-${state.startedAt}`, museSessionId), ppgEstimate: estimates.summary() }, endedTest: null });
    void bioStore.keep().catch(() => undefined);
  }
  done?.();
}

export const bioStore = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  getSnapshot: () => snap,
  /** Starts the sound and the counting. `finished` runs once when the session ends (the page stops the recording). */
  start(config: BioConfig, opts: { sessionId: string | null; finished: () => void }) {
    stopLoop();
    museSessionId = opts.sessionId; onFinished = opts.finished;
    collector = new BeatCollector(); estimates = new SessionPpgEstimates(); metric = config.metric ? new BioMetric(config.metric) : null; metricCalm = null; lastMetricAt = 0; lastPpgAt = 0;
    // N3 fixes: the same saved master volume as Feedback · Brain.
    const volume = peekSoundPrefs()?.volume ?? snap.volume;
    sound.setVolume(volume);
    sound.start(config.scape);
    if (volume !== snap.volume) set({ volume });
    set({ run: initBio(config, Date.now()), ended: null, endedTest: null, pending: null });
    timer = window.setInterval(tick, TICK_MS);
  },
  request(config: BioConfig) { void loadSoundPrefs().catch(() => undefined); set({ pending: config, ended: null, endedTest: null }); },
  cancel() { if (snap.pending) set({ pending: null }); },
  /** The Muse session id arrives a moment after start. */
  setSessionId(id: string | null) { if (id) museSessionId = id; },
  /** N3 fixes: Pause (on the live bar) stops the counting, the clock and the sound (a 1.5 s fade); Resume brings them back. */
  pause() { if (snap.run && !snap.run.paused) { sound.stop(); set({ run: { ...snap.run, paused: true, status: "paused" } }); } },
  resume() { if (snap.run?.paused) { sound.start(snap.run.config.scape); set({ run: { ...snap.run, paused: false, lastAt: Date.now() } }); } },
  end() { if (snap.run) finish({ ...snap.run, done: true }); },
  setScape(scape: Scape) { if (!snap.run) return; sound.setScape(scape); set({ run: { ...snap.run, config: { ...snap.run.config, scape } } }); },
  setVolume(volume: number) { sound.setVolume(volume); saveSoundPrefs({ volume }); set({ volume }); },
  preview(scape: Scape) { if (!snap.run) sound.preview(scape, snap.volume); },
  dismiss() { set({ ended: null, endedTest: null }); },
  async saveNote(note: string) {
    if (!snap.ended) return;
    const record = { ...snap.ended, note: note.trim() };
    const list = await loadRecords();
    await saveKv(BIO_RECORDS_KEY, JSON.stringify([record, ...list.filter((r) => r.id !== record.id)].slice(0, 200)));
    set({ ended: record });
  },
  /** Saves the record without a note (called when the session ends, so nothing is lost if Save is never pressed). */
  async keep() {
    if (!snap.ended) return;
    const list = await loadRecords();
    if (!list.some((r) => r.id === snap.ended?.id)) await saveKv(BIO_RECORDS_KEY, JSON.stringify([snap.ended, ...list].slice(0, 200)));
  },
};

export async function loadRecords(): Promise<BioRecord[]> {
  try { const raw = await loadKv(BIO_RECORDS_KEY); const list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list : []; } catch { return []; }
}

export async function loadResonance(): Promise<ResonanceResult | null> {
  try {
    const raw = await loadKv(RESONANCE_KEY);
    const r = raw ? JSON.parse(raw) : null;
    return r && typeof r.rate === "number" && Array.isArray(r.swings) ? r : null;
  } catch { return null; }
}

/** Saved biofeedback records by Muse session id (Neuro history shows them); reloads when a session ends. */
export function useBioRecords(): ReadonlyMap<string, BioRecord> {
  const { ended } = useBio();
  const [map, setMap] = useState<ReadonlyMap<string, BioRecord>>(new Map());
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => { void loadRecords().then((list) => { if (alive) setMap(new Map(list.filter((r) => r.sessionId).map((r) => [r.sessionId as string, r]))); }); }, ended ? 300 : 0);
    return () => { alive = false; window.clearTimeout(t); };
  }, [ended]);
  return map;
}

export function useBio(): BioSnapshot {
  return useSyncExternalStore(bioStore.subscribe, bioStore.getSnapshot, bioStore.getSnapshot);
}

export { sessionSeconds };
