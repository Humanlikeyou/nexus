/**
 * The fifteen neurofeedback / biofeedback protocols of writer-in-fancy-pants/meditations, as data
 * (for the Neuro start card) plus stateful scorers (for the live flow), and its adaptive-threshold
 * training loop.
 *
 * LANDS IN: src/lib/neurofeedback/protocols.ts (definitions + scorers, next to scoring.ts and
 * actuators.ts), consumed by the N2 start card (catalog) and the N3 live flow bar
 * (ProtocolEngine + AdaptiveThreshold). Phase: catalog in N3, tuning UI in N3, results in N4/N5.
 *
 * Derived from meditations (https://github.com/writer-in-fancy-pants/meditations, Apache-2.0),
 * `athena/neurofeedback.py` (the fifteen protocols: thresholds, smoothing constants, weights,
 * hysteresis) and `athena/modes/at.js` (baseline -> threshold, adaptive-threshold blocks, speed
 * presets) at commit 508f729. Rewritten in TypeScript; constants kept, three things changed on
 * purpose:
 *   1. The repo's alpha/theta state machine can never leave "transition" (its branches test
 *      `state == "alpha"` / `"theta"` only), so it is fixed here (see `AlphaThetaScorer`, tested).
 *   2. The repo's task text for each protocol makes clinical claims (anxiety, depression,
 *      Parkinson's). None is copied; the `task` strings below are our own and make no claims.
 *   3. Each definition carries `status` and `caveat` so the UI can hide what is not sound
 *      (see PLAN.md): SMR is approximated from beta on a headset with no central electrodes,
 *      gamma on a Muse is mostly muscle, and the two fNIRS protocols need optical channels whose
 *      meaning is undocumented.
 * See src-tauri/resources/third-party/neuro/NOTICES.md.
 */

export type Band = "delta" | "theta" | "alpha" | "beta" | "gamma" | "smr";
export type Channel = "TP9" | "AF7" | "AF8" | "TP10" | "AUX";
export type BandPowers = Partial<Record<Band, number>>;

/** One tick of already-computed inputs (the app computes bands at ~4 Hz; HRV windows slower). */
export interface NfFrame {
  tSec: number;
  bands: Partial<Record<Channel, BandPowers>>;
  /** Precomputed scores from the EEG pipeline (uV^2): `relaxation` 0-2 typical, `stress` = beta/alpha-style ratio. */
  eeg?: { relaxation?: number; stress?: number };
  hrv?: { rmssdMs?: number; lfMs2?: number; hfMs2?: number };
  /** True while the head is moving (gyro) - from recordings_dsp::head_movement or biosense::stillness. */
  motionArtifact?: boolean;
  /** From artifactDetect.ts: blink/jaw flags for the current second. */
  artifact?: { blink?: boolean; jaw?: boolean };
  /** Athena optical-derived values, if a source ever exists (see protocols 14-15). */
  optical?: { nirMean?: number; asymmetry?: number };
}

export type ProtocolFamily = "neurofeedback" | "biofeedback" | "gating" | "optical";
/** ready: sound enough to ship; experimental: ship behind a label; blocked: do not ship yet. */
export type ProtocolStatus = "ready" | "experimental" | "blocked";
export type Need = "eeg" | "aux" | "ppg-hrv" | "motion" | "athena-optical";

