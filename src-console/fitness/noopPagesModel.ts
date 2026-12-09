// Pure models for the NOOP pages brought into Fitness (Stress, Health Monitor, Log, Breathe, Lab Book, Data).
// The numbers come from NOOP's own code (the bundled noop-score helper); these only shape them for the page.
import type { HealthMonitor, IntakeEntry_Serialize, LabReading_Serialize, MonitorPoint } from "../bindings.gen";

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Obj[]) : []);

// ── Stress (NOOP's shared 0–3 scale; HIGH from 2.0, StressBand) ──
export type StressBand = "calm" | "some" | "high";
export const stressBand = (level: number | null): StressBand | null => (level == null ? null : level >= 2 ? "high" : level >= 1 ? "some" : "calm");
export const BAND_WORD: Record<StressBand, string> = { calm: "Calm", some: "Some stress", high: "High stress" };
export type StressHour = { hour: number; level: number | null; band: StressBand | null; meanHr: number | null; startTs: number | null };
/** `timeline`: NOOP's half-hour steps (same 0–3 scale), the finer curve; empty on older helpers. */
export type StressView = { day: string; hours: StressHour[]; timeline: StressHour[]; covered: number; dayMean: number | null; peak: StressHour | null; highMin: number; sustained: boolean; maskedHours: number; hrOnly: boolean; personal: boolean };

const hourPt = (h: Obj): StressHour => { const level = num(h.level); return { hour: num(h.hour) ?? 0, level, band: stressBand(level), meanHr: num(h.meanHr), startTs: num(h.startTs) }; };
export function stressModel(v: unknown): StressView | null {
  if (!v || typeof v !== "object" || (v as Obj).ok !== true) return null;
  const o = v as Obj;
  const hours = arr(o.hours).map(hourPt);
  const peak = o.peak && typeof o.peak === "object" ? hourPt(o.peak as Obj) : null;
  return {
    day: str(o.day) ?? "", hours, timeline: arr(o.timeline).map(hourPt), covered: hours.filter((h) => h.level != null).length, dayMean: num(o.dayMean), peak,
    highMin: num(o.highStressMinutes) ?? 0, sustained: o.sustainedHigh === true, maskedHours: num(o.activityMaskedHours) ?? 0,
    hrOnly: o.hrOnlyFallback === true, personal: o.personal === true,
  };
}
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
export function stressSummary(s: StressView): string {
  if (s.covered === 0) return "No daytime readings yet today. Wear the strap and this fills in hour by hour.";
  const parts = [`${s.covered} ${s.covered === 1 ? "hour" : "hours"} read`];
  if (s.dayMean != null) parts.push(`average ${s.dayMean.toFixed(1)} of 3 (${BAND_WORD[stressBand(s.dayMean)!].toLowerCase()})`);
  if (s.peak?.level != null) parts.push(`highest at ${hourLabel(s.peak.hour)}`);
  if (s.highMin > 0) parts.push(`${Math.round(s.highMin)} min high`);
  return `${parts.join(", ")}.`;
}

// ── Illness watch (NOOP IllnessSignalEngine) ──
export type IllnessView = { learning: boolean; days: number; level: string; levelWord: string; tone: "success" | "warning" | "danger" | "neutral"; copy: string | null; signals: string[]; score: number | null; day: string | null };
const LEVEL: Record<string, { word: string; tone: IllnessView["tone"] }> = {
  quiet: { word: "All clear", tone: "success" }, mild: { word: "A few signals mildly up", tone: "warning" },
  raised: { word: "Your body looks strained", tone: "danger" }, suppressed: { word: "Up, but explained by your journal", tone: "neutral" },
  alreadyUnwell: { word: "Rest up", tone: "warning" }, learningBaseline: { word: "Learning your baseline", tone: "neutral" },
};
export function illnessModel(v: unknown): IllnessView | null {
  if (!v || typeof v !== "object" || (v as Obj).ok !== true) return null;
  const o = v as Obj;
  const level = str(o.level) ?? "quiet";
  const l = LEVEL[level] ?? { word: level, tone: "neutral" as const };
  const copy = typeof o.copy === "string" ? o.copy : o.copy && typeof o.copy === "object" ? str((o.copy as Obj).body) ?? str((o.copy as Obj).title) : null;
  const signals = Array.isArray(o.firedSignals) ? o.firedSignals.map(String) : [];
  return { learning: level === "learningBaseline", days: num(o.days) ?? 0, level, levelWord: l.word, tone: l.tone, copy: copy ?? str(o.message), signals, score: num(o.score), day: str(o.day) };
}

