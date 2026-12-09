/**
 * Blink, eye-movement and jaw-clench detection from the headband's own EEG, streaming, sample by
 * sample. Written by us from first principles; no code from any repository (neuroscope, which has the
 * same idea, has no licence, so it was not read beyond its README and its parameters are not used).
 *
 * LANDS IN: src/lib/neurofeedback/artifactDetect.ts. Phase: N3 (live flow bar shows a "clean /
 * noisy" dot and pauses reward on artifact), N4/N5 (per-session "clean time" and artifact counts in
 * Sessions and Progress), N6 (Mindscape ducks sound on a clench; a double-blink can pause it).
 *
 * What it relies on (all standard EEG practice, none of it validated on THIS headset yet - the
 * thresholds below are first guesses and need one calibration pass on a real recording):
 *  - A blink is a large, slow (1-8 Hz), same-polarity deflection on both frontal channels, 60-600 ms.
 *  - A horizontal eye movement is a large deflection of OPPOSITE polarity on the two frontal channels.
 *  - A jaw clench is broadband muscle activity: a surge of 20-45 Hz power on every channel,
 *    strongest at the temporal electrodes (TP9/TP10) and also present frontally.
 */

export type Ch = "AF7" | "AF8" | "TP9" | "TP10";

export interface ArtifactConfig {
  fs: number;
  blink: {
    /** Absolute floor, uV (after 0.5-8 Hz filtering). A hard blink on a Muse is roughly 100+ uV. */
    minAmpUv: number;
    /** Also at least this many robust sigmas of the recent frontal background. */
    sigmas: number;
    minMs: number;
    maxMs: number;
    refractoryMs: number;
    /** Share of the peak carried by the AF7-AF8 difference, |d| / (|m| + |d|), must be under this for a blink (else it is an eye movement). */
    maxAsymmetry: number;
  };
  jaw: {
    /** Absolute floor for the 20-45 Hz envelope (uV rms). */
    minRmsUv: number;
    /** On when the envelope exceeds baseline x onRatio for onMs; off below baseline x offRatio for offMs. */
    onRatio: number;
    offRatio: number;
    onMs: number;
    offMs: number;
    minClenchMs: number;
    maxClenchMs: number;
    /** Seconds the flag stays up after the burst ends (muscle ringing, filter tail). */
    holdMs: number;
  };
  gestures: {
    doubleBlinkMinMs: number;
    doubleBlinkMaxMs: number;
    doubleClenchMaxMs: number;
    cooldownMs: number;
  };
}

export const DEFAULT_CONFIG: ArtifactConfig = {
  fs: 256,
  blink: { minAmpUv: 60, sigmas: 5, minMs: 60, maxMs: 600, refractoryMs: 200, maxAsymmetry: 0.35 },
  jaw: { minRmsUv: 6, onRatio: 3, offRatio: 1.8, onMs: 80, offMs: 200, minClenchMs: 150, maxClenchMs: 2500, holdMs: 250 },
  gestures: { doubleBlinkMinMs: 150, doubleBlinkMaxMs: 700, doubleClenchMaxMs: 1500, cooldownMs: 800 },
};

export type ArtifactEvent =
  | { type: "blink"; peakSec: number; detectedSec: number; ampUv: number; durMs: number }
  /** `dominant` = the channel that went positive (the other went negative). Which physical direction that is depends on electrode polarity; calibrate with a "look left" prompt before using it as a gesture. */
  | { type: "eyeMove"; peakSec: number; detectedSec: number; ampUv: number; durMs: number; dominant: "AF7" | "AF8" }
  | { type: "jaw"; startSec: number; endSec: number; durMs: number; peakRatio: number }
  | { type: "gesture"; name: "double-blink" | "clench" | "double-clench"; atSec: number };

export interface ArtifactFlags {
  /** A blink peaked within the last 500 ms. */
  blink: boolean;
  /** Jaw activity now, or ended within `holdMs`. */
  jaw: boolean;
  eyeMove: boolean;
}