export interface ThresholdSpec {
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface ProtocolDef {
  /** 1-15, the repo's numbering. */
  n: number;
  id: string;
  family: ProtocolFamily;
  /** Which of N2's start-card tiles it belongs under. */
  tile: "neurofeedback" | "biofeedback" | "none";
  name: string;
  /** One line for a card. */
  summary: string;
  /** Our own words for the person training. No clinical claims. */
  task: string;
  /** What "better" means for the trained metric. */
  direction: "up" | "down" | "state" | "none";
  needs: Need[];
  channels: Channel[];
  bands: Band[];
  /** EMA smoothing alpha used by the original (null = none). */
  smoothing: number | null;
  /** Ticks of baseline before z-scored scores are emitted (original `warmup_samples`). */
  warmupTicks: number | null;
  threshold: ThresholdSpec | null;
  status: ProtocolStatus;
  caveat?: string;
  source: { file: string; license: "Apache-2.0" };
}

const SRC_PY = { file: "athena/neurofeedback.py", license: "Apache-2.0" } as const;

export const PROTOCOLS: ProtocolDef[] = [
  {
    n: 1, id: "alpha_theta", family: "neurofeedback", tile: "neurofeedback",
    name: "Alpha / theta", summary: "Let theta rise past alpha: eyes closed, drifting, still awake.",
    task: "Eyes closed. Let your attention soften and drift without falling asleep.",
    direction: "up", needs: ["eeg"], channels: ["TP9", "AF7", "AF8", "TP10"], bands: ["theta", "alpha"],
    smoothing: 0.15, warmupTicks: null, threshold: { min: 0.2, max: 3.0, step: 0.05, default: 1.0 },
    status: "ready", caveat: "Drowsiness also raises theta; pair with the motion/blink gate.", source: SRC_PY,
  },
  {
    n: 2, id: "smr", family: "neurofeedback", tile: "neurofeedback",
    name: "SMR (12-15 Hz)", summary: "Calm, ready focus.",
    task: "Sit still and keep a relaxed, ready attention on one thing.",
    direction: "up", needs: ["eeg", "aux"], channels: ["TP9", "TP10", "AUX"], bands: ["smr", "beta"],
    smoothing: 0.2, warmupTicks: 30, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "experimental",
    caveat: "SMR lives over sensorimotor cortex (C3/C4); a Muse has no central electrode. The original approximates it with beta from temporal/AUX channels, which is not SMR. Show as 'low-beta calm', not 'SMR', unless an electrode is placed at C3/C4 on the AUX input.",
    source: SRC_PY,
  },
  {
    n: 3, id: "faa", family: "neurofeedback", tile: "neurofeedback",
    name: "Frontal alpha asymmetry", summary: "Balance between left and right front alpha.",
    task: "Notice how your attention leans; keep breathing easy and let the bar settle.",
    direction: "up", needs: ["eeg"], channels: ["AF7", "AF8"], bands: ["alpha"],
    smoothing: 0.1, warmupTicks: null, threshold: { min: -1, max: 1, step: 0.05, default: 0 },
    status: "ready",
    caveat: "Alpha asymmetry is a trait-like, noisy measure, and blink/jaw artifact lands on exactly these two channels. Never present it as an emotion reading.",
    source: SRC_PY,
  },
  {
    n: 4, id: "beta_suppression", family: "neurofeedback", tile: "neurofeedback",
    name: "Beta calm", summary: "Quiet frontal beta against your own baseline.",
    task: "Keep your face and jaw loose and let thinking get quieter.",
    direction: "up", needs: ["eeg"], channels: ["AF7", "AF8"], bands: ["beta"],
    smoothing: 0.2, warmupTicks: 40, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "ready", caveat: "Frontal beta on a Muse includes forehead and jaw muscle; gate on the jaw flag.", source: SRC_PY,
  },
  {
    n: 5, id: "gamma_proxy", family: "neurofeedback", tile: "neurofeedback",
    name: "Frontal gamma", summary: "Smoothed 30-44 Hz power at the front.",
    task: "Hold a mental task such as counting backwards in sevens.",
    direction: "up", needs: ["eeg"], channels: ["AF7", "AF8"], bands: ["gamma"],
    smoothing: 0.15, warmupTicks: null, threshold: { min: 0, max: 0.001, step: 0.00001, default: 0.0001 },
    status: "experimental",
    caveat: "On a dry-electrode headband 30-44 Hz is dominated by facial muscle. Rewarding it rewards clenching. Keep off by default; if offered, gate hard on the jaw flag.",
    source: SRC_PY,
  },
  {
    n: 6, id: "frontal_theta", family: "neurofeedback", tile: "neurofeedback",
    name: "Frontal theta", summary: "Steady frontal theta while staying focused.",
    task: "Stay with one thing - breath, a word, a visual - and keep it going.",
    direction: "up", needs: ["eeg"], channels: ["AF7", "AF8"], bands: ["theta"],
    smoothing: 0.15, warmupTicks: 30, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "ready", caveat: "Eye movement and blinks leak into frontal theta; gate on the blink flag.", source: SRC_PY,
  },
  {
    n: 7, id: "composite", family: "neurofeedback", tile: "neurofeedback",
    name: "Overall calm", summary: "One 0-100 blend of relaxation, theta, FAA, beta calm and SMR.",
    task: "Settle. The bar follows the whole picture, not one band.",
    direction: "up", needs: ["eeg"], channels: ["AF7", "AF8", "TP9", "TP10"], bands: ["alpha", "theta", "beta"],
    smoothing: null, warmupTicks: null, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "ready", caveat: "Weights (0.30/0.20/0.15/0.20/0.15) are the repo author's choice, not fitted to anything. Our own existing calm score should stay the headline; use this as a second view.", source: SRC_PY,
  },
  {
    n: 8, id: "hrv_coherence", family: "biofeedback", tile: "biofeedback",
    name: "HRV coherence", summary: "How much of your heart-rate rhythm is in the slow band.",
    task: "Breathe with the pacer and let the rhythm of your heartbeat even out.",
    direction: "up", needs: ["ppg-hrv"], channels: [], bands: [],
    smoothing: 0.1, warmupTicks: null, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "ready",
    caveat: "LF/(LF+HF) is not the HeartMath coherence ratio. Prefer biosense::coherence (peak-power ratio) for the gauge; keep this for parity with the repo.", source: SRC_PY,
  },
  {
    n: 9, id: "resonance_pacer", family: "biofeedback", tile: "biofeedback",
    name: "Resonance pacer", summary: "A breathing cue at your own pace (5.5/min default).",
    task: "Breathe in as the circle grows, out as it shrinks.",
    direction: "none", needs: [], channels: [], bands: [],
    smoothing: null, warmupTicks: null, threshold: null,
    status: "ready", caveat: "Use the pace from the strap's Find my pace result when there is one; 5.5 is only the fallback.", source: SRC_PY,
  },
  {
    n: 10, id: "stress_index", family: "biofeedback", tile: "biofeedback",
    name: "Stress index", summary: "LF/HF balance, 0 calm to 1 activated.",
    task: "Watch it over minutes, not seconds.",
    direction: "down", needs: ["ppg-hrv"], channels: [], bands: [],
    smoothing: 0.12, warmupTicks: null, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "experimental", caveat: "LF/HF as 'sympathovagal balance' is contested and breathing-rate dependent. Label it 'LF/HF', not 'stress'. The EEG fallback (beta/alpha) is a different quantity under the same name.", source: SRC_PY,
  },
  {
    n: 11, id: "recovery_score", family: "biofeedback", tile: "biofeedback",
    name: "Recovery tone", summary: "RMSSD against your own recent range, 0-100.",
    task: "Rest and let your heart rate variability climb.",
    direction: "up", needs: ["ppg-hrv"], channels: [], bands: [],
    smoothing: 0.2, warmupTicks: null, threshold: { min: 0, max: 100, step: 1, default: 50 },
    status: "experimental", caveat: "Min-max over the last 20 readings is relative to the last few minutes only. The strap's own recovery score (days of baseline) is the right headline; this is an in-session meter.", source: SRC_PY,
  },
  {
    n: 12, id: "cardiac_coherence_ratio", family: "biofeedback", tile: "biofeedback",
    name: "Vagal share", summary: "HF / (LF + HF) of heart-rate variability.",
    task: "Slow, easy breathing.",
    direction: "up", needs: ["ppg-hrv"], channels: [], bands: [],
    smoothing: 0.1, warmupTicks: null, threshold: { min: 0, max: 1, step: 0.01, default: 0.5 },
    status: "ready", caveat: "HF is under-read above ~15 breaths/min (see biosense.rs known limit). Fine for slow-breathing sessions.", source: SRC_PY,
  },
  {
    n: 13, id: "motion_gate", family: "gating", tile: "none",
    name: "Motion gate", summary: "Pause feedback while the head moves.",
    task: "Hold still.",
    direction: "none", needs: ["motion"], channels: [], bands: [],
    smoothing: null, warmupTicks: null, threshold: null,
    status: "ready", caveat: "Extended here to also gate on the blink/jaw flags from artifactDetect.ts.", source: SRC_PY,
  },
  {
    n: 14, id: "frontal_oxygenation", family: "optical", tile: "none",
    name: "Frontal oxygenation trend", summary: "Slow trend of a near-infrared channel.",
    task: "-",
    direction: "up", needs: ["athena-optical"], channels: [], bands: [],
    smoothing: 0.05, warmupTicks: null, threshold: null,
    status: "blocked", caveat: "muse-rs documents that Athena optical channels beyond ambient/infrared/red have no documented meaning. Nothing here is a validated HbO measure. Do not ship.", source: SRC_PY,
  },
  {
    n: 15, id: "optical_asymmetry", family: "optical", tile: "none",
    name: "Optical asymmetry", summary: "Left-right difference of the same optical channels.",
    task: "-",
    direction: "none", needs: ["athena-optical"], channels: [], bands: [],
    smoothing: null, warmupTicks: null, threshold: null,
    status: "blocked", caveat: "Same as 14.", source: SRC_PY,
  },
];

export const PROTOCOL_BY_ID: Record<string, ProtocolDef> = Object.fromEntries(PROTOCOLS.map((p) => [p.id, p]));

// ------------------------------------------------------------------ small helpers

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Clamp-normalise into [0,1]. */
export const norm = (v: number, lo: number, hi: number): number => (hi === lo ? 0 : Math.max(0, Math.min(1, (v - lo) / (hi - lo))));
/** EMA that tolerates NaN/undefined on either side. */
export function ema(prev: number | null, next: number | null | undefined, alpha: number): number | null {
  if (!isNum(next)) return prev;
  return prev === null ? next : alpha * next + (1 - alpha) * prev;
}

/** EMA that holds its value on gated ticks: a clench or head turn must not move the meter or the baseline. */
const emaG = (prev: number | null, next: number | null | undefined, alpha: number, f: NfFrame): number | null => (gate(f) ? prev : ema(prev, next, alpha));

/** Welford running mean/std, as the original `BaselineTracker`. */
export class BaselineTracker {
  private n = 0;
  private mean = 0;
  private m2 = 0;
  constructor(private readonly warmup: number) {}
  update(x: number | null | undefined): void {
    if (!isNum(x)) return;
    this.n += 1;
    const d = x - this.mean;
    this.mean += d / this.n;
    this.m2 += d * (x - this.mean);
  }
  get ready(): boolean {
    return this.n >= this.warmup;
  }
  get count(): number {
    return this.n;
  }
  z(x: number): number {
    const sd = this.n > 1 ? Math.sqrt(this.m2 / this.n) : 1;
    // N3: an sd floor of 5 % of the mean, so a near-constant baseline (a still, clean calibration) cannot
    // saturate every later score at 0 or 1. The original's 1e-12 floor did exactly that.
    return (x - this.mean) / Math.max(sd, Math.abs(this.mean) * 0.05, 1e-12);
  }
}

function meanOver(frame: NfFrame, chans: Channel[], band: Band, fallback?: Band): number | null {
  const v: number[] = [];
  for (const c of chans) {
    const b = frame.bands[c];
    const x = b?.[band] ?? (fallback ? b?.[fallback] : undefined);
    if (isNum(x)) v.push(x);
  }
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

// ------------------------------------------------------------------ scorers

export interface Reading {
  id: string;
  /** The protocol's primary number, in its own units (null until it has enough data). */
  value: number | null;
  /** 0-1 for bars (null while warming up). */
  score: number | null;
  state?: string;
  /** True when artifact/motion gating says this tick should not count as training. */
  gated: boolean;
  /** True when the value is an approximation of what the protocol's name says (see caveat). */
  approximate?: boolean;
}

export interface Scorer {
  readonly def: ProtocolDef;
  update(frame: NfFrame): Reading;
  /** Stop learning the baseline (call when calibration ends). The original keeps learning for the whole session, which slowly normalises progress away. */
  freeze?(): void;
}

const ALL4: Channel[] = ["TP9", "AF7", "AF8", "TP10"];
const FRONT: Channel[] = ["AF7", "AF8"];

/** Protocol 1. theta/alpha with a hysteretic alpha | transition | theta state - FIXED: the original
 *  could never leave "transition" because its first two branches required the state to be alpha/theta. */
export class AlphaThetaScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.alpha_theta;
  static readonly THRESHOLD = 1.0;
  static readonly HYST = 0.1;
  private state: "alpha" | "transition" | "theta" = "alpha";
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const th = meanOver(f, ALL4, "theta");
    const al = meanOver(f, ALL4, "alpha");
    const ratio = th !== null && al !== null && al > 0 ? th / al : null;
    this.e = emaG(this.e, ratio, 0.15, f);
    if (this.e === null) return { id: "alpha_theta", value: null, score: null, state: "unknown", gated: gate(f) };
    const hi = AlphaThetaScorer.THRESHOLD + AlphaThetaScorer.HYST;
    const lo = AlphaThetaScorer.THRESHOLD - AlphaThetaScorer.HYST;
    if (this.e > hi) this.state = "theta";
    else if (this.e < lo) this.state = "alpha";
    else this.state = "transition";
    return { id: "alpha_theta", value: this.e, score: norm(this.e, 0.2, 3.0), state: this.state, gated: gate(f) };
  }
}

