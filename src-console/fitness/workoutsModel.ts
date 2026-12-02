import type { NoopWorkout } from "../bridge";
import { formatMinutes } from "../lib/format";

export const ZONE_COUNT = 5;
export const ZONE_NAMES = ["Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5"] as const;

const SPORT_WORDS: Record<string, string> = { hiit: "HIIT", aikido: "Aikido" };
/** "functional_strength" → "Functional strength". Sentence case, never the stored id. */
export function sportLabel(sport: string | null | undefined): string {
  const raw = (sport ?? "").trim();
  if (!raw) return "Workout";
  const key = raw.toLowerCase();
  if (SPORT_WORDS[key]) return SPORT_WORDS[key];
  const words = key.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const clock = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).format(new Date(t)) : null;
};
const dayWords = (day: string) => {
  const t = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : day;
};

const spanOf = (start: string, end: string | null | undefined, minutes: number | null): { startTs: number | null; endTs: number | null } => {
  const s = Date.parse(start);
  if (!Number.isFinite(s)) return { startTs: null, endTs: null };
  const e = end ? Date.parse(end) : NaN;
  const endMs = Number.isFinite(e) && e > s ? e : minutes ? s + minutes * 60_000 : NaN;
  return { startTs: Math.floor(s / 1000), endTs: Number.isFinite(endMs) ? Math.floor(endMs / 1000) : null };
};

export interface WorkoutRow {
  key: string;
  /** Unix seconds, for the heart-rate trace (null when the times are unreadable). */
  startTs: number | null;
  endTs: number | null;
  sport: string;
  dayLabel: string;
  time: string | null;
  minutes: number | null;
  duration: string | null;
  kcal: number | null;
  avgHr: number | null;
  maxHr: number | null;
  strain: number | null;
  distanceKm: number | null;
  steps: number | null;
  /** Minutes in zones 1..5, or null when NOOP stored none. */
  zones: number[] | null;
  zoneTotal: number;
  /** Everything the row shows, as one sentence-case line (also the screen-reader text). */
  facts: string;
}

function zonesOf(raw: number[] | null | undefined): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const z = Array.from({ length: ZONE_COUNT }, (_, i) => (finite(raw[i]) && raw[i] > 0 ? raw[i] : 0));
  return z.some((m) => m > 0) ? z : null;
}

export function workoutRows(workouts: readonly NoopWorkout[]): WorkoutRow[] {
  return [...workouts]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map((w, i) => {
      const zones = zonesOf(w.zoneMinutes);
      const minutes = finite(w.durationMin) && w.durationMin > 0 ? w.durationMin : null;
      const distanceKm = finite(w.distanceM) && w.distanceM > 0 ? w.distanceM / 1000 : null;
      const row: WorkoutRow = {
        key: `${w.startedAt}-${i}`, ...spanOf(w.startedAt, w.endedAt, minutes), sport: sportLabel(w.sport), dayLabel: dayWords(w.day), time: clock(w.startedAt),
        minutes, duration: minutes == null ? null : formatMinutes(minutes),
        kcal: finite(w.energyKcal) && w.energyKcal > 0 ? Math.round(w.energyKcal) : null,
        avgHr: finite(w.avgHr) && w.avgHr > 0 ? Math.round(w.avgHr) : null, maxHr: finite(w.maxHr) && w.maxHr > 0 ? Math.round(w.maxHr) : null,
        strain: finite(w.strain) ? w.strain : null, distanceKm, steps: finite(w.steps) && w.steps > 0 ? Math.round(w.steps) : null,
        zones, zoneTotal: zones ? zones.reduce((a, b) => a + b, 0) : 0, facts: "",
      };
      row.facts = [
        row.duration, distanceKm != null ? `${distanceKm.toFixed(distanceKm < 10 ? 1 : 0)} km` : null, row.kcal != null ? `${row.kcal} kcal` : null,
        row.avgHr != null ? `avg ${row.avgHr} bpm` : null, row.maxHr != null ? `max ${row.maxHr} bpm` : null,
      ].filter(Boolean).join(" · ");
      return row;
    });
}

export interface WorkoutSummary { sessions: number; minutes: number; zoneTotals: number[]; zoneMinutes: number; withZones: number }
export function workoutSummary(rows: readonly WorkoutRow[]): WorkoutSummary {
  const zoneTotals = Array.from({ length: ZONE_COUNT }, () => 0);
  let minutes = 0, withZones = 0;
  for (const r of rows) {
    minutes += r.minutes ?? 0;
    if (r.zones) { withZones++; r.zones.forEach((m, i) => { zoneTotals[i] += m; }); }
  }
  return { sessions: rows.length, minutes, zoneTotals, zoneMinutes: zoneTotals.reduce((a, b) => a + b, 0), withZones };
}

/** "Zone 1 12m, Zone 2 30m": the text alternative for a zone bar. */
export const zoneText = (zones: readonly number[]) => zones.map((m, i) => `${ZONE_NAMES[i]} ${formatMinutes(m)}`).join(", ");

