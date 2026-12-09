/**
 * Neuro redesign N6: the Mindscape sound. The mapping (`mapToParams`, `ParamSmoother`) is the muse-adopt draft
 * `mindscapeSound.ts` (ours, written 2026-12-09), kept as it was and tested the same way. The engine is NOT Tone.js
 * (it needs an install Taisun hasn't done): `createMindscapeAudio` plays the same pad, drone, breathing LFO, reverb
 * and chimes with plain Web Audio, every level change a >= 1.5 s glide (bio/soundscape.ts `ramp`), and the master
 * under the soundscape's own cap (-6 dB, feedbackSound.ts `masterGain`).
 */
import { FEEDBACK_SOUND, masterGain } from "../feedbackSound";
import { ramp, RAMP_S } from "../bio/soundscape";

export interface MindscapeInput {
  /** 0..1 relaxation/calm score (e.g. from the Neuro protocol scorer, already smoothed) */
  calm: number;
  /** 0..1 focus/engagement score */
  focus: number;
  /** relative band powers 0..1 (sum of bands = 1 is NOT required) */
  alpha: number;
  theta: number;
  beta: number;
  /** breaths per minute from the biosense module, or null when unknown */
  breathBpm: number | null;
  /** heart rate, bpm, or null */
  hrBpm: number | null;
  /** artifact flags from artifactDetect */
  artifact: { jaw: boolean; blink: boolean };
  /** true on the tick a reward threshold was newly crossed (the caller edge-detects) */
  rewardEdge: boolean;
}

export interface SoundParams {
  /** master volume, dB (always <= MASTER_CEILING_DB) */
  masterDb: number;
  /** pad level, dB */
  padDb: number;
  /** low drone level, dB */
  droneDb: number;
  /** pad low-pass cutoff, Hz: calmer = darker and softer */
  filterHz: number;
  /** reverb wet 0..1: calmer = wetter and bigger */
  reverbWet: number;
  /** pad breathing modulation rate, Hz, locked to the user's breath when known */
  breathLfoHz: number;
  /** breathing modulation depth 0..1 */
  breathDepth: number;
  /** scale degree index for the next chime, or null */
  chimeDegree: number | null;
  /** chime velocity 0..1 */
  chimeVelocity: number;
}

export const MASTER_CEILING_DB = -6;
export const MASTER_FLOOR_DB = -40;
const DEFAULT_BREATH_HZ = 0.1; // 6 breaths a minute, the resonance-breathing pace
/** D Dorian pentatonic over two octaves, no semitone clashes whatever the order. */
export const SCALE = ["D3", "F3", "G3", "A3", "C4", "D4", "F4", "G4", "A4", "C5"] as const;
/** The pad chord (D2-A2-D3 open fifth + F3) - never changes, so nothing can sound wrong. */
export const PAD_CHORD = ["D3", "A3", "F4", "C4"] as const;
export const DRONE_NOTE = "D1";

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const finite = (x: number, d: number) => (Number.isFinite(x) ? x : d);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function mapToParams(i: MindscapeInput): SoundParams {
  const calm = clamp(finite(i.calm, 0), 0, 1);
  const focus = clamp(finite(i.focus, 0), 0, 1);
  const alpha = clamp(finite(i.alpha, 0), 0, 1);
  const theta = clamp(finite(i.theta, 0), 0, 1);
  const beta = clamp(finite(i.beta, 0), 0, 1);

  // Brightness follows beta/focus, and ducks with calm: a relaxed mind gets a warmer, darker pad.
  const bright = clamp(0.55 * focus + 0.45 * beta * 2 - 0.35 * calm, 0, 1);
  const filterHz = Math.round(lerp(380, 3200, bright * bright));
  const reverbWet = lerp(0.25, 0.75, calm);
  // Alpha lifts the pad; theta deepens the drone.
  const padDb = lerp(-26, -12, clamp(alpha * 2, 0, 1));
  const droneDb = lerp(-34, -16, clamp(theta * 2.2 + 0.3 * calm, 0, 1));

  const bpm = i.breathBpm;
  const breathLfoHz = bpm !== null && Number.isFinite(bpm) && bpm >= 3 && bpm <= 24 ? bpm / 60 : DEFAULT_BREATH_HZ;
  const breathDepth = bpm !== null && Number.isFinite(bpm) ? 0.55 : 0.3; // lean on it when it is real

  // Duck hard on a clench, gently on a blink (a blink is normal and should not make the music flinch).
  let masterDb = -14;
  if (i.artifact.jaw) masterDb -= 14;
  else if (i.artifact.blink) masterDb -= 2;
  masterDb = clamp(masterDb, MASTER_FLOOR_DB, MASTER_CEILING_DB);

  let chimeDegree: number | null = null;
  let chimeVelocity = 0;
  if (i.rewardEdge && !i.artifact.jaw) {
    // higher calm/focus -> higher in the scale; deterministic, no randomness in the mapping
    const level = clamp(0.5 * calm + 0.5 * focus, 0, 1);
    chimeDegree = Math.round(level * (SCALE.length - 1));
    chimeVelocity = lerp(0.25, 0.6, level);
  }
  return { masterDb, padDb, droneDb, filterHz, reverbWet, breathLfoHz, breathDepth, chimeDegree, chimeVelocity };
}