class ZScorer implements Scorer {
  private base: BaselineTracker;
  private frozen = false;
  freeze(): void {
    this.frozen = true;
  }
  private e: number | null = null;
  constructor(
    readonly def: ProtocolDef,
    private readonly pick: (f: NfFrame) => number | null,
    private readonly alpha: number,
    private readonly invert = false,
    private readonly approximate = false,
  ) {
    this.base = new BaselineTracker(def.warmupTicks ?? 30);
  }
  update(f: NfFrame): Reading {
    const raw = this.pick(f);
    this.e = emaG(this.e, raw, this.alpha, f);
    // the original updates the baseline with the RAW value on every tick, including noisy ones;
    // we skip gated ticks so a jaw clench cannot teach the baseline what "calm" is
    if (!gate(f) && !this.frozen) this.base.update(raw);
    if (!this.base.ready || this.e === null) return { id: this.def.id, value: this.e, score: null, gated: gate(f), approximate: this.approximate || undefined };
    const z = this.base.z(this.e);
    return { id: this.def.id, value: this.e, score: norm(this.invert ? -z : z, -2, 2), gated: gate(f), approximate: this.approximate || undefined };
  }
}

export const makeSmr = (): Scorer =>
  new ZScorer(PROTOCOL_BY_ID.smr, (f) => meanOver(f, ["AUX", "TP9", "TP10"], "smr", "beta"), 0.2, false, true);
