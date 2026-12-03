/**
 * Pure data → geometry helpers for the Mind–Body Three.js drivers chart (decision 0045/0049). No DOM, no three:
 * unit-tested, and the drawing code only turns these numbers into triangles.
 */

/** Readiness: a driver's distance from his usual, as a reach from the centre line (capped at 2.5 sd). */
export const deltaReach = (z: number, half: number) => (Math.min(Math.abs(z), 2.5) / 2.5) * half;
/** The usual zone is ±1 sd on the same scale. */
export const usualZoneHalf = (half: number) => (1 / 2.5) * half;