/** One-pole smoothing so parameters glide; `timeConstantSec` per parameter keeps jumps inaudible. */
export class ParamSmoother {
  private cur: Partial<Record<keyof SoundParams, number>> = {};
  constructor(
    private readonly tau: Partial<Record<keyof SoundParams, number>> = {},
    private readonly defaultTau = 2.5,
    /** time constants used when the value is RISING (release for a duck); falls back to `tau` */
    private readonly riseTau: Partial<Record<keyof SoundParams, number>> = {},
  ) {}
  step(target: SoundParams, dtSec: number): SoundParams {
    const out = { ...target } as SoundParams;
    for (const k of ["masterDb", "padDb", "droneDb", "filterHz", "reverbWet", "breathLfoHz", "breathDepth"] as const) {
      const prev = this.cur[k];
      const rising = prev !== undefined && target[k] > prev;
      const tau = (rising ? this.riseTau[k] : undefined) ?? this.tau[k] ?? this.defaultTau;
      const next = prev === undefined ? target[k] : prev + (target[k] - prev) * (1 - Math.exp(-dtSec / Math.max(tau, 1e-3)));
      this.cur[k] = next;
      out[k] = next;
    }
    return out;
  }
}

/** Fast attack when ducking (protect the ear), slow release (do not pump). */
export function defaultSmoother(): ParamSmoother {
  return new ParamSmoother({ masterDb: 0.25, filterHz: 3, reverbWet: 4, padDb: 3, droneDb: 4, breathLfoHz: 6, breathDepth: 3 }, 2.5, { masterDb: 6 });
}

// -------------------------------------------------------------------------- plain Web Audio engine

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Scientific pitch to Hz ("A4" = 440). */
export function noteHz(note: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(note);
  if (!m) return 440;
  const semis = NOTE_INDEX[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (Number(m[3]) + 1) * 12;
  return 440 * 2 ** ((semis - 69) / 12);
}
export const dbToGain = (db: number) => 10 ** (db / 20);

export type MindscapeAudio = {
  start(): void;
  /** One UI tick: smooths the mapping and glides every parameter. Returns what was applied (tests, the HUD). */
  update(input: MindscapeInput, tSec: number, volume: number): SoundParams | null;
  /** Fades out over RAMP_S, then stops every source. Safe to call twice. */
  stop(): void;
};
type Ctx = AudioContext;
type AudioCtor = typeof AudioContext;
const audioCtor = (): AudioCtor | null => (typeof window !== "undefined" ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext ?? null) : null);

/** A soft, long reverb tail from decaying noise (no impulse files). */
function impulse(ctx: Ctx, seconds = 6): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds)), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
  return buf;
}

