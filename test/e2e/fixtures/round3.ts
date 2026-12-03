// design-1202 round 3: test-only values in the real command shapes for the premium health pages.
import { NOOP_HYPNOGRAM, NOOP_SERIES_BY_KEY, NOOP_SNAPSHOT, NOOP_WORKOUTS, WORKOUT_ENGINE_EMPTY, responses } from "./snapshot";

const day = (i: number) => new Date(Date.UTC(2026, 8, 30 + i)).toISOString().slice(0, 10);
const series = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ day: day(i), value: f(i) }));
const hours = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18].map((h, i) => ({ hour: h, startTs: 0, level: [0.4, 0.7, 1.1, 1.4, 0.9, 1.2, 2.1, 2.4, 1.8, 1.3, 0.8, 0.6][i], meanHr: 62 + i * 2, rmssd: 40 }));
export const R3_DATA = {
  ...responses(),
  ...WORKOUT_ENGINE_EMPTY,
  noop_recent_workouts: [{ ...NOOP_WORKOUTS[0], day: "2026-10-28", startedAt: "2026-10-28T07:10:00+09:00", endedAt: "2026-10-28T07:55:00+09:00" }, ...NOOP_WORKOUTS],
  noop_workout_hr: Array.from({ length: 168 }, (_, i) => { const ts = Date.parse("2026-10-28T00:00:00+09:00") / 1000 + i * 300; const h = i / 12; const run = h >= 7.15 && h <= 7.9; return { ts, bpm: h < 7.2 ? 50 + 3 * Math.sin(i / 7) : run ? 120 + 30 * Math.sin((h - 7.15) * 4) : 68 + 10 * Math.sin(i / 9) + (h > 13 && h < 14.2 ? 12 : 0) }; }),
  noop_hypnogram: NOOP_HYPNOGRAM,
  noop_query: { __byTool: { health_snapshot: NOOP_SNAPSHOT, metric_series: { __byKey: NOOP_SERIES_BY_KEY } } },
  whoop_stress: { ok: true, day: "2026-10-28", personal: false, hours, timeline: hours, dayMean: 1.2, peak: hours[7], sustainedHigh: false, highStressMinutes: 60, activityMaskedHours: 1, hrOnlyFallback: false },
  whoop_illness: { ok: true, day: "2026-10-28", days: 60, level: "mild", message: "mild", score: 1.3, copy: "A few signals are mildly up (RHR +7, skin temp +1.4 °C). Nothing alarming - worth a calmer day.", firedSignals: ["rhr", "skinTemp"] },
  whoop_sleep_debt: { ok: true, needMin: 480, debtMin: 47, consistency: 0.78, nights: series(7, (i) => 420 + i * 8).map((p) => ({ day: p.day, sleptMin: p.value, deltaMin: p.value - 480 })), debtSeries: series(14, (i) => 120 - i * 5), consistencyNights: 14 },
  whoop_sleep_extras: { ok: true, naps: [{ day: "2026-11-29", count: 1, asleepMin: 25 }, { day: "2026-12-01", count: 1, asleepMin: 40 }], hoursVsNeeded: series(7, (i) => 420 + i * 6).map((p) => ({ day: p.day, sleptMin: p.value, napMin: 0, pct: (p.value / 480) * 100 })), bodyClock: { bedtimeSec: 84600, wakeSec: 25200, midsleepSec: 11700, habitualMidsleepSec: 11400 } },
  whoop_health_monitor: { fitnessAge: series(60, (i) => 33 - i * 0.02), vo2max: series(60, (i) => 44 + i * 0.03), bodyAge: series(60, (i) => 35 - i * 0.01), vitality: series(60, (i) => 70 + (i % 5)), sleepPerformance: series(60, (i) => 80 + (i % 9)) },
  whoop_sync_status: { state: "off", enabled: false, owner: "noop", running: true },
  whoop_export_last: null,
  whoop_score_status: { available: true, running: false, last: null },
  noop_lab_book: [["ferritin", "blood", "ng/mL", [60, 80, 95]], ["vitamin_d", "blood", "ng/mL", [24, 31]], ["hba1c", "blood", "%", [5.4, 5.3]]].flatMap(([k, c, u, vs]) => (vs as number[]).map((v, i) => ({ id: `${k}${i}`, markerKey: k, category: c, day: `2026-0${3 + i * 3}-01`, value: v, valueText: null, unit: u, source: "manual", note: null }))),
  noop_lift_log: [0, 3, 6].map((d) => ({ startTs: Date.parse(`${day(20 + d)}T09:00:00+09:00`) / 1000, endTs: 0, sport: "strength", source: "hevy", notes: null, sets: 14 + d, volumeKg: 5200 + d * 100 })),
  noop_intake_log: [{ ts: Date.parse("2026-10-28T08:00:00+09:00") / 1000, kind: "water", amount: 250 }, { ts: Date.parse("2026-10-28T09:00:00+09:00") / 1000, kind: "caffeine", amount: 80 }],
  noop_journal: series(40, (i) => i).flatMap((p, i) => [{ day: p.day, question: "Alcohol", answeredYes: i % 4 === 0, notes: null, numericValue: null }, { day: p.day, question: "Late meal", answeredYes: i % 3 === 0, notes: null, numericValue: null }]),
  noop_metric_catalog: ["recovery", "avgHrv", "restingHr", "totalSleepMin", "strain", "steps"].map((k) => ({ key: k, source: "daily", count: 120, lastDay: "2026-12-02" })).concat(["fitness_age", "vo2max_est", "vitality"].map((k) => ({ key: k, source: "series", count: 60, lastDay: "2026-12-02" }))),
  noop_metric_any: series(90, (i) => 60 + 15 * Math.sin(i / 6)),
  noop_rr_status: { available: true, newestRrAt: "2026-10-28T05:00:00Z", beatsLast24h: 41250, source: "noop" },
  noop_rhythm_night: { state: "no_night", nightStart: null, nightEnd: null, overall: "unreadable", readableWindows: 0, steadyWindows: 0, occasionalWindows: 0, variedWindows: 0, variationRecurred: false, headline: null, windows: [], poincare: [], poincareTotal: 0, rmssdMs: null, coveragePct: 0, beats: 0, truncated: false, emptyReason: null, source: "noop", method: "rhythm-v1" },
  noop_store_summary: { owner: "noop", bytes: 2.4e9, tables: [{ name: "hrSample", rows: 7_100_000 }, { name: "rrInterval", rows: 3_200_000 }, { name: "dailyMetric", rows: 900 }, { name: "workout", rows: 310 }, { name: "journal", rows: 420 }] },
  noop_fused_day: [{ table: "hrSample", deviceId: "my-whoop", rows: 41200 }, { table: "dailyMetric", deviceId: "my-whoop-noop", rows: 1 }, { table: "journal", deviceId: "noop-journal", rows: 3 }],
  noop_settings: { "profile.heightCm": 172, "profile.weightKg": 70, "units.metric": true, "notif.masterEnabled": false, "sleep.targetMin": 480 },
  noop_test_centre: [{ name: "Scoring helper bundled", ok: true, detail: "found" }, { name: "Health store", ok: false, detail: "not imported yet" }, { name: "Strap sync switch", ok: true, detail: "off (NOOP owns the strap)" }],
  noop_backups: [],
  noop_battery_history: [{ ts: Date.parse("2026-10-28T06:00:00Z") / 1000, soc: 100, charging: true }],
  noop_sleep_windows: Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 15 + i)).toISOString().slice(0, 10); const bed = Date.parse(`${d}T00:00:00+09:00`) / 1000 - 3600 * (1.5 - ((i * 37) % 7) / 4); const wake = Date.parse(`${d}T07:00:00+09:00`) / 1000 + 60 * (((i * 53) % 9) * 6 - 20); return { day: d, startTs: Math.round(bed), endTs: Math.round(wake) }; }),
  noop_rr_recent: { beats: Array.from({ length: 300 }, (_, i) => ({ ts: 1_761_627_600 + i, rrMs: Math.round(1000 + 45 * Math.sin(i / 4.5) + 15 * Math.sin(i / 1.3)) })), rmssdMs: 38.4, meanRrMs: 1000.2, newestRrAt: "2026-10-28T05:00:00Z", source: "noop" },
};
