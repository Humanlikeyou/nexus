/**
 * Decision 0082: the biofeedback soundscapes, generated live with Web Audio. No sound files, so nothing to
 * license and nothing taken from Muse: rain, wind and waves are shaped noise; birds and gulls are short
 * synthesized calls; Quiet is a soft tone with a bell as the reward.
 *
 * `level` (0–1) is how far from the goal you are: heavier rain, stronger wind, bigger waves. Every change
 * ramps over seconds. `swell` (0–1, Breath only) is the pacer: the sound rises as you breathe in.
 */
import type { Scape } from "./engine";
import { masterGain } from "../feedbackSound";

/** N3 fixes: every gain (and filter) change glides over at least this long: no step, no click. */
export const RAMP_S = 1.5;

type Ctx = AudioContext;
type Voice = { stop: () => void; set: (level: number, swell: number | null) => void };

function noiseBuffer(ctx: Ctx, seconds = 3): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = buf.getChannelData(0);
  // Pinkish noise (Paul Kellet's economy filter): softer than white, closer to rain and wind.
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
  }
  return buf;
}

function noiseSource(ctx: Ctx): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = true;
  return src;
}

/** Glide from wherever the param is now to `v`, linearly over `seconds` (≥ RAMP_S). A new call restarts from the
 *  current value, so a stream of updates is one smooth curve. */
export function ramp(p: AudioParam, v: number, ctx: Ctx, seconds = RAMP_S) {
  const t = ctx.currentTime, s = Math.max(RAMP_S, seconds);
  if (typeof p.cancelAndHoldAtTime === "function") p.cancelAndHoldAtTime(t);
  else { const now = p.value; p.cancelScheduledValues(t); p.setValueAtTime(now, t); }
  p.linearRampToValueAtTime(v, t + s);
}
/** A voice's fade-out before its source stops (RAMP_S, then a little margin). */
const fadeOut = (g: GainNode, ctx: Ctx) => { ramp(g.gain, 0, ctx); return ctx.currentTime + RAMP_S + 0.1; };

function rain(ctx: Ctx, out: AudioNode): Voice {
  const src = noiseSource(ctx), hp = ctx.createBiquadFilter(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  hp.type = "highpass"; hp.frequency.value = 500; lp.type = "lowpass"; lp.frequency.value = 3000; g.gain.value = 0;
  src.connect(hp).connect(lp).connect(g).connect(out); src.start();
  // Drops: short filtered clicks, more of them when the rain is heavier.
  let level = 0.5, alive = true;
  const drop = () => {
    if (!alive) return;
    const t = ctx.currentTime, o = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain();
    o.buffer = noiseBuffer(ctx, 0.05); f.type = "bandpass"; f.frequency.value = 2000 + Math.random() * 4000; f.Q.value = 6;
    e.gain.setValueAtTime(0.05 + 0.25 * level * Math.random(), t); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(f).connect(e).connect(out); o.start(t); o.stop(t + 0.05);
    window.setTimeout(drop, 30 + (1 - level) * 400 * Math.random());
  };
  drop();
  return {
    set(l, swell) { level = l; ramp(g.gain, (0.12 + 0.5 * l) * (swell == null ? 1 : 0.55 + 0.45 * swell), ctx); ramp(lp.frequency, 1800 + 5000 * l, ctx); },
    stop() { alive = false; src.stop(fadeOut(g, ctx)); },
  };
}

function wind(ctx: Ctx, out: AudioNode): Voice {
  const src = noiseSource(ctx), bp = ctx.createBiquadFilter(), g = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
  bp.type = "bandpass"; bp.frequency.value = 500; bp.Q.value = 1.2; g.gain.value = 0;
  lfo.frequency.value = 0.09; depth.gain.value = 180; lfo.connect(depth).connect(bp.frequency);
  src.connect(bp).connect(g).connect(out); src.start(); lfo.start();
  return {
    set(l, swell) { ramp(g.gain, (0.1 + 0.55 * l) * (swell == null ? 1 : 0.5 + 0.5 * swell), ctx); ramp(bp.frequency, 350 + 600 * l, ctx); ramp(bp.Q, 0.8 + 2 * l, ctx); },
    stop() { const end = fadeOut(g, ctx); src.stop(end); lfo.stop(end); },
  };
}

function ocean(ctx: Ctx, out: AudioNode): Voice {
  const src = noiseSource(ctx), lp = ctx.createBiquadFilter(), g = ctx.createGain(), swellGain = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
  lp.type = "lowpass"; lp.frequency.value = 700; g.gain.value = 0; swellGain.gain.value = 0.6;
  lfo.frequency.value = 1 / 9; depth.gain.value = 0.35; lfo.connect(depth).connect(swellGain.gain);
  src.connect(lp).connect(swellGain).connect(g).connect(out); src.start(); lfo.start();
  return {
    set(l, swell) { ramp(g.gain, (0.18 + 0.5 * l) * (swell == null ? 1 : 0.5 + 0.5 * swell), ctx); ramp(lp.frequency, 500 + 1400 * l, ctx); ramp(depth.gain, 0.15 + 0.4 * l, ctx); },
    stop() { const end = fadeOut(g, ctx); src.stop(end); lfo.stop(end); },
  };
}

function quiet(ctx: Ctx, out: AudioNode): Voice {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = "sine"; o.frequency.value = 174; g.gain.value = 0;
  o.connect(g).connect(out); o.start();
  return {
    set(l, swell) { ramp(g.gain, (0.05 + 0.06 * (1 - l)) * (swell == null ? 1 : 0.4 + 0.6 * swell), ctx); ramp(o.frequency, 174 + (swell ?? 0) * 22, ctx); },
    stop() { o.stop(fadeOut(g, ctx)); },
  };
}

/** A small songbird: three to five quick rising chirps. */
function birdCall(ctx: Ctx, out: AudioNode) {
  const t0 = ctx.currentTime + 0.05, notes = 3 + Math.floor(Math.random() * 3), base = 2600 + Math.random() * 900;
  for (let i = 0; i < notes; i++) {
    const t = t0 + i * (0.11 + Math.random() * 0.05), o = ctx.createOscillator(), e = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(base * (0.9 + 0.15 * Math.random()), t);
    o.frequency.exponentialRampToValueAtTime(base * 1.55, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(base * 1.2, t + 0.09);
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.12, t + 0.012); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(e).connect(out); o.start(t); o.stop(t + 0.1);
  }
}

/** A distant gull: two falling, slightly rough calls. */
function gullCall(ctx: Ctx, out: AudioNode) {
  for (let i = 0; i < 2; i++) {
    const t = ctx.currentTime + 0.05 + i * 0.42, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), e = ctx.createGain(), vib = ctx.createOscillator(), vd = ctx.createGain();
    o.type = "triangle"; o.frequency.setValueAtTime(1150, t); o.frequency.exponentialRampToValueAtTime(720, t + 0.32);
    vib.frequency.value = 28; vd.gain.value = 30; vib.connect(vd).connect(o.frequency);
    f.type = "bandpass"; f.frequency.value = 1000; f.Q.value = 2;
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.09, t + 0.04); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    o.connect(f).connect(e).connect(out); o.start(t); vib.start(t); o.stop(t + 0.36); vib.stop(t + 0.36);
  }
}

