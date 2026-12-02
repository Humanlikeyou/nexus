import type { ChargeDay_Serialize } from "../bindings.gen";

/** NOOP's confidence chip (CALIBRATING / EST. / REL.) in plain words. */
export const CONFIDENCE_WORD: Record<string, string> = { solid: "Reliable", building: "Estimate", calibrating: "Calibrating" };
export const confidenceTone = (c: string) => (c === "solid" ? "success" : c === "building" ? "neutral" : "warning") as "success" | "neutral" | "warning";

/** The newest day whose reasons still explain the score Amara shows (rows from an older rescoring are skipped). */
export const latestCurrent = (days: readonly ChargeDay_Serialize[]) => days.find((d) => d.current) ?? null;

export const pointsWord = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n)} ${Math.abs(n) === 1 ? "point" : "points"}`;

export function skinWord(s: { deviationC: number | null; tier: string } | null): string | null {
  if (!s || s.deviationC == null || !Number.isFinite(s.deviationC)) return null;
  const d = `${s.deviationC >= 0 ? "+" : "−"}${Math.abs(s.deviationC).toFixed(1)} °C`;
  return `Skin temperature ${d} vs your normal (${s.tier === "warmer" ? "warmer" : s.tier === "cooler" ? "cooler" : "typical"})`;
}
