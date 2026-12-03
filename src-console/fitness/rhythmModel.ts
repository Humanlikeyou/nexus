import type { RhythmNight_Serialize, RhythmWindow } from "../bindings.gen";
/** design-1202 round 2: NOOP › Insights › Rhythm, beat by beat. Pure model for the R-R tachogram. */
export type Beat = { ts: number; rrMs: number };

export type Tachogram = {
  /** SVG polyline points on a 0..100 × 0..height box, oldest beat on the left. */
  points: string;
  lo: number;
  hi: number;
  /** Beats per minute from the mean interval. */
  bpm: number;
  n: number;
  minutes: number;
};

/** Needs at least two beats; the y range pads the observed range by 20 ms so a calm series isn't a flat line. */
export function tachogram(beats: Beat[], height = 55): Tachogram | null {
  if (beats.length < 2) return null;
  const t0 = beats[0].ts, t1 = beats[beats.length - 1].ts;
  const span = Math.max(1, t1 - t0);
  const rr = beats.map((b) => b.rrMs);
  const lo = Math.min(...rr), hi = Math.max(...rr);
  const yLo = lo - 20, yHi = hi + 20;
  const points = beats
    .map((b) => `${(((b.ts - t0) / span) * 100).toFixed(2)},${(height - ((b.rrMs - yLo) / (yHi - yLo)) * height).toFixed(2)}`)
    .join(" ");
  const mean = rr.reduce((a, v) => a + v, 0) / rr.length;
  return { points, lo, hi, bpm: Math.round(60000 / mean), n: beats.length, minutes: Math.max(1, Math.round(span / 60)) };
}

// ── Last night (NOOP RhythmView, experimental and non-diagnostic). Neutral words only: no condition, no verdict. ──

export type Regularity = "steady" | "occasionalEctopy" | "varied" | "unreadable";

/** NOOP's chip labels. */
export const REGULARITY_WORD: Record<Regularity, string> = { steady: "Steady", occasionalEctopy: "Some variation", varied: "More varied", unreadable: "No clear reading" };

/** NOOP's one-line description under the chip. */
export const REGULARITY_DETAIL: Record<Regularity, string> = {
  steady: "Across the quiet windows we could read, your beat-to-beat timing held a tight, even shape.",
  occasionalEctopy: "Mostly steady, with a few isolated extra or skipped beats. Very common and usually nothing.",
  varied: "The scatter looked rounder and more spread out than a tight, steady beat. This has many ordinary causes and is not a diagnosis.",
  unreadable: "There wasn't a calm, still window clean enough to describe. Try again after a settled night.",
};

export const regularityOf = (s: string | null | undefined): Regularity => (s === "steady" || s === "occasionalEctopy" || s === "varied" ? s : "unreadable");

/** NOOP's confidence pill: Solid, Building (1 window), Building, or Calibrating. */
export function confidenceText(h: Pick<RhythmWindow, "confidence"> | null | undefined, readable: number): string {
  switch (h?.confidence) {
    case "solid": return "Solid";
    case "building": return readable <= 1 ? "Building (1 window)" : "Building";
    default: return "Calibrating";
  }
}

/** NOOP's empty-state copy (#1360): a device that can't support a reading is told so; otherwise "no clear reading yet". */
export function emptyCopy(reason: string | null | undefined): { title: string; message: string } {
  if (reason === "deviceBanksBeats") return { title: "This device can't support a rhythm reading", message: "Rhythm needs beat-to-beat timing measured one beat at a time. Your device stores its heartbeats in batches, so the exact spacing between them isn't recoverable. Nothing is wrong with your night." };
  if (reason === "deviceNoMotion") return { title: "This device can't support a rhythm reading", message: "Rhythm reads only during still, resting windows, and this device doesn't record the stillness signal it needs to find them. Nothing is wrong with your night." };
  return { title: "No clear reading yet", message: "Rhythm only looks during quiet, still, resting windows, so it needs a calm night's worth of steady beats. Once there's a clean window, the scatter and its description show here." };
}

export const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${Math.round(v * 100)}%`);
export const fixed = (v: number | null | undefined, digits: number) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(digits));

/** NOOP's Poincaré axes run 300–1500 ms; values outside are clamped to the edge. Returns 0..size coordinates, y up. */
export function poincareXY(points: ReadonlyArray<{ x: number | null; y: number | null }>, size = 100): Array<[number, number]> {
  const lo = 300, hi = 1500;
  const map = (v: number) => ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * size;
  return points.flatMap((p) => (p.x != null && p.y != null && Number.isFinite(p.x) && Number.isFinite(p.y) ? [[map(p.x), size - map(p.y)] as [number, number]] : []));
}

const num3 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "" : (Math.round(x * 1000) / 1000).toFixed(3));

/** NOOP RhythmExport.csv: the disclaimer as comment lines, the night roll-up, then one row per window. */
export const RHYTHM_EXPORT_DISCLAIMER = "Amara Rhythm export (NOOP method): experimental wellness visualization, NOT a diagnosis. Not an ECG and not a medical device; it cannot detect any heart condition. Beat-to-beat variation has many ordinary, benign causes (breathing, movement, an imperfect optical reading, or the occasional extra or skipped beat most healthy people have). Everything was computed on your Mac. Share with a qualified professional if you wish; in an emergency, contact your local emergency service.";
export function rhythmCsv(n: Pick<RhythmNight_Serialize, "readableWindows" | "steadyWindows" | "occasionalWindows" | "variedWindows" | "overall" | "variationRecurred" | "windows">): string {
  const lines = [`# ${RHYTHM_EXPORT_DISCLAIMER}`, "#",
    `# summary: readableWindows=${n.readableWindows} steady=${n.steadyWindows} occasional=${n.occasionalWindows} varied=${n.variedWindows} overall=${n.overall} variationRecurred=${n.variationRecurred}`,
    "#", "window,start_utc,beats,sd1_ms,sd2_ms,sd1_sd2,norm_rmssd,turning_point_rate,ectopic_fraction,label,confidence"];
  n.windows.forEach((w, i) => lines.push([String(i + 1), new Date(w.start * 1000).toISOString(), String(w.nBeats), num3(w.sd1), num3(w.sd2), num3(w.sd1sd2), num3(w.normRmssd), num3(w.turningPointRate), num3(w.ectopicFraction), w.label, w.confidence].join(",")));
  return lines.join("\n");
}