// ── Health Monitor (fitness age, VO2max, body age, vitality, sleep performance) ──
export type MonitorRow = { key: keyof HealthMonitor; label: string; unit: string; latest: number | null; day: string | null; first: number | null; values: number[]; digits: number };
const MONITOR: Array<[keyof HealthMonitor, string, string, number]> = [["fitnessAge", "Fitness age", "yrs", 1], ["vo2max", "VO2max", "ml/kg/min", 1], ["bodyAge", "Body age", "yrs", 1], ["vitality", "Vitality", "", 0], ["sleepPerformance", "Sleep performance", "%", 0]];
export function monitorRows(m: HealthMonitor | null): MonitorRow[] {
  if (!m) return [];
  return MONITOR.map(([key, label, unit, digits]) => {
    const pts = (m[key] ?? []).filter((p: MonitorPoint) => p.value != null) as Array<{ day: string; value: number }>;
    const last = pts[pts.length - 1];
    return { key, label, unit, digits, latest: last?.value ?? null, day: last?.day ?? null, first: pts[0]?.value ?? null, values: pts.map((p) => p.value) };
  });
}

// ── Sleep extras (naps, hours vs needed, body clock) ──
export type SleepExtras = { naps: Array<{ day: string; count: number; asleepMin: number }>; hours: Array<{ day: string; sleptMin: number; napMin: number; pct: number }>; bedtime: string | null; wake: string | null; midsleep: string | null; habitualMid: string | null };
export const clockOf = (sec: number | null): string | null => {
  if (sec == null) return null;
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
};
export function sleepExtrasModel(v: unknown): SleepExtras | null {
  if (!v || typeof v !== "object" || (v as Obj).ok === false) return null;
  const o = v as Obj;
  const bc = (o.bodyClock && typeof o.bodyClock === "object" ? o.bodyClock : {}) as Obj;
  return {
    naps: arr(o.naps).map((n) => ({ day: str(n.day) ?? "", count: num(n.count) ?? 0, asleepMin: num(n.asleepMin) ?? 0 })).filter((n) => n.count > 0),
    hours: arr(o.hoursVsNeeded).map((h) => ({ day: str(h.day) ?? "", sleptMin: num(h.sleptMin) ?? 0, napMin: num(h.napMin) ?? 0, pct: num(h.pct) ?? 0 })),
    bedtime: clockOf(num(bc.bedtimeSec)), wake: clockOf(num(bc.wakeSec)), midsleep: clockOf(num(bc.midsleepSec)), habitualMid: clockOf(num(bc.habitualMidsleepSec)),
  };
}

// ── Hydration and caffeine (Amara's own log; NOOP keeps these in its app settings) ──
export function intakeToday(rows: IntakeEntry_Serialize[], now = new Date()): { waterMl: number; caffeineMg: number; entries: number } {
  const key = jstDay(now);
  const today = rows.filter((r) => jstDay(new Date(r.ts * 1000)) === key);
  const sum = (k: string) => today.filter((r) => r.kind === k).reduce((a, r) => a + (r.amount ?? 0), 0);
  return { waterMl: sum("water"), caffeineMg: sum("caffeine"), entries: today.length };
}
export const jstDay = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

// ── Lab Book ──
export type LabMarker = { key: string; category: string; unit: string; latest: LabReading_Serialize; count: number; values: number[] };
export function labMarkers(rows: LabReading_Serialize[]): LabMarker[] {
  const by = new Map<string, LabReading_Serialize[]>();
  for (const r of rows) by.set(r.markerKey, [...(by.get(r.markerKey) ?? []), r]);
  return [...by.entries()].map(([key, rs]) => {
    const sorted = [...rs].sort((a, b) => a.day.localeCompare(b.day));
    const latest = sorted[sorted.length - 1];
    return { key, category: latest.category, unit: latest.unit, latest, count: rs.length, values: sorted.map((r) => r.value).filter((x): x is number => x != null) };
  }).sort((a, b) => a.category.localeCompare(b.category) || a.key.localeCompare(b.key));
}
export const markerLabel = (k: string) => k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