export const makeFrontalTheta = (): Scorer => new ZScorer(PROTOCOL_BY_ID.frontal_theta, (f) => meanOver(f, FRONT, "theta"), 0.15);
export const makeBetaSuppression = (): Scorer => new ZScorer(PROTOCOL_BY_ID.beta_suppression, (f) => meanOver(f, FRONT, "beta"), 0.2, true);

/** Protocol 3. FAA = ln(AF8 alpha) - ln(AF7 alpha), EMA 0.1, valence at +-0.15. */
export class FaaScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.faa;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const l = f.bands.AF7?.alpha;
    const r = f.bands.AF8?.alpha;
    const raw = isNum(l) && isNum(r) && l > 0 && r > 0 ? Math.log(r) - Math.log(l) : null;
    this.e = emaG(this.e, raw, 0.1, f);
    if (this.e === null) return { id: "faa", value: null, score: null, state: "neutral", gated: gate(f) };
    const state = this.e > 0.15 ? "positive" : this.e < -0.15 ? "negative" : "neutral";
    return { id: "faa", value: this.e, score: norm(this.e, -1, 1), state, gated: gate(f) };
  }
}

/** Protocol 5. Smoothed frontal gamma, unnormalised. */
export class GammaScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.gamma_proxy;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    this.e = emaG(this.e, meanOver(f, FRONT, "gamma"), 0.15, f);
    return { id: "gamma_proxy", value: this.e, score: this.e === null ? null : norm(this.e, 0, 0.001), gated: gate(f) || !!f.artifact?.jaw };
  }
}

