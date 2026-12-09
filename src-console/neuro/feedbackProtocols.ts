/**
 * N3: Feedback mode (Neurofeedback and Biofeedback merged). The Start card's Feedback tile has
 * "Follow: Brain / Heart / Breath"; each source has its own protocol picker.
 *
 * The catalogue is muse-adopt's port of the athena protocols (adopt/neuroProtocols.ts, Apache-2.0, see
 * third-party/neuro/NOTICES.md): 7 brain protocols, and the 5 heart protocols split by what you follow.
 * Experimental ones are tagged. The two optical protocols (14, 15) are hidden: no Muse 2 signal for them.
 * The motion gate (13) is not a choice: it is the always-on switch in Session settings.
 */
import { loadKv, saveKv } from "../bridge";
import { PROTOCOL_BY_ID, ProtocolEngine, type BandPowers, type Channel, type NfFrame } from "./adopt/neuroProtocols";

export type Follow = "brain" | "heart" | "breath";
export const FOLLOWS: Array<{ id: Follow; title: string }> = [{ id: "brain", title: "Brain" }, { id: "heart", title: "Heart" }, { id: "breath", title: "Breath" }];

export type FeedbackProtocol = { id: string; follow: Follow; name: string; line: string; experimental: boolean };

export const FEEDBACK_PROTOCOLS: FeedbackProtocol[] = [
  { id: "alpha_theta", follow: "brain", name: "Alpha / theta", line: "Let theta rise past alpha: eyes closed, drifting, still awake.", experimental: false },
  { id: "faa", follow: "brain", name: "Frontal alpha asymmetry", line: "Balance between left and right front alpha.", experimental: false },
  { id: "beta_suppression", follow: "brain", name: "Beta calm", line: "Quiet frontal beta against your own baseline.", experimental: false },
  { id: "frontal_theta", follow: "brain", name: "Frontal theta", line: "Steady frontal theta while staying focused.", experimental: false },
  { id: "composite", follow: "brain", name: "Overall calm", line: "One 0–100 blend of relaxation, theta, FAA, beta calm and SMR.", experimental: false },
  { id: "smr", follow: "brain", name: "Low-beta calm", line: "Calm, ready focus (beta over the temples).", experimental: true },
  { id: "gamma_proxy", follow: "brain", name: "Frontal gamma", line: "Fast frontal activity. Off by default, jaw-gated.", experimental: true },
  { id: "hrv_coherence", follow: "heart", name: "HRV coherence", line: "How much of your heart rhythm sits in one slow wave.", experimental: false },
  { id: "stress_index", follow: "heart", name: "LF/HF balance", line: "Heart-rhythm balance, calm to activated.", experimental: true },
  { id: "recovery_score", follow: "heart", name: "Recovery tone", line: "Heart variability against your last few minutes.", experimental: true },
  { id: "resonance_pacer", follow: "breath", name: "Resonance pacer", line: "A breathing cue at your pace from Find my pace.", experimental: false },
  { id: "cardiac_coherence_ratio", follow: "breath", name: "Vagal share", line: "How much of your heart rhythm is the calming, breathing band.", experimental: false },
];

export const protocolsFor = (follow: Follow) => {
  const list = FEEDBACK_PROTOCOLS.filter((p) => p.follow === follow);
  return [...list.filter((p) => !p.experimental), ...list.filter((p) => p.experimental)];
};
export const feedbackProtocol = (id: string | null | undefined) => FEEDBACK_PROTOCOLS.find((p) => p.id === id) ?? null;

/** A goal's brain protocol until one is picked for it. */
export const GOAL_DEFAULT_METRIC: Record<string, string> = { settle: "composite", deep: "alpha_theta", focus: "frontal_theta", ideas: "alpha_theta" };

export type FeedbackPrefs = { follow: Follow; brain: Record<string, string>; heart: string; breath: string };
export const DEFAULT_FEEDBACK_PREFS: FeedbackPrefs = { follow: "brain", brain: {}, heart: "hrv_coherence", breath: "resonance_pacer" };
export const FEEDBACK_PREFS_KEY = "neuro.feedback";
/**
 * F1 (Muse 2): "1" asks muse.rs to start the stream with the AUX preset (p20) instead of the PPG one (p50).
 * Set only while Feedback follows Brain; PPG wins everywhere else. Needs a headset check.
 */
export const MUSE_STREAM_AUX_KEY = "muse.stream_aux";
export const setMuseStreamAux = (on: boolean) => { void saveKv(MUSE_STREAM_AUX_KEY, on ? "1" : "0").catch(() => undefined); };

/**
 * Saved Feedback choices, read gracefully. Older values: the N2 Start card kept "neuro" (now Follow: Brain) and
 * "bio" (now Heart), and Biofeedback's modes were heart / breath / body (body is now Heart; its old sessions stay
 * readable as they were). Anything unknown falls back to the defaults.
 */
export function migrateFeedbackPrefs(raw: unknown): FeedbackPrefs {
  const base = { ...DEFAULT_FEEDBACK_PREFS, brain: {} as Record<string, string> };
  if (raw == null) return base;
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { v = raw; } }
  if (typeof v === "string") {
    const legacy: Record<string, Follow> = { neuro: "brain", neurofeedback: "brain", bio: "heart", biofeedback: "heart", heart: "heart", breath: "breath", body: "heart", resonance: "breath" };
    return { ...base, follow: legacy[v] ?? base.follow };
  }
  if (!v || typeof v !== "object") return base;
  const o = v as Record<string, unknown>;
  const followMap: Record<string, Follow> = { brain: "brain", heart: "heart", breath: "breath", neuro: "brain", bio: "heart", body: "heart" };
  const pick = (id: unknown, follow: Follow, fallback: string) => (typeof id === "string" && feedbackProtocol(id)?.follow === follow ? id : fallback);
  const brain = o.brain && typeof o.brain === "object" ? Object.fromEntries(Object.entries(o.brain as Record<string, unknown>).filter(([, id]) => typeof id === "string" && feedbackProtocol(id)?.follow === "brain")) as Record<string, string> : {};
  return { follow: typeof o.follow === "string" ? followMap[o.follow] ?? base.follow : base.follow, brain, heart: pick(o.heart, "heart", base.heart), breath: pick(o.breath, "breath", base.breath) };
}

