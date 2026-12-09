/**
 * N3: the Feedback soundscape, Muse-app style, for every Follow source (Brain, Heart, Breath).
 *
 * An active mind (low calm score) makes the rain or wind rise; as the score calms it fades smoothly, never in a
 * jump: a fast rise and a slow, 6 s release (the muse-adopt `mindscapeSound.ts` smoother idea, plain Web Audio,
 * no Tone.js). A few seconds held in the target brings an occasional bird. A jaw clench (or motion) ducks the
 * sound and holds the level, and nothing is counted while it lasts.
 *
 * EVERY LEVEL HERE IS A GUESS: none of it has been listened to yet. Change them in FEEDBACK_SOUND only.
 */
export const FEEDBACK_SOUND = {
  /** Master ceiling: the volume slider's 100 % is this gain (about −6 dB). */
  masterCap: 0.5,
  /** Seconds for the rain to rise when the mind is active, and to fall away as it calms. */
  riseS: 1.2,
  releaseS: 6,
  /** Seconds in the target before a bird, and the shortest gap between two birds. */
  calmSustainS: 4,
  birdGapS: 12,
  /** While held (jaw, motion): the sound drops to this share, fast, and comes back slowly. */
  duck: 0.3,
  duckS: 0.15,
  unduckS: 1.5,
  /** The rain never quite stops, and never goes fully loud. */
  minLevel: 0.08,
  maxLevel: 0.95,
} as const;

export type FeedbackSoundState = {
  /** 0 (quiet) – 1 (heavy rain / wind). */
  level: number;
  /** Volume multiplier for ducking, 0–1. */
  duck: number;
  /** Seconds in a row in the target (resets on leaving it or a hold). */
  calmRun: number;
  sinceBird: number;
  birds: number;
  /** Seconds counted in the target this session. */
  calmS: number;
};

export const initFeedbackSound = (): FeedbackSoundState => ({ level: 0.6, duck: 1, calmRun: 0, sinceBird: FEEDBACK_SOUND.birdGapS, birds: 0, calmS: 0 });

const ease = (from: number, to: number, dtS: number, tauS: number) => from + (to - from) * (1 - Math.exp(-dtS / Math.max(1e-3, tauS)));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Rain level for a calm score (0–1): an active mind is loud, a calm one quiet. */
export const levelFor = (calm: number) => clamp(1 - calm, FEEDBACK_SOUND.minLevel, FEEDBACK_SOUND.maxLevel);

/**
 * One step. `calm` is the followed score, 0–1 (null while warming up or with no signal: the level holds);
 * `inTarget` says this step earned a reward; `held` is the artifact/motion hold (duck, hold, count nothing).
 */
export function stepFeedbackSound(s: FeedbackSoundState, input: { calm: number | null; inTarget: boolean; held: boolean; dtS: number }): { state: FeedbackSoundState; bird: boolean } {
  const dt = clamp(input.dtS, 0, 2);
  const n: FeedbackSoundState = { ...s, sinceBird: s.sinceBird + dt };
  if (input.held) {
    n.duck = ease(s.duck, FEEDBACK_SOUND.duck, dt, FEEDBACK_SOUND.duckS);
    n.calmRun = 0;
    return { state: n, bird: false };
  }
  n.duck = ease(s.duck, 1, dt, FEEDBACK_SOUND.unduckS);
  if (input.calm == null || !Number.isFinite(input.calm)) return { state: n, bird: false };
  const target = levelFor(input.calm);
  n.level = ease(s.level, target, dt, target > s.level ? FEEDBACK_SOUND.riseS : FEEDBACK_SOUND.releaseS);
  if (!input.inTarget) { n.calmRun = 0; return { state: n, bird: false }; }
  n.calmS = s.calmS + dt;
  n.calmRun = s.calmRun + dt;
  if (n.calmRun >= FEEDBACK_SOUND.calmSustainS && n.sinceBird >= FEEDBACK_SOUND.birdGapS) {
    n.birds = s.birds + 1; n.sinceBird = 0;
    return { state: n, bird: true };
  }
  return { state: n, bird: false };
}

/** The master gain for a slider volume (0–1) and a duck, always under the cap. */
export const masterGain = (volume: number, duck = 1, on = true) => (on ? clamp(volume, 0, 1) * clamp(duck, 0, 1) * FEEDBACK_SOUND.masterCap : 0);
