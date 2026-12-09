/**
 * Neuro redesign N6: what the Mindscape world shows, from the live feedback (spec B1-mindscape.md, MVP). Pure.
 * The followed protocol's score (0–1) is the whole reward, so the world stays honest: calm = smooth, clear and
 * bright with the aurora up; busy = wind, ripples and fog. Following Heart / Breath, the breath rate sets the slow
 * sway and coherence how even it is. A held tick (contact, motion) dims gently; a jaw clench dims and ripples for
 * a moment; reduced motion slows everything and never flashes.
 */
export type SceneInput = {
  /** The followed score, 0–1; null while warming up (the world holds a neutral middle). */
  score: number | null;
  inTarget: boolean;
  /** Feedback is held (contact, motion, blink): nothing is rewarded. */
  held: boolean;
  jaw: boolean;
  follow: "brain" | "heart" | "breath";
  /** Breaths a minute (the pacer's or the measured one), heart rate, and HRV coherence (0–1), when known. */
  breathBpm: number | null;
  heartBpm: number | null;
  coherence: number | null;
  /** The session is paused: the world stands still. */
  paused: boolean;
  reducedMotion: boolean;
};

export type SceneParams = {
  /** Aurora brightness, 0–1. */
  aurora: number;
  /** 1 = clear air, 0 = thick fog. */
  clarity: number;
  /** Wind and ripples on the lake, 0–1. */
  wind: number;
  /** Overall light, 0–1. */
  light: number;
  /** Slow sway of the light and water: rate (Hz) and depth (0–1). */
  swayHz: number;
  swayDepth: number;
  /** Tide (the heart), Hz. */
  tideHz: number;
  /** Dimming, 0 (none) – 1 (dark). */
  dim: number;
  /** A brief ripple from a jaw clench, 0–1 (always 0 with reduced motion: no flashes). */
  ripple: number;
  /** Animation speed: 1, slower with reduced motion, 0 while paused. */
  timeScale: number;
};

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
/** Six breaths a minute: the resonance pace, used until a real rate is known. */
export const DEFAULT_SWAY_HZ = 0.1;

export function mapScene(i: SceneInput): SceneParams {
  const calm = ok(i.score) ? clamp(i.score) : 0.5;
  const aurora = clamp(calm ** 1.3 * (i.inTarget ? 1 : 0.8));
  const bodyFollow = i.follow !== "brain";
  const breath = ok(i.breathBpm) && i.breathBpm >= 3 && i.breathBpm <= 24 ? i.breathBpm / 60 : DEFAULT_SWAY_HZ;
  const coh = ok(i.coherence) ? clamp(i.coherence) : null;
  // A coherent rhythm smooths the water a little further; incoherence never adds wind on its own.
  const wind = clamp((1 - calm) * (bodyFollow && coh != null ? 1 - 0.5 * coh : 1));
  return {
    aurora,
    clarity: clamp(0.25 + 0.75 * calm),
    wind,
    light: clamp(0.35 + 0.65 * calm),
    swayHz: bodyFollow ? breath : 0.06,
    swayDepth: bodyFollow ? clamp(0.25 + 0.5 * (coh ?? 0.3)) : 0.15,
    tideHz: ok(i.heartBpm) && i.heartBpm >= 35 && i.heartBpm <= 200 ? i.heartBpm / 60 : 1,
    dim: i.jaw ? 0.45 : i.held ? 0.25 : 0,
    ripple: i.jaw && !i.reducedMotion ? 1 : 0,
    timeScale: i.paused ? 0 : i.reducedMotion ? 0.35 : 1,
  };
}

/**
 * Glides every parameter (spec: smooth over 2–4 s so eye and jaw movement can't make the world flicker). A clench
 * dims within half a second and the world comes back over two; with reduced motion nothing moves faster than 2 s.
 */
export class SceneSmoother {
  private cur: SceneParams | null = null;
  step(target: SceneParams, dtS: number, reducedMotion = false): SceneParams {
    if (!this.cur) return (this.cur = { ...target });
    const dt = Math.min(1, Math.max(0, dtS));
    const glide = (k: keyof SceneParams, tau: number) => { const a = this.cur![k], b = target[k]; this.cur![k] = a + (b - a) * (1 - Math.exp(-dt / Math.max(1e-3, tau))); };
    for (const k of ["aurora", "clarity", "wind", "light", "swayDepth"] as const) glide(k, 3);
    for (const k of ["swayHz", "tideHz"] as const) glide(k, 4);
    const fast = reducedMotion ? 2 : 0.4;
    glide("dim", target.dim > this.cur.dim ? fast : 2);
    glide("ripple", target.ripple > this.cur.ripple ? fast : 1.5);
    this.cur.timeScale = target.timeScale;
    return { ...this.cur };
  }
}

/** Two blinks close together pause the session: onsets 120–700 ms apart, then 2 s before another can count. */
export class DoubleBlink {
  private last = -Infinity;
  private quietUntil = -Infinity;
  blink(atMs: number): boolean {
    if (atMs < this.quietUntil) return false;
    const gap = atMs - this.last;
    if (gap >= 120 && gap <= 700) { this.last = -Infinity; this.quietUntil = atMs + 2000; return true; }
    this.last = atMs;
    return false;
  }
}