/** The Mindscape pad in plain Web Audio. Without Web Audio (tests, an old WebView) every call is a no-op. */
export function createMindscapeAudio(Ctor: AudioCtor | null = audioCtor()): MindscapeAudio {
  let ctx: Ctx | null = null, stopped = false, lastT = 0, lastChime = -1e9;
  const smoother = defaultSmoother();
  let master: GainNode, pad: GainNode, drone: GainNode, filter: BiquadFilterNode, breath: GainNode, wet: GainNode, dry: GainNode, lfo: OscillatorNode, lfoDepth: GainNode, verb: ConvolverNode;
  const sources: Array<OscillatorNode> = [];
  return {
    start() {
      if (ctx || stopped || !Ctor) return;
      try {
        ctx = new Ctor();
        if (ctx.state === "suspended") void ctx.resume();
        master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
        filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 1200;
        breath = ctx.createGain(); breath.gain.value = 0.75;
        dry = ctx.createGain(); dry.gain.value = 0.5; wet = ctx.createGain(); wet.gain.value = 0.5;
        verb = ctx.createConvolver(); verb.buffer = impulse(ctx);
        pad = ctx.createGain(); pad.gain.value = 0; drone = ctx.createGain(); drone.gain.value = 0;
        pad.connect(filter); drone.connect(filter); filter.connect(breath);
        breath.connect(dry).connect(master); breath.connect(verb).connect(wet).connect(master);
        for (const n of PAD_CHORD) { const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = noteHz(n); o.connect(pad); o.start(); sources.push(o); }
        const d = ctx.createOscillator(); d.type = "triangle"; d.frequency.value = noteHz(DRONE_NOTE); d.connect(drone); d.start(); sources.push(d);
        lfo = ctx.createOscillator(); lfo.frequency.value = DEFAULT_BREATH_HZ; lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0.15;
        lfo.connect(lfoDepth).connect(breath.gain); lfo.start(); sources.push(lfo);
      } catch { ctx = null; }
    },
    update(input, tSec, volume) {
      if (!ctx || stopped) return null;
      const dt = lastT ? Math.min(2, Math.max(0.01, tSec - lastT)) : 0.5;
      lastT = tSec;
      const raw = mapToParams(input);
      const p = smoother.step(raw, dt);
      // The master: the mapping's level (<= -6 dB) as a share of the cap, times the saved volume, under the cap.
      const duck = Math.min(1, dbToGain(p.masterDb) / dbToGain(MASTER_CEILING_DB));
      ramp(master.gain, masterGain(volume, duck), ctx);
      ramp(pad.gain, dbToGain(p.padDb), ctx);
      ramp(drone.gain, dbToGain(p.droneDb), ctx);
      ramp(filter.frequency, p.filterHz, ctx);
      ramp(wet.gain, p.reverbWet, ctx); ramp(dry.gain, 1 - p.reverbWet, ctx);
      ramp(lfo.frequency, p.breathLfoHz, ctx, 2);
      ramp(lfoDepth.gain, p.breathDepth * 0.25, ctx, 2);
      ramp(breath.gain, 1 - p.breathDepth * 0.25, ctx, 2);
      if (raw.chimeDegree !== null && tSec - lastChime >= 6) {
        lastChime = tSec;
        const t = ctx.currentTime + 0.05, o = ctx.createOscillator(), e = ctx.createGain();
        o.type = "sine"; o.frequency.value = noteHz(SCALE[raw.chimeDegree]);
        // A struck-bell envelope: its own tiny attack and long decay (a synthesis envelope, not a level change).
        e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.0001 + 0.3 * raw.chimeVelocity, t + 0.02); e.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
        o.connect(e); e.connect(verb); e.connect(dry); o.start(t); o.stop(t + 3.6);
      }
      return p;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (!ctx) return;
      const c = ctx;
      ramp(master.gain, 0, c);
      const end = c.currentTime + RAMP_S + 0.1;
      for (const s of sources) { try { s.stop(end); } catch { /* already stopped */ } }
      window.setTimeout(() => { void c.close?.().catch(() => undefined); }, (RAMP_S + 0.3) * 1000);
    },
  };
}
/** The soundscape cap the master stays under (-6 dB). */
export const MINDSCAPE_MASTER_CAP = FEEDBACK_SOUND.masterCap;