/** Protocol 7. Weighted blend, weights renormalised over what is available. */
export function compositeScore(parts: { relaxation: number | null; theta: number | null; faa: number | null; betaCalm: number | null; smr: number | null }): number | null {
  const comps: [number, number | null][] = [
    [0.3, parts.relaxation],
    [0.2, parts.theta],
    [0.15, parts.faa],
    [0.2, parts.betaCalm],
    [0.15, parts.smr],
  ];
  let tw = 0;
  let tv = 0;
  for (const [w, v] of comps) {
    if (isNum(v)) {
      tw += w;
      tv += w * v;
    }
  }
  return tw < 1e-6 ? null : Math.round((tv / tw) * 1000) / 10; // 0-100, one decimal
}

/** Protocol 8. LF/(LF+HF) smoothed 0.1, falling back to RMSSD 10-80 ms; high > 0.65, medium > 0.40. */
export class HrvCoherenceScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.hrv_coherence;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const { lfMs2: lf, hfMs2: hf, rmssdMs } = f.hrv ?? {};
    let raw: number | null = null;
    if (isNum(lf) && isNum(hf)) raw = lf / (lf + hf + 1e-12);
    else if (isNum(rmssdMs)) raw = norm(rmssdMs, 10, 80);
    this.e = ema(this.e, raw, 0.1);
    if (this.e === null) return { id: "hrv_coherence", value: null, score: null, state: "unknown", gated: false };
    return { id: "hrv_coherence", value: this.e, score: this.e, state: this.e > 0.65 ? "high" : this.e > 0.4 ? "medium" : "low", gated: false };
  }
}