/** Quiet's reward: a soft bell. */
function bell(ctx: Ctx, out: AudioNode) {
  const t = ctx.currentTime + 0.05;
  [528, 1056, 1584].forEach((hz, i) => {
    const o = ctx.createOscillator(), e = ctx.createGain();
    o.type = "sine"; o.frequency.value = hz;
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.08 / (i + 1), t + 0.01); e.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    o.connect(e).connect(out); o.start(t); o.stop(t + 2.5);
  });
}

const VOICES: Record<Scape, (ctx: Ctx, out: AudioNode) => Voice> = { rain, forest: wind, ocean, quiet };

export type Soundscape = {
  start: (scape: Scape) => void;
  setScape: (scape: Scape) => void;
  set: (level: number, swell: number | null) => void;
  setVolume: (volume: number) => void;
  /** N3: duck (0–1) on a jaw clench or motion; 1 is no duck. Always under the master cap. */
  setDuck: (duck: number) => void;
  reward: () => void;
  stop: () => void;
  /** About 8 s: the sound easing from heavy to light, with one reward halfway. */
  preview: (scape: Scape, volume: number) => void;
};

type AudioCtor = typeof AudioContext;
const audioCtor = (): AudioCtor | null => (typeof window !== "undefined" ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext ?? null) : null);

/** A soundscape player. Without Web Audio (tests, an old WebView) every call is a no-op. */
export function createSoundscape(): Soundscape {
  let ctx: Ctx | null = null, master: GainNode | null = null, voice: Voice | null = null, scape: Scape = "rain";
  let volume = 0.6, level = 0.6, swell: number | null = null, duck = 1;
  const ensure = () => {
    const Ctor = audioCtor();
    if (!Ctor) return null;
    // The master starts silent and glides up: the first sound never clicks in.
    if (!ctx) { ctx = new Ctor(); master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); ramp(master.gain, masterGain(volume, duck), ctx); }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  };
  const play = (s: Scape) => {
    const c = ensure();
    if (!c || !master) return;
    voice?.stop();
    scape = s; voice = VOICES[s](c, master); voice.set(level, swell);
  };
  let previewTimers: number[] = [];
  const api: Soundscape = {
    start: play,
    setScape(s) { if (s !== scape || !voice) play(s); },
    set(l, sw) { level = l; swell = sw; voice?.set(l, sw); },
    setVolume(v) { volume = Math.min(1, Math.max(0, v)); if (ctx && master) ramp(master.gain, masterGain(volume, duck), ctx); },
    setDuck(d) { const next = Math.min(1, Math.max(0, d)); if (Math.abs(next - duck) < 0.01) return; duck = next; if (ctx && master) ramp(master.gain, masterGain(volume, duck), ctx); },
    reward() { if (!ctx || !master) return; (scape === "quiet" ? bell : scape === "ocean" ? gullCall : birdCall)(ctx, master); },
    stop() { previewTimers.forEach((t) => window.clearTimeout(t)); previewTimers = []; voice?.stop(); voice = null; },
    preview(s, v) {
      api.stop(); api.setVolume(v); level = 0.9; swell = null; play(s);
      previewTimers = [
        window.setTimeout(() => api.set(0.2, null), 600),
        window.setTimeout(() => api.reward(), 4200),
        window.setTimeout(() => api.stop(), 8000),
      ];
    },
  };
  return api;
}
