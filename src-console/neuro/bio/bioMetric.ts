/**
 * N3: Feedback · Heart and Breath protocols, scored from Muse forehead PPG beats (the default heart source).
 * Beats come from `ppgIbis` (sub-sample peak timing) and are cleaned (300–2000 ms, Malik 20 %); spectral HRV,
 * coherence and breathing come from biosense.ts. From the forehead these are ESTIMATES.
 */
import { HrvCoherenceScorer, RecoveryScorer, StressScorer, VagalShareScorer, type Scorer } from "../adopt/neuroProtocols";
import { cleanNn, coherence, freqHrv, ppgIbis, rmssdEstimate, rsaBreathing } from "./biosense";

export type BioMetricId = "hrv_coherence" | "stress_index" | "recovery_score" | "cardiac_coherence_ratio";
export const BIO_METRICS: BioMetricId[] = ["hrv_coherence", "stress_index", "recovery_score", "cardiac_coherence_ratio"];
export const isBioMetric = (id: unknown): id is BioMetricId => typeof id === "string" && (BIO_METRICS as string[]).includes(id);

/** Seconds of beats kept for the spectral protocols (they need 30 s; 2 minutes reads steadier). */
export const NN_WINDOW_S = 120;

/** Beat intervals collected across PPG snapshots (each snapshot is only the last 30 s). */
export class BeatCollector {
  private beats: Array<{ at: number; ibi: number }> = [];
  /** `samples` end at `lastPacketAt` (ms); `fs` Hz. */
  add(samples: number[], lastPacketAt: number, fs: number) {
    const start = lastPacketAt - (samples.length / fs) * 1000;
    for (const [t, ibi] of ppgIbis(samples, fs)) {
      const at = start + t * 1000;
      if (!this.beats.some((b) => Math.abs(b.at - at) < 150)) this.beats.push({ at, ibi });
    }
    this.beats.sort((a, b) => a.at - b.at);
    const cutoff = lastPacketAt - NN_WINDOW_S * 1000;
    if (this.beats.length && this.beats[0].at < cutoff) this.beats = this.beats.filter((b) => b.at >= cutoff);
  }
  nn(): number[] { return cleanNn(this.beats.map((b) => b.ibi)); }
}

/** HRV (RMSSD) and breathing estimates from one PPG trace: the live header's "HRV · estimate". */
export function heartEstimates(nn: number[]): { rmssdMs: number | null; breathsPerMin: number | null } {
  const rsa = rsaBreathing(nn);
  return { rmssdMs: rmssdEstimate(nn.slice(-60)), breathsPerMin: rsa && rsa.peakRatio > 4 ? rsa.rateBpm : null };
}

/**
 * One protocol's reading. `calm` is 0–1 with higher always the calmer, trained direction (LF/HF is inverted).
 * HRV coherence uses the HeartMath ratio from biosense (sharper than the original LF share).
 */
export class BioMetric {
  private scorer: Scorer | null;
  private e: number | null = null;
  constructor(readonly id: BioMetricId) {
    this.scorer = id === "stress_index" ? new StressScorer() : id === "recovery_score" ? new RecoveryScorer() : id === "cardiac_coherence_ratio" ? new VagalShareScorer() : id === "hrv_coherence" ? new HrvCoherenceScorer() : null;
  }
  update(nn: number[], tSec: number): { value: number | null; calm: number | null } {
    if (this.id === "hrv_coherence") {
      const c = coherence(nn);
      if (c) this.e = this.e == null ? c.score : this.e + 0.1 * (c.score - this.e);
      return { value: this.e, calm: this.e };
    }
    const f = freqHrv(nn);
    const r = this.scorer!.update({ tSec, bands: {}, hrv: { lfMs2: f?.lfMs2, hfMs2: f?.hfMs2, rmssdMs: rmssdEstimate(nn.slice(-60)) ?? undefined } });
    if (r.score == null) return { value: r.value, calm: null };
    return { value: r.value, calm: this.id === "stress_index" ? 1 - r.score : r.score };
  }
}

/**
 * N4: one Heart / Breath session's HRV estimates for the Sessions detail, from Muse forehead PPG beats (an
 * ESTIMATE, never the strap's RR reference): the median of the RMSSD readings (last 60 beats each) and of the
 * HeartMath-style coherence score (0–1) taken while the session ran.
 */
export class SessionPpgEstimates {
  private rm: number[] = [];
  private co: number[] = [];
  add(nn: number[]) {
    const r = rmssdEstimate(nn.slice(-60));
    if (r != null && Number.isFinite(r)) this.rm.push(r);
    const c = coherence(nn);
    if (c && Number.isFinite(c.score)) this.co.push(c.score);
  }
  summary(): { rmssdMs: number | null; coherence: number | null } | null {
    const mid = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
    const r = mid(this.rm), c = mid(this.co);
    if (r == null && c == null) return null;
    return { rmssdMs: r == null ? null : Math.round(r), coherence: c == null ? null : Math.round(c * 100) / 100 };
  }
}
