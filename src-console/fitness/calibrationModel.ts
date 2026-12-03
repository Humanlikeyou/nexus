// Intelligence › What the engine has learned (NOOP IntelligenceView calibration detail): the personal baselines
// Charge scores against and the WHOOP 4.0 skin-temperature anchor, worded plainly. Pure; reads the
// `calibration` part of `noop_charge_detail`. Anything Amara's store doesn't hold says "Not in this build".
import type { BaselineView, Calibration } from "../bindings.gen";

/** NOOP needs 4 valid nights before Charge is scored and 14 before a baseline is trusted. */
export const SEED_NIGHTS = 4;
export const TRUST_NIGHTS = 14;

export const STATUS_WORD: Record<string, string> = { calibrating: "Calibrating", provisional: "Provisional", trusted: "Trusted", stale: "Stale" };

export type LearnedRow = { label: string; value: string; detail: string };

const num = (v: number | null | undefined, digits: number) => (v == null || !Number.isFinite(v) ? null : v.toFixed(digits));

export function baselineRow(b: BaselineView, digits = 0): LearnedRow {
  const centre = num(b.baseline, digits);
  const sigma = num(b.sigma, digits === 0 ? 0 : 1);
  const value = centre == null ? "Not learned yet" : `${centre}${sigma != null ? ` ± ${sigma}` : ""} ${b.unit}`;
  const status = STATUS_WORD[b.status] ?? b.status;
  const nights = `${b.validNights} valid ${b.validNights === 1 ? "night" : "nights"}`;
  const progress = b.status === "calibrating" ? ` (${Math.min(b.validNights, SEED_NIGHTS)} of ${SEED_NIGHTS} to start)` : b.status === "provisional" ? ` (${b.validNights} of ${TRUST_NIGHTS} to trust)` : b.status === "stale" ? ` · no new night for ${b.nightsSinceUpdate} days` : "";
  const source = b.seededByImport ? ` · seeded from imported history (${b.ownNights} of your own)` : "";
  return { label: `${b.label} baseline`, value, detail: `${status} · ${nights}${progress}${source}` };
}

/** The rows the card shows, in NOOP's order, plus the "Not in this build" lines. */
export function learnedRows(c: Calibration | null | undefined): LearnedRow[] {
  if (!c) return [];
  const rows = [baselineRow(c.hrv), baselineRow(c.restingHr), baselineRow(c.respiration, 1)];
  const a = c.skinAnchor;
  rows.push(a
    ? { label: "Skin-temperature anchor", value: a.raw == null ? "Not in this build" : `raw ${num(a.raw, a.raw % 1 === 0 ? 0 : 1)} = 33.0 °C`, detail: a.source === "device" ? `Learned from this strap's worn readings (${a.samples.toLocaleString("en-US")} in the last ${c.windowDays} days)` : `NOOP's default anchor: fewer than 100 worn readings in the last ${c.windowDays} days (${a.samples})` }
    : { label: "Skin-temperature anchor", value: "Not in this build", detail: "No skin-temperature readings in the health store." });
  for (const label of c.notInBuild) rows.push({ label, value: "Not in this build", detail: "NOOP works it out inside each scoring run and doesn't keep it." });
  return rows;
}

/** One line on the window and any recalibration NOOP saved. */
export function learnedNote(c: Calibration | null | undefined): string | null {
  if (!c) return null;
  const since = [c.hrvSince ? `HRV since ${c.hrvSince}` : null, c.recoverySince ? `resting heart rate and respiration since ${c.recoverySince}` : null].filter(Boolean).join(", ");
  return `From the ${c.windowDays} nights ending ${c.anchorDay}, folded the way NOOP's engine folds them${since ? ` (recalibrated: ${since})` : ""}. ± is one personal spread.`;
}