/** Protocol 9. A sinusoidal cue: positive half = inhale. Driven by elapsed time, not wall clock, so it is testable. */
export class ResonancePacer {
  constructor(public bpm = 5.5) {}
  phase(elapsedSec: number): { label: "inhale" | "exhale"; value: number; cycleSec: number } {
    const cycle = 60 / this.bpm;
    const value = Math.sin((2 * Math.PI * elapsedSec) / cycle);
    return { label: value >= 0 ? "inhale" : "exhale", value, cycleSec: cycle };
  }
}

/** Protocol 10. LF/HF 0.5-4 mapped to 0-1 (EMA 0.12); levels < 0.35 low, < 0.65 moderate. EEG fallback beta/alpha 0.5-5. */
export class StressScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.stress_index;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const { lfMs2: lf, hfMs2: hf } = f.hrv ?? {};
    let raw: number | null = null;
    if (isNum(lf) && isNum(hf) && hf > 1e-9) raw = norm(lf / hf, 0.5, 4);
    else if (isNum(f.eeg?.stress)) raw = norm(f.eeg!.stress as number, 0.5, 5);
    this.e = ema(this.e, raw, 0.12);
    if (this.e === null) return { id: "stress_index", value: null, score: null, state: "unknown", gated: false };
    return { id: "stress_index", value: this.e, score: this.e, state: this.e < 0.35 ? "low" : this.e < 0.65 ? "moderate" : "high", gated: false };
  }
}

/** Protocol 11. RMSSD min-max over the last 20 readings, x100, EMA 0.2 (needs 3). */
export class RecoveryScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.recovery_score;
  private hist: number[] = [];
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const r = f.hrv?.rmssdMs;
    if (!isNum(r)) return { id: "recovery_score", value: this.e, score: this.e === null ? null : this.e / 100, gated: false };
    this.hist.push(r);
    if (this.hist.length > 20) this.hist.shift();
    if (this.hist.length < 3) return { id: "recovery_score", value: null, score: null, gated: false };
    const raw = norm(r, Math.min(...this.hist), Math.max(...this.hist)) * 100;
    this.e = ema(this.e, raw, 0.2);
    return { id: "recovery_score", value: this.e, score: (this.e ?? 0) / 100, gated: false };
  }
}