// ── Interval timer (Round3 Breathe uses intervalAt) ──
export type IntervalPlan = { workSec: number; restSec: number; rounds: number };
/** Interval timer state after `elapsed` seconds: work/rest, seconds left, round, done. */
export function intervalAt(p: IntervalPlan, elapsed: number) {
  const cycle = p.workSec + p.restSec;
  const total = cycle * p.rounds - p.restSec;
  if (elapsed >= total) return { phase: "Done" as const, left: 0, round: p.rounds, done: true };
  const round = Math.floor(elapsed / cycle) + 1;
  const t = elapsed % cycle;
  return t < p.workSec ? { phase: "Work" as const, left: Math.ceil(p.workSec - t), round, done: false } : { phase: "Rest" as const, left: Math.ceil(cycle - t), round, done: false };
}

// ── In-app notifications (NOOP's alerts, shown inside Amara only; nothing is sent anywhere) ──
export type Alert = { id: string; tone: "warning" | "danger" | "neutral" | "success"; title: string; body: string };
/** NOOP's recovery → optimal Day Strain band on the 0–21 axis (CoupledView.optimalStrainRange, task #43). Null without recovery. */
export function optimalStrainBand(recovery: number | null | undefined): [number, number] | null {
  if (recovery == null || !Number.isFinite(recovery)) return null;
  return recovery >= 67 ? [14, 18] : recovery >= 34 ? [10, 14] : [4, 10];
}
/** Effort is stored 0–100; NOOP's Day Strain axis is 0–21 (WhoopExportImporter.dayStrainToEffortScale). */
export const effortToStrain21 = (effort: number) => (effort * 21) / 100;
/** NOOP's wind-down nudge minute (WindDownNudge): earliest wake − sleep need − a 30-minute lead, wrapped into a day. */
export function windDownMinute(wakeMin: number, needMin: number, leadMin = 30): number {
  return (((Math.round(wakeMin - needMin - leadMin)) % 1440) + 1440) % 1440;
}
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export type AlertInputs = { stress: StressView | null; illness: IllnessView | null; debtMin?: number | null; waterMl?: number; hour?: number; batteryPct?: number | null; charging?: boolean | null;
  /** design-1202 round 2: minutes since midnight JST now, your usual wake (minutes) and sleep need, for the wind-down notice. */
  nowMin?: number; wakeMin?: number | null; needMin?: number | null;
  /** Today's recovery (%) and effort (0–100), for the strain-target notice. */
  recovery?: number | null; effort?: number | null;
  /** NOOP JournalReminderCard: whether today (JST) already has journal answers; null when unknown. */
  journalToday?: boolean | null };
export function inAppAlerts(x: AlertInputs): Alert[] {
  const out: Alert[] = [];
  if (x.illness && !x.illness.learning && (x.illness.level === "mild" || x.illness.level === "raised" || x.illness.level === "alreadyUnwell")) out.push({ id: "illness", tone: x.illness.tone === "danger" ? "danger" : "warning", title: `Illness watch: ${x.illness.levelWord}`, body: x.illness.copy ?? "Your body signals moved away from your usual range." });
  if (x.stress?.sustained) out.push({ id: "stress", tone: "warning", title: "Stress has stayed high", body: "The last three hours read high. A short Breathe session might help." });
  if (x.debtMin != null && x.debtMin >= 120) out.push({ id: "debt", tone: "warning", title: "Sleep debt is building", body: `About ${Math.round(x.debtMin / 60)} h behind your sleep need.` });
  if (x.batteryPct != null && x.batteryPct <= 20 && !x.charging) out.push({ id: "battery", tone: "warning", title: "Strap battery low", body: `${Math.round(x.batteryPct)}% left. Charge it before bed so tonight's sleep is recorded.` });
  if ((x.hour ?? 0) >= 15 && (x.waterMl ?? 0) < 500) out.push({ id: "water", tone: "neutral", title: "Drink some water", body: "Less than 500 ml logged so far today." });
  // design-1202 round 2: NOOP's charged, wind-down and strain-target notices, in-app like the rest.
  if (x.batteryPct != null && x.batteryPct >= 100) out.push({ id: "batteryFull", tone: "neutral", title: "Strap fully charged", body: "100%. You can put it back on." });
  if (x.nowMin != null && x.wakeMin != null && x.needMin != null && x.needMin > 0) {
    const at = windDownMinute(x.wakeMin, x.needMin);
    const since = (((x.nowMin - at) % 1440) + 1440) % 1440;
    if (since < 90) out.push({ id: "windDown", tone: "neutral", title: "Time to wind down", body: `To get your ${Math.round(x.needMin / 60 * 10) / 10} h before your usual ${clock(Math.round(x.wakeMin) % 1440)} wake, start winding down from ${clock(at)}.` });
  }
  const band = optimalStrainBand(x.recovery);
  // NOOP JournalReminderCard: a quiet evening nudge (from 18:00 JST) when today has no journal answers yet.
  if (x.journalToday === false && (x.hour ?? 0) >= 18) out.push({ id: "journal", tone: "neutral", title: "Log today's journal", body: "No answers for today yet. A few taps in What moves you." });
  if (band && x.effort != null && effortToStrain21(x.effort) >= band[0]) out.push({ id: "strainTarget", tone: "success", title: "Today's strain target reached", body: effortToStrain21(x.effort) > band[1] ? `Effort is past the top of your optimal band for today's recovery (${band[0]} to ${band[1]} of 21). Ease off if you can.` : `Effort is in your optimal band for today's recovery (${band[0]} to ${band[1]} of 21).` });
  return out;
}

