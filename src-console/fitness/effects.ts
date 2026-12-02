// What Moves You: a line-for-line port of NOOP's StrandAnalytics `BehaviorInsights` + `EffectRanker`
// (Welch t-test p via the A&S 7.1.26 erf, Cohen's d, best lag 0/1/2, significant first). Same sentences.
import type { JournalEntry_Serialize } from "../bindings.gen";

export const MIN_GROUP = 5;
export const ALPHA = 0.05;
export const LAGS = [0, 1, 2] as const;
export const SOLID_PAIRS = 10;

export type BehaviorEffect = { behavior: string; outcome: string; meanWith: number; meanWithout: number; delta: number; pctChange: number | null; nWith: number; nWithout: number; cohensD: number; pApprox: number; significant: boolean };
export type RankedEffect = { behavior: string; outcome: string; lag: number; effect: BehaviorEffect; confidence: "calibrating" | "building" | "solid" };

function erfApprox(x: number) {
  const sign = x < 0 ? -1 : 1, ax = Math.abs(x), t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}
export const normalCDF = (z: number) => 0.5 * (1 + erfApprox(z / Math.SQRT2));
const variance = (v: number[], m: number) => (v.length < 2 ? 0 : v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));

export function effect(behaviorDays: Set<string>, controlDays: Set<string>, outcomeByDay: Map<string, number>, behavior: string, outcome: string): BehaviorEffect | null {
  const w: number[] = [], wo: number[] = [];
  for (const [day, v] of outcomeByDay) { if (behaviorDays.has(day)) w.push(v); else if (controlDays.has(day)) wo.push(v); }
  const n1 = w.length, n2 = wo.length;
  if (n1 < 1 || n2 < 1 || n1 + n2 < 3) return null;
  const m1 = w.reduce((a, b) => a + b, 0) / n1, m2 = wo.reduce((a, b) => a + b, 0) / n2, delta = m1 - m2;
  const v1 = variance(w, m1), v2 = variance(wo, m2);
  const df = n1 + n2 - 2;
  const sp = df > 0 ? Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / df) : 0;
  const d = sp > 0 ? (m1 - m2) / sp : 0;
  const se2 = v1 / n1 + v2 / n2;
  const p = se2 > 0 ? 2 * (1 - normalCDF(Math.abs((m1 - m2) / Math.sqrt(se2)))) : m1 === m2 ? 1 : 0;
  return { behavior, outcome, meanWith: m1, meanWithout: m2, delta, pctChange: m2 !== 0 ? (delta / Math.abs(m2)) * 100 : null, nWith: n1, nWithout: n2, cohensD: d, pApprox: p, significant: p < ALPHA && Math.min(n1, n2) >= MIN_GROUP };
}

export function shiftDay(day: string, by: number): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return new Date(t + by * 86_400_000).toISOString().slice(0, 10);
}
const shifted = (o: Map<string, number>, lag: number) => (lag === 0 ? o : new Map([...o].map(([d, v]) => [shiftDay(d, -lag), v] as const)));

export function bestLag(behaviorDays: Set<string>, controlDays: Set<string>, outcomeByDay: Map<string, number>, behavior: string, outcome: string): RankedEffect | null {
  let best: { lag: number; e: BehaviorEffect } | null = null;
  for (const lag of LAGS) {
    const e = effect(behaviorDays, controlDays, shifted(outcomeByDay, lag), behavior, outcome);
    if (!e || Math.min(e.nWith, e.nWithout) < MIN_GROUP) continue;
    if (!best || Math.abs(e.cohensD) > Math.abs(best.e.cohensD) || (Math.abs(e.cohensD) === Math.abs(best.e.cohensD) && lag < best.lag)) best = { lag, e };
  }
  if (!best) return null;
  const pairs = Math.min(best.e.nWith, best.e.nWithout);
  return { behavior, outcome, lag: best.lag, effect: best.e, confidence: pairs < MIN_GROUP ? "calibrating" : pairs >= SOLID_PAIRS ? "solid" : "building" };
}

export function rank(behaviors: Map<string, Set<string>>, controls: Map<string, Set<string>>, outcomeByDay: Map<string, number>, outcome: string): RankedEffect[] {
  const rows = [...behaviors.keys()].sort().map((b) => bestLag(behaviors.get(b)!, controls.get(b) ?? new Set(), outcomeByDay, b, outcome)).filter((x): x is RankedEffect => x != null);
  return rows.sort((a, b) => (a.effect.significant !== b.effect.significant ? (a.effect.significant ? -1 : 1) : Math.abs(b.effect.cohensD) - Math.abs(a.effect.cohensD) || (a.behavior < b.behavior ? -1 : 1)));
}

const r1 = (x: number) => Math.round(x * 10) / 10;
export function sentence(e: BehaviorEffect): string {
  const dir = e.delta > 0 ? "higher" : e.delta < 0 ? "lower" : "unchanged";
  const mag = e.delta === 0 ? "no different" : e.pctChange != null ? `${Math.round(Math.abs(e.pctChange))}% ${dir}` : `${r1(Math.abs(e.delta))} ${dir}`;
  return `On days you logged ‘${e.behavior}’, ${e.outcome} was ${mag} (avg ${Math.round(e.meanWith)} vs ${Math.round(e.meanWithout)}, n=${e.nWith} vs ${e.nWithout}).`;
}
export const leadLag = (lag: number) => (lag === 0 ? "same day" : lag === 1 ? "next morning" : `${lag} mornings later`);
export const rankedSentence = (r: RankedEffect) => `${sentence(r.effect).replace(/\.$/, "")} (${leadLag(r.lag)}).`;

/** Journal answers → yes-days (behaviour) and no-days (controls) per question, as NOOP builds them. */
export function journalGroups(rows: JournalEntry_Serialize[]) {
  const yes = new Map<string, Set<string>>(), no = new Map<string, Set<string>>();
  for (const r of rows) {
    const m = r.answeredYes ? yes : no;
    if (!m.has(r.question)) m.set(r.question, new Set());
    m.get(r.question)!.add(r.day);
    if (!yes.has(r.question)) yes.set(r.question, new Set());
  }
  return { yes, no };
}