/** Protocol 12. HF / (LF + HF), EMA 0.1. */
export class VagalShareScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.cardiac_coherence_ratio;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    const { lfMs2: lf, hfMs2: hf } = f.hrv ?? {};
    this.e = ema(this.e, isNum(lf) && isNum(hf) ? hf / (lf + hf + 1e-12) : null, 0.1);
    return { id: "cardiac_coherence_ratio", value: this.e, score: this.e, gated: false };
  }
}

/** Protocol 13. Gate: true while the head moves or (our extension) a blink/jaw flag is up. */
export function gate(f: NfFrame): boolean {
  return !!f.motionArtifact || !!f.artifact?.jaw || !!f.artifact?.blink;
}

/** Protocols 14-15: passed through, flagged. Blocked in the catalog; kept so the catalog is complete. */
export class OpticalTrendScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.frontal_oxygenation;
  private e: number | null = null;
  update(f: NfFrame): Reading {
    this.e = ema(this.e, f.optical?.nirMean, 0.05);
    return { id: "frontal_oxygenation", value: this.e, score: null, gated: gate(f), approximate: true };
  }
}
export class OpticalAsymmetryScorer implements Scorer {
  readonly def = PROTOCOL_BY_ID.optical_asymmetry;
  update(f: NfFrame): Reading {
    const v = f.optical?.asymmetry;
    return { id: "optical_asymmetry", value: isNum(v) ? v : null, score: null, gated: gate(f), approximate: true };
  }
}

// ------------------------------------------------------------------ the engine

export interface EngineOutput {
  readings: Record<string, Reading>;
  /** Protocol 7, 0-100, from the other scorers. */
  composite: number | null;
  gated: boolean;
}

/** Runs the scorers you ask for. Composite needs relaxation (frame.eeg.relaxation 0-2), theta, FAA, beta calm and SMR scorers; it uses whichever it has. */
export class ProtocolEngine {
  private scorers = new Map<string, Scorer>();
  private theta = makeFrontalTheta();
  private faa = new FaaScorer();
  private beta = makeBetaSuppression();
  private smr = makeSmr();
  constructor(ids: string[]) {
    const factory: Record<string, () => Scorer | null> = {
      alpha_theta: () => new AlphaThetaScorer(),
      smr: () => this.smr,
      faa: () => this.faa,
      beta_suppression: () => this.beta,
      gamma_proxy: () => new GammaScorer(),
      frontal_theta: () => this.theta,
      composite: () => null, // computed below
      hrv_coherence: () => new HrvCoherenceScorer(),
      stress_index: () => new StressScorer(),
      recovery_score: () => new RecoveryScorer(),
      cardiac_coherence_ratio: () => new VagalShareScorer(),
      frontal_oxygenation: () => new OpticalTrendScorer(),
      optical_asymmetry: () => new OpticalAsymmetryScorer(),
    };
    for (const id of ids) {
      if (id === "resonance_pacer" || id === "motion_gate") continue; // not scorers
      if (!(id in factory)) throw new Error(`unknown protocol id: ${id}`);
      const s = factory[id]();
      if (s) this.scorers.set(id, s);
    }
    this.wantsComposite = ids.includes("composite");
  }
  private wantsComposite: boolean;

  /** End of calibration: freeze the z-score baselines of every scorer. */
  freezeBaselines(): void {
    for (const s of [this.theta, this.beta, this.smr, ...this.scorers.values()]) s.freeze?.();
  }

  update(f: NfFrame): EngineOutput {
    const readings: Record<string, Reading> = {};
    const seen = new Set<Scorer>();
    // composite's inputs must tick even when not requested on their own
    const all = new Map(this.scorers);
    if (this.wantsComposite) {
      all.set("frontal_theta", this.theta);
      all.set("faa", this.faa);
      all.set("beta_suppression", this.beta);
      all.set("smr", this.smr);
    }
    for (const [id, s] of all) {
      if (seen.has(s)) continue;
      seen.add(s);
      readings[id] = s.update(f);
    }
    let composite: number | null = null;
    if (this.wantsComposite) {
      const rel = f.eeg?.relaxation;
      composite = compositeScore({
        relaxation: isNum(rel) ? norm(rel, 0, 2) : null,
        theta: readings.frontal_theta?.score ?? null,
        faa: readings.faa?.score ?? null,
        betaCalm: readings.beta_suppression?.score ?? null,
        smr: readings.smr?.score ?? null,
      });
    }
    // requested-only view
    const requested: Record<string, Reading> = {};
    for (const id of this.scorers.keys()) requested[id] = readings[id];
    return { readings: requested, composite, gated: gate(f) };
  }
}

