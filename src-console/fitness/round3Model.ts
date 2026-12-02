// design-1202 round 3 (Taisun approved from the images, Dec 2): pure helpers for the premium health pages.
// Nothing here invents a number: every value comes from the caller's real reads.

// ── Breathe paces (NOOP BreathProtocolCatalog, the playable ANS set) ──
export type BreathKind = "in" | "hold" | "out";
export type Pace = { id: string; label: string; sub: string; stages: Array<{ kind: BreathKind; sec: number }>; color: string; edu: string };
/** Taisun's pick: the orb's colour follows the pace. Every colour is an existing Amara token. */
export const PACES: readonly Pace[] = [
  { id: "coherence", label: "Coherence 5.5", sub: "Equal breath · about 5.5 a minute", color: "var(--accent)", stages: [{ kind: "in", sec: 5.5 }, { kind: "out", sec: 5.5 }],
    edu: "Equal inhale and exhale at about 5.5 breaths a minute: a common coherence starting point for settling HRV." },
  { id: "box", label: "Box 4·4·4·4", sub: "Square breath · steady focus", color: "var(--sys-teal)", stages: [{ kind: "in", sec: 4 }, { kind: "hold", sec: 4 }, { kind: "out", sec: 4 }, { kind: "hold", sec: 4 }],
    edu: "Inhale, hold, exhale, hold, each for 4 seconds. Often used for focus and settling under stress." },
  { id: "relax", label: "Relax 4·6", sub: "Long exhale · downshift to rest", color: "var(--data-sleep)", stages: [{ kind: "in", sec: 4 }, { kind: "out", sec: 6 }],
    edu: "Inhale for 4, exhale for 6. The longer exhale tends to favour a rest-and-digest feel." },
  { id: "478", label: "4·7·8 wind-down", sub: "Inhale 4 · hold 7 · exhale 8", color: "var(--sys-purple)", stages: [{ kind: "in", sec: 4 }, { kind: "hold", sec: 7 }, { kind: "out", sec: 8 }],
    edu: "A quiet inhale for 4, hold for 7, a long exhale for 8. Stop and breathe normally if you feel light-headed." },
  { id: "deep", label: "Deep 4·2·6", sub: "Slow in · soft hold · long out", color: "var(--copper)", stages: [{ kind: "in", sec: 4 }, { kind: "hold", sec: 2 }, { kind: "out", sec: 6 }],
    edu: "A slow inhale, a soft hold and a long exhale." },
];
export const STAGE_WORD: Record<BreathKind, string> = { in: "Breathe in", hold: "Hold", out: "Breathe out" };
export const paceCycle = (p: Pace) => p.stages.reduce((a, s) => a + s.sec, 0);
export const paceBpm = (p: Pace) => 60 / paceCycle(p);
export const LENGTHS = [{ value: "open", label: "Open", sec: null }, { value: "5", label: "5 min", sec: 300 }, { value: "10", label: "10 min", sec: 600 }, { value: "15", label: "15 min", sec: 900 }] as const;

const ease = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, p)));
export type BreathState = { level: number; index: number; kind: BreathKind; word: string; left: number; progress: number; breaths: number; round: number };
/**
 * Where a session is after `t` seconds. `level` (0 empty … 1 full) is the orb's fill: it rises on an inhale
 * and drains on an exhale with a sine ease, and a hold keeps the level it started at.
 */