// ---------------------------------------------------------------- biquads (RBJ cookbook, Butterworth Q)

class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private b0: number, private b1: number, private b2: number, private a1: number, private a2: number) {}
  static low(fs: number, f0: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * f0) / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    return new Biquad((1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0);
  }
  static high(fs: number, f0: number, q = Math.SQRT1_2): Biquad {
    const w = (2 * Math.PI * f0) / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    return new Biquad((1 + c) / 2 / a0, (-(1 + c)) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0);
  }
  step(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** One channel's filters: 0.5-8 Hz for blinks, 20-45 Hz (4th-order-ish) for muscle. */
class ChannelBank {
  hp05: Biquad; lp8a: Biquad; lp8b: Biquad;
  hp20a: Biquad; hp20b: Biquad; lp45: Biquad;
  private env = 0;
  constructor(fs: number, private readonly envAlpha: number) {
    this.hp05 = Biquad.high(fs, 0.5);
    this.lp8a = Biquad.low(fs, 8);
    this.lp8b = Biquad.low(fs, 8);
    this.hp20a = Biquad.high(fs, 20);
    this.hp20b = Biquad.high(fs, 20);
    this.lp45 = Biquad.low(fs, 45);
  }
  slow(x: number): number {
    return this.lp8b.step(this.lp8a.step(this.hp05.step(x)));
  }
  /** rms envelope (uV) of the 20-45 Hz band */
  fast(x: number): number {
    const y = this.lp45.step(this.hp20b.step(this.hp20a.step(x)));
    this.env += this.envAlpha * (y * y - this.env);
    return Math.sqrt(Math.max(this.env, 0));
  }
}

// ---------------------------------------------------------------- the detector

export class ArtifactDetector {
  readonly cfg: ArtifactConfig;
  private n = 0;
  private banks: Partial<Record<Ch, ChannelBank>> = {};
  // blink / eye-move state
  private bg = 15; // robust scale of the frontal slow signal (uV), seeded at a sane EEG level
  private inEvent = false;
  private evStart = 0;
  private evPeak = 0;
  private evPeakN = 0;
  private evPeakAsym = 0;
  private evDominant: "AF7" | "AF8" = "AF7";
  private lastBlinkOrMoveEnd = -1e9;
  // jaw state
  private jawBase = 0;
  private jawBaseReady = false;
  private jawOnCount = 0;
  private jawOffCount = 0;
  private jawActive = false;
  private jawStartN = 0;
  private jawPeakRatio = 0;
  private lastJawEndN = -1e9;
  // gestures
  private recentBlinks: number[] = [];
  private pendingClench: number | null = null;
  private lastGestureSec = -1e9;
  private blinkPeakSecLast = -1e9;
  private moveSecLast = -1e9;
  // QC
  private noisySamples = 0;
  private counts = { blink: 0, eyeMove: 0, jaw: 0 };

  constructor(config: Partial<ArtifactConfig> = {}) {
    this.cfg = {
      ...DEFAULT_CONFIG,
      ...config,
      blink: { ...DEFAULT_CONFIG.blink, ...config.blink },
      jaw: { ...DEFAULT_CONFIG.jaw, ...config.jaw },
      gestures: { ...DEFAULT_CONFIG.gestures, ...config.gestures },
    };
  }

  private bank(ch: Ch): ChannelBank {
    return (this.banks[ch] ??= new ChannelBank(this.cfg.fs, 1 / (0.08 * this.cfg.fs)));
  }

  private ms(n: number): number {
    return (n / this.cfg.fs) * 1000;
  }

  get tSec(): number {
    return this.n / this.cfg.fs;
  }

  get stats(): { seconds: number; blinks: number; eyeMoves: number; jawBursts: number; noisyFraction: number } {
    return { seconds: this.tSec, blinks: this.counts.blink, eyeMoves: this.counts.eyeMove, jawBursts: this.counts.jaw, noisyFraction: this.n ? this.noisySamples / this.n : 0 };
  }

  /** Current flags, for gating feedback. */
  get flags(): ArtifactFlags {
    const t = this.tSec;
    return {
      blink: t - this.blinkPeakSecLast < 0.5,
      jaw: this.jawActive || this.ms(this.n - this.lastJawEndN) < this.cfg.jaw.holdMs,
      eyeMove: t - this.moveSecLast < 0.5,
    };
  }

  /**
   * Feed one time-aligned sample (uV) from each channel. AF7 and AF8 are required; the temporal
   * channels are optional and, when present, make the jaw detector more sensitive. Non-finite frontal
   * values skip the sample.
   */
  push(s: { AF7: number; AF8: number; TP9?: number; TP10?: number }): ArtifactEvent[] {
    const out: ArtifactEvent[] = [];
    if (!Number.isFinite(s.AF7) || !Number.isFinite(s.AF8)) return out;
    this.n += 1;
    const c = this.cfg;

    // ---- jaw: envelope of 20-45 Hz on every channel we have, averaged
    const envs: number[] = [];
    (["AF7", "AF8", "TP9", "TP10"] as Ch[]).forEach((ch) => {
      const v = s[ch];
      if (v !== undefined && Number.isFinite(v)) envs.push(this.bank(ch).fast(v));
    });
    const hf = envs.reduce((a, b) => a + b, 0) / envs.length;
    const warm = this.n > c.fs * 3; // let the filters settle before trusting anything
    if (warm && !this.jawBaseReady) {
      this.jawBase = hf;
      this.jawBaseReady = true;
    }
    if (this.jawBaseReady) {
      const ratio = hf / Math.max(this.jawBase, 1e-6);
      const hot = hf > c.jaw.minRmsUv && ratio > c.jaw.onRatio;
      const cool = ratio < c.jaw.offRatio || hf < c.jaw.minRmsUv * 0.6;
      if (!this.jawActive) {
        this.jawOnCount = hot ? this.jawOnCount + 1 : 0;
        if (this.jawOnCount >= (c.jaw.onMs / 1000) * c.fs) {
          this.jawActive = true;
          this.jawStartN = this.n - this.jawOnCount;
          this.jawPeakRatio = ratio;
          this.jawOffCount = 0;
        }
        // learn the baseline only from quiet, non-artifact samples (slow: tau ~ 20 s)
        if (!hot && ratio < c.jaw.offRatio) this.jawBase += (hf - this.jawBase) / (20 * c.fs);
      } else {
        this.jawPeakRatio = Math.max(this.jawPeakRatio, ratio);
        this.jawOffCount = cool ? this.jawOffCount + 1 : 0;
        if (this.jawOffCount >= (c.jaw.offMs / 1000) * c.fs) {
          const endN = this.n - this.jawOffCount;
          const dur = this.ms(endN - this.jawStartN);
          this.jawActive = false;
          this.lastJawEndN = endN;
          this.counts.jaw += 1;
          const ev: ArtifactEvent = { type: "jaw", startSec: this.jawStartN / c.fs, endSec: endN / c.fs, durMs: dur, peakRatio: this.jawPeakRatio };
          out.push(ev);
          if (dur >= c.jaw.minClenchMs && dur <= c.jaw.maxClenchMs) this.gesture("clench", endN / c.fs, out);
        }
      }
    }

    // ---- blink / eye movement: slow band on the frontal pair
    const a = this.bank("AF7").slow(s.AF7);
    const b = this.bank("AF8").slow(s.AF8);
    const m = (a + b) / 2;
    const d = (a - b) / 2;
    const am = Math.abs(m);
    const ad = Math.abs(d);
    const mag = Math.max(am, ad); // blink drives m, a saccade drives d
    const thr = Math.max(c.blink.minAmpUv, c.blink.sigmas * this.bg);
    const noisyNow = this.jawActive || this.inEvent;
    if (noisyNow) this.noisySamples += 1;
    if (warm && !this.inEvent && !this.jawActive && mag > thr) {
      this.inEvent = true;
      this.evStart = this.n;
      this.evPeak = 0;
      this.evPeakN = this.n;
      this.evPeakAsym = 0;
    }
    if (this.inEvent) {
      if (mag > this.evPeak) {
        this.evPeak = mag;
        this.evPeakN = this.n;
        this.evPeakAsym = ad / Math.max(am + ad, 1e-9);
        this.evDominant = d >= 0 ? "AF7" : "AF8"; // which channel is more positive
      }
      if (mag < thr / 2 || this.ms(this.n - this.evStart) > c.blink.maxMs * 2) {
        const dur = this.ms(this.n - this.evStart);
        this.inEvent = false;
        const okLen = dur >= c.blink.minMs && dur <= c.blink.maxMs;
        const sinceLast = this.ms(this.n - this.lastBlinkOrMoveEnd);
        // a jaw burst that started during this event owns it (muscle leaks into the slow band)
        const jawNear = this.jawActive || this.ms(this.n - this.lastJawEndN) < 300;
        if (okLen && sinceLast > c.blink.refractoryMs && !jawNear) {
          this.lastBlinkOrMoveEnd = this.n;
          const peakSec = this.evPeakN / c.fs;
          const ev = { peakSec, detectedSec: this.n / c.fs, ampUv: this.evPeak, durMs: dur };
          // blink = both channels move together; asymmetry is the share carried by the difference signal
          if (this.evPeakAsym < c.blink.maxAsymmetry) {
            this.counts.blink += 1;
            this.blinkPeakSecLast = peakSec;
            out.push({ type: "blink", ...ev });
            this.recentBlinks.push(peakSec);
            this.checkDoubleBlink(out);
          } else {
            this.counts.eyeMove += 1;
            this.moveSecLast = peakSec;
            out.push({ type: "eyeMove", ...ev, dominant: this.evDominant });
          }
        }
      }
    } else if (!this.jawActive && warm) {
      // background scale from quiet samples only (EMA of |m|, x1.25 ~ sigma for Gaussian), tau ~ 10 s
      this.bg += (1.25 * am - this.bg) / (10 * c.fs);
    }
    this.flushPending(out);
    return out;
  }

  private checkDoubleBlink(out: ArtifactEvent[]): void {
    const g = this.cfg.gestures;
    const t = this.recentBlinks;
    while (t.length > 3) t.shift();
    if (t.length >= 2) {
      const gap = (t[t.length - 1] - t[t.length - 2]) * 1000;
      if (gap >= g.doubleBlinkMinMs && gap <= g.doubleBlinkMaxMs) {
        this.gesture("double-blink", t[t.length - 1], out);
        t.length = 0;
      }
    }
  }

  /** A single clench is only announced once no second one can still make it a double. */
  private gesture(name: "double-blink" | "clench" | "double-clench", atSec: number, out: ArtifactEvent[]): void {
    const g = this.cfg.gestures;
    if (name === "clench") {
      if (this.pendingClench !== null && (atSec - this.pendingClench) * 1000 <= g.doubleClenchMaxMs) {
        this.pendingClench = null;
        this.emitGesture("double-clench", atSec, out);
      } else {
        this.pendingClench = atSec;
      }
      return;
    }
    this.emitGesture(name, atSec, out);
  }

  private emitGesture(name: "double-blink" | "clench" | "double-clench", atSec: number, out: ArtifactEvent[]): void {
    if ((atSec - this.lastGestureSec) * 1000 > this.cfg.gestures.cooldownMs) {
      this.lastGestureSec = atSec;
      out.push({ type: "gesture", name, atSec });
    }
  }

  private flushPending(out: ArtifactEvent[]): void {
    if (this.pendingClench !== null && (this.tSec - this.pendingClench) * 1000 > this.cfg.gestures.doubleClenchMaxMs + this.cfg.jaw.offMs + 100) {
      const at = this.pendingClench;
      this.pendingClench = null;
      this.emitGesture("clench", at, out);
    }
  }
}