// ------------------------------------------------------------------ adaptive threshold (at.js)

export interface SpeedPreset {
  label: "Relaxed" | "Standard" | "Fast" | "Reactive";
  blockSecs: number;
  threshUpPct: number;
}
/** at.js SPEED_PRESETS: how long a block is, and how often the metric must beat the threshold to raise it. */
export const SPEED_PRESETS: SpeedPreset[] = [
  { label: "Relaxed", blockSecs: 60, threshUpPct: 0.6 },
  { label: "Standard", blockSecs: 10, threshUpPct: 0.75 },
  { label: "Fast", blockSecs: 5, threshUpPct: 0.9 },
  { label: "Reactive", blockSecs: 2, threshUpPct: 0.99 },
];
export const THRESH_DOWN_PCT = 0.4;
export const THRESH_STEP = 0.05;
export const BASELINE_SECS = 60;

/**
 * Reward threshold that follows the trainee. Baseline phase: mean of the metric becomes the start
 * threshold, 5 % on the hard side (x0.95 for "up", x1.05 for "down"). Training: per block of
 * `blockSecs`, if the metric beat the threshold more than `threshUpPct` of the time raise it by 5 %
 * of the range; if less than 40 % of the time lower it. Ticks gated by artifact do not count.
 */
export class AdaptiveThreshold {
  threshold: number;
  private baseline: number[] = [];
  private blockTicks = 0;
  private blockAbove = 0;
  private counted = 0;
  constructor(
    private readonly spec: ThresholdSpec,
    private readonly direction: "up" | "down" = "up",
    private readonly speed: SpeedPreset = SPEED_PRESETS[0],
    private readonly ticksPerSec = 4,
  ) {
    this.threshold = spec.default;
  }
  get baselineProgress(): number {
    return Math.min(1, this.baseline.length / (BASELINE_SECS * this.ticksPerSec));
  }
  /** Feed one baseline tick; returns true when the baseline is complete and the threshold set. */
  addBaseline(v: number, gated = false): boolean {
    if (!gated && isNum(v)) this.baseline.push(v);
    if (this.baseline.length < BASELINE_SECS * this.ticksPerSec) return false;
    const mean = this.baseline.reduce((a, b) => a + b, 0) / this.baseline.length;
    const factor = this.direction === "up" ? 0.95 : 1.05;
    this.threshold = Math.max(this.spec.min, Math.min(mean * factor, this.spec.max));
    return true;
  }
  /** Feed one training tick. Returns whether the metric beat the threshold ("reward") on this tick. */
  tick(v: number | null, gated = false): { reward: boolean; counted: boolean } {
    if (gated || !isNum(v)) return { reward: false, counted: false };
    const reward = this.direction === "up" ? v > this.threshold : v < this.threshold;
    this.blockTicks += 1;
    if (reward) this.blockAbove += 1;
    this.counted += 1;
    if (this.blockTicks >= this.speed.blockSecs * this.ticksPerSec) {
      const pct = this.blockAbove / this.blockTicks;
      const range = this.spec.max - this.spec.min;
      const step = THRESH_STEP * range;
      // "up": harder = higher threshold. "down": harder = lower threshold.
      if (pct > this.speed.threshUpPct) this.threshold += this.direction === "up" ? step : -step;
      if (pct < THRESH_DOWN_PCT) this.threshold += this.direction === "up" ? -step : step;
      this.threshold = Math.max(this.spec.min, Math.min(this.spec.max, this.threshold));
      this.blockTicks = 0;
      this.blockAbove = 0;
    }
    return { reward, counted: true };
  }
}