// ── design-1202 round 4: Fitness › Training › Sessions, one list for every source ──
/** Where a session came from: the strap (NOOP), a plan run in Amara's workout engine, or a lifting-app import. */
export type SessionSource = "strap" | "plan" | "import";
export interface TrainingRow {
  key: string;
  /** Unix seconds; sorts the list (newest first). */
  ts: number;
  sources: SessionSource[];
  title: string;
  when: string;
  /** Minutes, or null when the source has none. */
  minutes: number | null;
  /** The strap's effort for the session, when the strap recorded it. */
  strain: number | null;
  zones: number[] | null;
  /** One line of facts in plain words. */
  facts: string;
  /** "Matched to the strap's … session": shown when a plan and a strap session are the same workout. */
  link: string | null;
  startTs: number | null;
  endTs: number | null;
}
export interface PlanSession { id: string; name: string; startedAt: string | null; plannedAt: string; state: string; amara: boolean; doneSets: number; plannedSets: number; totalReps: number; activeS: number | null; volumeKg: number }
export interface StrapLink { startedAt: string; sport: string; durationMin: number | null; strain: number | null }
export interface LiftImport { startTs: number; endTs: number; sport: string; source: string; sets: number; volumeKg: number | null }

const tsOfIso = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) / 1000 : NaN; return Number.isFinite(t) ? t : null; };
const jst = (ts: number, o: Intl.DateTimeFormatOptions) => new Date(ts * 1000).toLocaleString("en-GB", { ...o, timeZone: "Asia/Tokyo" });
const whenOf = (ts: number) => `${jst(ts, { weekday: "short", day: "numeric", month: "short" })} · ${jst(ts, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
const mins = (s: number | null) => (s == null ? null : Math.round(s / 60));

/**
 * Merges strap sessions, plan sessions and imports into one list. A plan session the engine linked to a strap
 * session (the overlap the engine found) is one row with both sources, and that strap session isn't listed again.
 */
export function unifiedSessions(strap: readonly WorkoutRow[], plans: readonly PlanSession[], links: ReadonlyMap<string, StrapLink | null>, imports: readonly LiftImport[]): TrainingRow[] {
  const used = new Set<string>();
  const out: TrainingRow[] = [];
  for (const p of plans) {
    const ts = tsOfIso(p.startedAt) ?? tsOfIso(p.plannedAt);
    if (ts == null || p.state === "planned" || p.state === "active" || p.state === "paused") continue;
    const link = links.get(p.id) ?? null;
    const linkTs = link ? tsOfIso(link.startedAt) : null;
    const match = link ? strap.find((r) => !used.has(r.key) && r.startTs != null && ((linkTs != null && Math.abs(r.startTs - linkTs) <= 300) || (r.endTs != null && r.startTs <= ts + 600 && r.endTs >= ts - 600))) : undefined;
    if (match) used.add(match.key);
    const activeMin = mins(p.activeS);
    out.push({
      key: `plan-${p.id}`, ts, sources: link ? ["plan", "strap"] : ["plan"], title: p.name, when: whenOf(ts),
      minutes: match?.minutes ?? link?.durationMin ?? activeMin, strain: match?.strain ?? link?.strain ?? null, zones: match?.zones ?? null,
      facts: [`${p.doneSets} of ${p.plannedSets} sets`, p.totalReps ? `${p.totalReps} reps` : null, activeMin ? `active ${activeMin} min` : null, p.volumeKg ? `${Math.round(p.volumeKg)} kg added load` : null, p.amara ? "Amara's plan" : null, p.state === "abandoned" ? "Ended early" : null].filter(Boolean).join(" · "),
      link: link ? `Matched to the strap's ${sportLabel(link.sport).toLowerCase()} session${link.durationMin != null ? ` (${Math.round(link.durationMin)} min${link.strain != null ? `, strain ${link.strain.toFixed(1)}` : ""})` : ""}` : null,
      startTs: match?.startTs ?? null, endTs: match?.endTs ?? null,
    });
  }
  for (const r of strap) {
    if (used.has(r.key) || r.startTs == null) continue;
    out.push({ key: `strap-${r.key}`, ts: r.startTs, sources: ["strap"], title: r.sport, when: whenOf(r.startTs), minutes: r.minutes, strain: r.strain, zones: r.zones, facts: r.facts, link: null, startTs: r.startTs, endTs: r.endTs });
  }
  for (const l of imports) {
    out.push({ key: `import-${l.startTs}-${l.sport}`, ts: l.startTs, sources: ["import"], title: sportLabel(l.sport), when: whenOf(l.startTs), minutes: l.endTs > l.startTs ? Math.round((l.endTs - l.startTs) / 60) : null, strain: null, zones: null,
      facts: [l.sets ? `${l.sets} sets` : null, l.volumeKg ? `${Math.round(l.volumeKg).toLocaleString("en-US")} kg` : null, `from ${l.source}`].filter(Boolean).join(" · "), link: null, startTs: null, endTs: null });
  }
  return out.sort((a, b) => b.ts - a.ts);
}
export const SOURCE_LABEL: Record<SessionSource, string> = { strap: "Strap", plan: "Your plan", import: "Imported" };