// ── Compare (NOOP › Insights › Compare): two metrics side by side, same day or next day ──
export type ComparePair = { day: string; a: number; b: number };
export function pairUp(a: Array<{ day: string; value: number | null }>, b: Array<{ day: string; value: number | null }>, lagDays = 0): ComparePair[] {
  const bBy = new Map(b.map((s, i) => [i, s]));
  const out: ComparePair[] = [];
  a.forEach((s, i) => { const t = bBy.get(i + lagDays); if (s.value != null && t?.value != null) out.push({ day: s.day, a: s.value, b: t.value }); });
  return out;
}
export function pearson(p: ComparePair[]): number | null {
  if (p.length < 5) return null;
  const n = p.length, ma = p.reduce((s, x) => s + x.a, 0) / n, mb = p.reduce((s, x) => s + x.b, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (const x of p) { sab += (x.a - ma) * (x.b - mb); saa += (x.a - ma) ** 2; sbb += (x.b - mb) ** 2; }
  return saa === 0 || sbb === 0 ? null : sab / Math.sqrt(saa * sbb);
}
export function relationWords(r: number | null, aLabel: string, bLabel: string, lag: boolean): string {
  if (r == null) return "Not enough days with both readings to compare yet.";
  const strength = Math.abs(r) >= 0.5 ? "strongly" : Math.abs(r) >= 0.3 ? "somewhat" : Math.abs(r) >= 0.1 ? "slightly" : null;
  const when = lag ? `${bLabel} the next day` : bLabel;
  if (!strength) return `${aLabel} and ${when} don't move together.`;
  return `When ${aLabel.toLowerCase()} is higher, ${when.toLowerCase()} tends to be ${r > 0 ? "higher" : "lower"} (${strength}, r = ${r.toFixed(2)}).`;
}

// ── Trends CSV export (one row per day, one column per metric) ──
export function trendsCsv(cols: Array<{ key: string; points: Array<{ day: string; value: number | null }> }>): string {
  const days = new Set<string>();
  const by = cols.map((c) => { const m = new Map<string, number | null>(); for (const p of c.points) { m.set(p.day, p.value); days.add(p.day); } return m; });
  const cell = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "" : String(Math.round(v * 1000) / 1000));
  const lines = [["day", ...cols.map((c) => c.key)].join(",")];
  for (const d of [...days].sort()) lines.push([d, ...by.map((m) => cell(m.get(d)))].join(","));
  return `${lines.join("\n")}\n`;
}

// ── Compare overlay: scale each series to 0..1 on its own range so both fit one chart ──
export function normalise(values: number[]): number[] {
  const lo = Math.min(...values), hi = Math.max(...values);
  return values.map((v) => (hi === lo ? 0.5 : (v - lo) / (hi - lo)));
}