export function breathState(p: Pace, t: number): BreathState {
  const cycle = paceCycle(p);
  const tt = Math.max(0, t);
  const round = Math.floor(tt / cycle);
  let r = tt - round * cycle;
  let level = 0;
  for (let i = 0; i < p.stages.length; i++) {
    const s = p.stages[i];
    if (r < s.sec || i === p.stages.length - 1) {
      const progress = Math.min(1, r / s.sec);
      const lvl = s.kind === "in" ? ease(progress) : s.kind === "out" ? 1 - ease(progress) : level;
      return { level: lvl, index: i, kind: s.kind, word: STAGE_WORD[s.kind], left: Math.max(1, Math.ceil(s.sec - r)), progress, breaths: round, round: round + 1 };
    }
    level = s.kind === "in" ? 1 : s.kind === "out" ? 0 : level;
    r -= s.sec;
  }
  return { level: 0, index: 0, kind: p.stages[0].kind, word: STAGE_WORD[p.stages[0].kind], left: p.stages[0].sec, progress: 0, breaths: round, round: round + 1 };
}
export const mmss = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** The last session, kept on this Mac only so the outcome card has something to compare with. */
export type BreatheOutcome = { at: number; paceId: string; seconds: number; rmssdStart: number | null; rmssdEnd: number | null };
export const BREATHE_KEY = "amara.breathe.last";
export function readOutcome(raw: string | null): BreatheOutcome | null {
  try {
    const o = raw ? (JSON.parse(raw) as Partial<BreatheOutcome>) : null;
    if (!o || typeof o.at !== "number" || typeof o.paceId !== "string" || typeof o.seconds !== "number") return null;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return { at: o.at, paceId: o.paceId, seconds: o.seconds, rmssdStart: n(o.rmssdStart), rmssdEnd: n(o.rmssdEnd) };
  } catch { return null; }
}
export function outcomeChange(o: BreatheOutcome): number | null {
  return o.rmssdStart != null && o.rmssdEnd != null && o.rmssdStart > 0 ? Math.round(((o.rmssdEnd - o.rmssdStart) / o.rmssdStart) * 100) : null;
}

// ── Shared chart helpers ──
const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
/** Catmull-Rom through the points, as cubic Béziers (NOOP draws its lines with .catmullRom). */
export function catmull(pts: Array<[number, number]>): string {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]; const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
/** The middle half of the values (25th to 75th percentile): Amara's "your usual" band. Needs 5 values. */
export function usualBand(values: ReadonlyArray<number | null | undefined>): [number, number] | null {
  const v = values.filter(finite).sort((a, b) => a - b);
  if (v.length < 5) return null;
  const q = (f: number) => { const i = (v.length - 1) * f; const lo = Math.floor(i); return v[lo] + (v[Math.ceil(i)] - v[lo]) * (i - lo); };
  return [q(0.25), q(0.75)];
}
export const mean = (values: ReadonlyArray<number | null | undefined>) => { const v = values.filter(finite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
/** Positions (0–1) for a range bar: the usual band and today's dot on one shared scale with some padding. */
export function rangeBar(today: number, band: [number, number], values: readonly number[]): { a: number; b: number; x: number; above: boolean; below: boolean } {
  const lo0 = Math.min(today, band[0], ...values); const hi0 = Math.max(today, band[1], ...values);
  const pad = (hi0 - lo0 || 1) * 0.12; const lo = lo0 - pad; const hi = hi0 + pad;
  const f = (v: number) => (v - lo) / (hi - lo);
  return { a: f(band[0]), b: f(band[1]), x: f(today), above: today > band[1], below: today < band[0] };
}

// ── Sleep › body clock dial (Taisun's pick: NOOP's round dial) ──
/** Angle in degrees on a 24-hour dial, midnight at the top, clockwise. */
export const dialAngle = (sec: number) => ((((sec % 86400) + 86400) % 86400) / 86400) * 360;
export function dialArc(cx: number, cy: number, r: number, fromDeg: number, toDeg: number): string {
  let sweep = toDeg - fromDeg; if (sweep <= 0) sweep += 360;
  const pt = (deg: number) => { const a = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const [x0, y0] = pt(fromDeg); const [x1, y1] = pt(fromDeg + sweep);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}
export const dialPoint = (cx: number, cy: number, r: number, deg: number): [number, number] => { const a = ((deg - 90) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };

// ── Stress › hour counts per band (NOOP's 0–3 scale: calm < 1 ≤ some < 2 ≤ high) ──
export function bandHours(hours: ReadonlyArray<{ level: number | null }>): { calm: number; some: number; high: number } {
  const out = { calm: 0, some: 0, high: 0 };
  for (const h of hours) { if (h.level == null) continue; if (h.level >= 2) out.high++; else if (h.level >= 1) out.some++; else out.calm++; }
  return out;
}

// ── Workouts › the zone colour for a heart rate inside the session's own range (no zone claims) ──
export const ZONE_TOKENS = ["var(--data-zone-1)", "var(--data-zone-2)", "var(--data-zone-3)", "var(--data-zone-4)", "var(--data-zone-5)"] as const;

/** Days of the last week (Asia/Tokyo), oldest first, ending on `today` (YYYY-MM-DD). */
export function lastDays(today: string, n = 7): string[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(t)) return [];
  return Array.from({ length: n }, (_, i) => new Date(t - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