let prefsMemo: FeedbackPrefs | null = null;
export async function loadFeedbackPrefs(): Promise<FeedbackPrefs> {
  if (prefsMemo) return prefsMemo;
  try { prefsMemo = migrateFeedbackPrefs(await loadKv(FEEDBACK_PREFS_KEY)); } catch { prefsMemo = migrateFeedbackPrefs(null); }
  return prefsMemo;
}
export function saveFeedbackPrefs(p: FeedbackPrefs) { prefsMemo = p; void saveKv(FEEDBACK_PREFS_KEY, JSON.stringify(p)).catch(() => undefined); }
/** Tests only. */
export function resetFeedbackPrefs() { prefsMemo = null; }
export const peekFeedbackPrefs = () => prefsMemo;

/** The brain protocol for a goal: the one picked for it, else the goal's default. */
export const brainMetricFor = (prefs: FeedbackPrefs, goalId: string) => prefs.brain[goalId] ?? GOAL_DEFAULT_METRIC[goalId] ?? "composite";

// ---------------------------------------------------------------------------------------------- brain scoring

const CH: Channel[] = ["TP9", "AF7", "AF8", "TP10"];
type Rel = { delta: number; theta: number; alpha: number; beta: number; gamma: number; smr: number };

/** One engine tick's inputs from per-channel relative band powers, AUX when live, and the gates. */
export function nfFrame(tSec: number, perChannel: Partial<Record<Channel, Rel>>, gates: { moved: boolean; blink: boolean; jaw: boolean }): NfFrame {
  const bands: Partial<Record<Channel, BandPowers>> = {};
  for (const c of [...CH, "AUX" as Channel]) { const b = perChannel[c]; if (b) bands[c] = { delta: b.delta, theta: b.theta, alpha: b.alpha, beta: b.beta, gamma: b.gamma, smr: b.smr }; }
  const front = ["AF7", "AF8"].map((c) => perChannel[c as Channel]).filter((b): b is Rel => !!b);
  const mean = (k: keyof Rel) => (front.length ? front.reduce((s, b) => s + b[k], 0) / front.length : NaN);
  const alpha = mean("alpha"), beta = mean("beta");
  return {
    tSec, bands,
    eeg: { relaxation: beta > 0 ? alpha / beta : undefined, stress: alpha > 0 ? beta / alpha : undefined },
    motionArtifact: gates.moved, artifact: { blink: gates.blink, jaw: gates.jaw },
  };
}

/**
 * One brain protocol's score (0–1, higher is the trained direction) and reward. The baseline stages feed it;
 * at the end of the baseline its z-score baselines freeze and its reward threshold starts at the baseline mean
 * (AdaptiveThreshold's rule, 5 % on the hard side). In training the session's own 30 s schedule moves it.
 */
export class BrainMetric {
  readonly id: string;
  private engine: ProtocolEngine;
  private baseline: number[] = [];
  private scores: number[] = [];
  threshold: number | null = null;
  constructor(id: string) {
    this.id = feedbackProtocol(id)?.follow === "brain" ? id : "composite";
    this.engine = new ProtocolEngine([this.id]);
  }
  get name() { return feedbackProtocol(this.id)?.name ?? this.id; }
  /** The score this tick (null while warming up). */
  update(frame: NfFrame): { value: number | null; score: number | null } {
    const out = this.engine.update(frame);
    if (this.id === "composite") return { value: out.composite, score: out.composite == null ? null : out.composite / 100 };
    const r = out.readings[this.id];
    return { value: r?.value ?? null, score: r?.score ?? null };
  }
  addBaseline(score: number | null) { if (score != null && Number.isFinite(score)) this.baseline.push(score); }
  /** End of the baseline: freeze and set the starting threshold. */
  finishBaseline() {
    this.engine.freezeBaselines();
    const spec = { min: 0.05, max: 0.95, step: 0.01, default: 0.5 };
    // AdaptiveThreshold's baseline rule: the baseline mean, 5 % on the hard side.
    // The scorers' own baselines settle during the first ticks, so only the later half of the baseline counts.
    const settled = this.baseline.slice(Math.floor(this.baseline.length / 2));
    const mean = settled.length ? settled.reduce((a, b) => a + b, 0) / settled.length : spec.default;
    this.threshold = Math.min(spec.max, Math.max(spec.min, mean * 0.95));
  }
  /** Reward when the score beats the threshold, scaled by the session's reinforcement schedule. */
  rewarded(score: number | null, scale: number): boolean {
    if (score == null || this.threshold == null) return false;
    this.scores.push(score);
    return score > Math.min(0.98, this.threshold * scale);
  }
  get baselineTicks() { return this.baseline.length; }
  get meanScore() { return this.scores.length ? this.scores.reduce((a, b) => a + b, 0) / this.scores.length : null; }
}

export const metricIsExperimental = (id: string) => !!feedbackProtocol(id)?.experimental;
export const adoptStatus = (id: string) => PROTOCOL_BY_ID[id]?.status ?? null;