// ── Explore: friendly names for NOOP's metric keys ──
const KEY_WORDS: Record<string, string> = {
  totalSleepMin: "Sleep (min)", efficiency: "Sleep efficiency", deepMin: "Deep sleep (min)", remMin: "REM sleep (min)", lightMin: "Light sleep (min)",
  disturbances: "Disturbances", restingHr: "Resting heart rate", avgHrv: "HRV", recovery: "Recovery", strain: "Effort", exerciseCount: "Workouts",
  spo2Pct: "Blood oxygen", skinTempDevC: "Skin temp vs normal", respRateBpm: "Respiratory rate", steps: "Steps", activeKcalEst: "Active energy",
  avgSdnn: "HRV (SDNN)", skinTempC: "Skin temperature", fitness_age: "Fitness age", vo2max_est: "VO2max", body_age: "Body age", vitality: "Vitality",
  sleep_performance: "Sleep performance",
  // Health store table names (One day, every source), worded like the storage legend.
  hrSample: "Heart rate samples", rrInterval: "Beat-to-beat (RR)", dailyMetric: "Daily scores", workout: "Workouts", journal: "Journal answers", sleep: "Sleeps",
};
const UNITS: Record<string, string> = { cm: "cm", kg: "kg", min: "min", sec: "sec", pct: "%", bpm: "bpm", ms: "ms" };
/** A camelCase or snake_case key as a sentence-case label; a trailing unit word becomes "(cm)". Polish (Dec 3): no "Height Cm". */
export function plainKey(k: string): string {
  const words = k.replace(/[_.]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().split(/\s+/).map((w) => w.toLowerCase());
  const last = words[words.length - 1];
  if (words.length > 1 && UNITS[last]) words.splice(-1, 1, `(${UNITS[last]})`);
  const out = words.join(" ");
  return out.replace(/^\w/, (c) => c.toUpperCase());
}
export const keyLabel = (k: string) => KEY_WORDS[k] ?? plainKey(k);

// ── Notification preferences (kept in this browser profile; nothing is sent) ──
export const NOTIF_KINDS = [
  { id: "illness", label: "Illness watch" }, { id: "stress", label: "Stress stayed high" }, { id: "debt", label: "Sleep debt building" },
  { id: "water", label: "Drink some water" }, { id: "battery", label: "Strap battery low" },
  { id: "batteryFull", label: "Strap fully charged" }, { id: "windDown", label: "Wind-down reminder" }, { id: "strainTarget", label: "Strain target reached" },
  { id: "journal", label: "Journal reminder" },
] as const;
export type NotifId = (typeof NOTIF_KINDS)[number]["id"];
/** design-1202: how the notices reach you. Both on by default (NOOP's "only buzz when worn" defaults on too). */
export const NOTIF_RULES = [{ id: "system", label: "Also send them as Mac notifications" }, { id: "onlyWorn", label: "Only when the strap is worn" }] as const;
export type NotifRule = (typeof NOTIF_RULES)[number]["id"];
export type NotifPrefKey = NotifId | NotifRule;
export const NOTIF_KEY = "amara.noop.notifications";
export function notifPrefs(raw: string | null): Record<NotifPrefKey, boolean> {
  const all = [...NOTIF_KINDS, ...NOTIF_RULES];
  const base = Object.fromEntries(all.map((k) => [k.id, true])) as Record<NotifPrefKey, boolean>;
  try { const o = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}; for (const k of all) if (typeof o[k.id] === "boolean") base[k.id] = o[k.id] as boolean; } catch { /* defaults */ }
  return base;
}
/** Notices about you rather than the strap: held back while the strap isn't worn, when that rule is on. */
export const WORN_GATED: ReadonlySet<string> = new Set<NotifId>(["illness", "stress", "debt", "water", "windDown", "strainTarget"]);
/** Which of the current notices go out as Mac notifications. `worn` is null when there's no strap data. */
export function notifyTargets(alerts: Alert[], prefs: Record<NotifPrefKey, boolean>, worn: boolean | null): Alert[] {
  if (!prefs.system) return [];
  return alerts.filter((a) => prefs[a.id as NotifId] !== false && !(prefs.onlyWorn && WORN_GATED.has(a.id) && worn !== true));
}

// ── Settings NOOP lets you change (Amara's copy) ──
export const EDITABLE_PREFIXES = ["profile.", "units.", "notif.", "sleep.", "lucidDream.", "strain.", "hydration.", "caffeine."];
export const editableSettings = (m: Record<string, unknown>) =>
  Object.entries(m).filter(([k, v]) => EDITABLE_PREFIXES.some((p) => k.startsWith(p)) && (typeof v === "boolean" || typeof v === "number" || typeof v === "string")).sort(([a], [b]) => a.localeCompare(b)) as Array<[string, boolean | number | string]>;
