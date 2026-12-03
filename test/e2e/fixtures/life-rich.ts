// Life › Overview e2e: a rich, realistic Life dataset in the real command shapes. Test-only values.
// NOW in the e2e mock is Wed 2026-10-28 14:00 JST; this week is Mon 10-26 .. Sun 11-01.
import { R3_DATA } from "./round3";

const TODAY = "2026-10-28";
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Deterministic pseudo-random in [0,1). */
const rnd = (seed: number) => { let x = Math.sin(seed * 9301 + 49297) * 233280; x -= Math.floor(x); return x; };

/** 84 days ending today. `p` = chance of done; `gap` = stretch of untracked days (no record). Today is left unmarked. */
function history(seed: number, p: number, gapFrom = -1, gapLen = 0, ramp = 0) {
  const out: Array<{ day: string; state: string }> = [];
  for (let i = 83; i >= 1; i--) {
    const day = addDays(TODAY, -i);
    if (gapFrom >= 0 && i <= gapFrom && i > gapFrom - gapLen) continue;
    const pp = Math.min(0.97, p + ramp * (83 - i) / 83);
    out.push({ day, state: rnd(seed * 131 + i) < pp ? "done" : "not_done" });
  }
  return out;
}

const REC = (id: string, kind: string, title: string, body: string, action: string, target: string) => ({
  recommendationId: id, scope: "personal", domain: "life", kind, title, body, observation: body, rationale: "Seeing the gap helps.", suggestedAction: action,
  confidence: null, confidenceBasis: null, uncertainty: "Only recorded days count.", impact: null, effort: "low", status: "shown", createdAt: "", updatedAt: "",
  expiresAt: null, producedBy: "rules:life_week", modelTier: null, targetRef: target, supersedesId: null,
});
const INSIGHT = REC("r1", "goal_stalled", "“Visa renewal paperwork” hasn't moved in 12 days", "No progress recorded since Oct 16, and the window opens in 5 weeks.", "Book the ward-office slot this week", "goals:g3");

const g = (id: string, title: string, category: string, current: number, target: number, unit: string, deadline: string | null, life: Record<string, unknown>) =>
  ({ id, title, category, target, current, unit, deadline, created_at: "2026-06-01T09:00:00+09:00", updated_at: "2026-10-27T21:00:00+09:00", life });
const h = (id: string, title: string, times: number, per: string, extra: Record<string, unknown> = {}) =>
  ({ id, title, category: "habit", target: 7, current: 0, unit: "days", deadline: null, created_at: "2026-06-01T09:00:00+09:00", updated_at: "2026-10-27T21:00:00+09:00", life: { frequency: { times, per }, areaId: "a1", ...extra } });

const GOALS = [
  g("g1", "Run 300 km this year", "fitness", 212, 300, "km", "2026-12-31", { areaId: "a1", baseline: 0, nextAction: "Run 10 km on Saturday", status: "active" }),
  g("g2", "Launch the TaiyoSkin landing page", "work", 9, 20, "steps", "2026-11-20", { areaId: "a2", baseline: 0, nextAction: "Write the pricing section copy", status: "active" }),
  g("g3", "Visa renewal paperwork", "admin", 2, 10, "forms", "2027-03-01", { areaId: "a3", baseline: 0, nextAction: "Book the ward-office appointment", status: "active" }),
  g("g4", "Read 12 books", "learning", 8, 12, "books", "2026-12-31", { areaId: "a2", baseline: 0, nextAction: "Finish chapter 6 of Deep Work", status: "active" }),
  g("g5", "Emergency fund ¥1.5M", "money", 960000, 1500000, "JPY", "2027-03-31", { areaId: "a4", baseline: 400000, nextAction: "Move ¥50,000 on payday", status: "active" }),
  h("h1", "Meditate", 5, "week", { why: "A calmer start to the day", preferredTime: "07:00" }),
  h("h2", "Stretch", 1, "day", { preferredTime: "22:00" }),
  h("h3", "Read 20 minutes", 5, "week", { preferredTime: "21:00" }),
  h("h4", "Cold shower", 3, "week"),
  h("h5", "No phone in bed", 1, "day", { areaId: "a1" }),
];

const HIST: Record<string, unknown> = {
  h1: [...history(1, 0.55, -1, 0, 0.35), { day: TODAY, state: "done" }],
  h2: history(2, 0.78, 40, 9),
  h3: history(3, 0.62, -1, 0, 0.1),
  h4: history(4, 0.35),
  h5: history(5, 0.48, -1, 0, 0.25),
};
// This week so far (Mon 10-26, Tue 10-27) is pinned so the week row reads clearly.
const pin = (id: string, a: string, b: string) => { HIST[id] = (HIST[id] as Array<{ day: string }>).filter((d) => d.day !== "2026-10-26" && d.day !== "2026-10-27").concat([{ day: "2026-10-26", state: a }, { day: "2026-10-27", state: b }] as never); (HIST[id] as Array<{ day: string }>).sort((x, y) => x.day.localeCompare(y.day)); };
pin("h1", "done", "done"); pin("h2", "done", "done"); pin("h3", "done", "not_done"); pin("h4", "not_done", "done"); pin("h5", "not_done", "done");

const PROGRESS = (id: string, cur: number, target: number, baseline: number, unit: string) => ({ goalId: id, status: "active", current: cur, target, unit, baseline, fraction: (cur - baseline) / (target - baseline), history: [] });
const PROGRESS_BY = { g1: PROGRESS("g1", 212, 300, 0, "km"), g2: PROGRESS("g2", 9, 20, 0, "steps"), g3: PROGRESS("g3", 2, 10, 0, "forms"), g4: PROGRESS("g4", 8, 12, 0, "books"), g5: PROGRESS("g5", 960000, 1500000, 400000, "JPY") };

const date = (id: string, title: string, on: string, lane: string, sub: string, goalId: string | null = null, lead: number[] = []) =>
  ({ id, title, date: on, lane, sub, leadDays: lead, goalId, done: false, inDays: daysBetween(TODAY, on), reminders: [], activeWindow: null as number | null });
const DATES = [
  date("d1", "Rent due", "2026-10-31", "residence", "Paid by bank transfer"),
  date("d2", "Pension payment", "2026-11-05", "personal", "Kokumin nenkin"),
  date("d3", "TaiyoSkin page goes live", "2026-11-20", "personal", "Landing page launch", "g2", [14, 7, 1]),
  date("d4", "Resident tax, instalment 4", "2026-11-30", "residence", "City office"),
  date("d5", "Visa renewal window opens", "2026-12-07", "residence", "Immigration Bureau", "g3", [30, 7]),
  date("d6", "Book-a-year deadline", "2026-12-31", "personal", "Read 12 books", "g4"),
  date("d7", "Apartment lease renewal", "2027-03-01", "residence", "Landlord notice by Jan 15"),
  date("d8", "Passport renewal", "2029-05-01", "personal", ""),
];
DATES[0].activeWindow = 7; DATES[2].activeWindow = 30; DATES[4].activeWindow = 30;

const traj = (goalId: string, title: string, measure: string, progressPct: number, expectedPct: number, deadline: string, state: string, moves14d: number, nextStep: string) =>
  ({ goalId, title, measure, progressPct, expectedPct, deadline, daysLeft: daysBetween(TODAY, deadline), moves14d, state, nextStep, sources: ["goals:" + goalId] });

const BRIEF = {
  day: TODAY, builtAt: "2026-10-28T07:30:00+09:00", trigger: "timer", missing: [],
  method: "Built from your goals, habits, dates, workouts, sleep and sessions on this Mac. Nothing is estimated.",
  sections: [
    { id: "today", title: "Today", state: "data", note: null, lines: [
      { text: "Run 10 km on Saturday is your next step for “Run 300 km this year”.", kind: "fact", sources: ["goals:g1"] },
      { text: "Rent is due in 3 days (Oct 31).", kind: "fact", sources: ["dates:d1"] },
      { text: "Last night: 7.4 h asleep, recovery 74%.", kind: "fact", sources: ["noop"] },
    ] },
  ],
  trajectories: [
    traj("g1", "Run 300 km this year", "km", 70.7, 82.2, "2026-12-31", "behind", 6, "Run 10 km on Saturday"),
    traj("g2", "Launch the TaiyoSkin landing page", "steps", 45, 71, "2026-11-20", "behind", 5, "Write the pricing section copy"),
    traj("g3", "Visa renewal paperwork", "forms", 20, 8, "2027-03-01", "ahead", 0, "Book the ward-office appointment"),
    traj("g4", "Read 12 books", "books", 66.7, 82.2, "2026-12-31", "behind", 3, "Finish chapter 6 of Deep Work"),
    traj("g5", "Emergency fund ¥1.5M", "JPY", 50.9, 62, "2027-03-31", "on_pace", 2, "Move ¥50,000 on payday"),
  ],
  training: { periodStart: "2026-10-21", periodEnd: "2026-10-27", sessions: 4, doneSets: 58, totalReps: 512, activeMin: 187, baselineSetsPerWeek: 52, setsByMuscle: { legs: 18, back: 14, chest: 12, shoulders: 8, core: 6 }, detectedWorkoutMin: 214, meanStrain: 11.4, sourceIds: ["workout"], note: "Sessions are the ones you logged in the workout engine." },
  neuro: { periodStart: "2026-10-21", periodEnd: "2026-10-27", sessions: 5, minutes: 96, eligibleTraining: 5, medianTimeInTargetPct: 58, medianValidPct: 91, trends: ["Time in target up 6 points on the week before"], sourceIds: ["muse"], note: "Muse EEG figures describe the recorded signal and the training protocol's targets." },
  openRecommendations: ["r1"],
};

const REVIEW = {
  state: "ready", weekStart: "2026-10-19", weekEnd: "2026-10-25", dueAt: "2026-10-25T19:00:00+09:00", computedAt: "2026-10-25T19:00:05+09:00",
  health: { state: "data", nights: 7, avgSleepH: 7.3, prevAvgSleepH: 6.9, sleepDeltaH: 0.4, avgHrv: 66, avgRecovery: 71, sourceIds: ["noop"], note: "" },
  work: { state: "data", focusSessions: 5, avgFocus: 0.64, sourceIds: [], note: "" },
  checkins: { state: "data", count: 6, avgMood: 3.8, avgEnergy: 3.5, notes: [], sourceIds: [], note: "" },
  goals: { state: "data", milestones: [], habits: 5, habitWeeks: [], note: "" },
  money: { state: "data", accounts: [{ accountId: "m1", currency: "USD", needsConversion: false, balanceUsd: 14820, asOf: "2026-10-25", changeUsd: 112, changeFrom: "2026-10-19", changeTo: "2026-10-25" }], personalChangeUsd: 112, note: "" },
  suggestion: null, suggestionNote: "", summary: null, experiments: [],
};

const MONEY = {
  currency: "JPY", as_of: "2026-10-27", months_of_data: 7, single_account: true, account_id: "m1",
  months: [
    { month: "2026-04", income: 410000, spend: 226000, rows: 61 }, { month: "2026-05", income: 410000, spend: 241000, rows: 58 },
    { month: "2026-06", income: 410000, spend: 219000, rows: 55 }, { month: "2026-07", income: 425000, spend: 248000, rows: 63 },
    { month: "2026-08", income: 410000, spend: 339000, rows: 70 }, { month: "2026-09", income: 410000, spend: 222000, rows: 57 },
  ],
  current_month: "2026-10", current_spend: 187400, usual_monthly_spend: 232000, buffer_months: 4.1,
  savings_rate: { month: "2026-09", pct: 22, prev_month: "2026-08", prev_pct: 17 },
  recurring: [
    { label: "NETFLIX.COM", amount: 1490, months: 7, last_date: "2026-10-12" },
    { label: "SPOTIFY JAPAN", amount: 980, months: 7, last_date: "2026-10-09" },
    { label: "ICLOUD+ 2TB", amount: 1300, months: 7, last_date: "2026-10-14" },
    { label: "ANYTIME FITNESS", amount: 8228, months: 7, last_date: "2026-10-01" },
    { label: "NHK 受信料", amount: 1100, months: 7, last_date: "2026-10-03" },
    { label: "SOFTBANK AIR", amount: 5368, months: 7, last_date: "2026-10-20" },
  ],
};

export function richLife() {
  return {
    ...R3_DATA,
    read_goals: GOALS,
    life_areas: [
      { id: "a1", name: "Health", description: null, status: "active", createdAt: "", updatedAt: "" },
      { id: "a2", name: "Craft", description: null, status: "active", createdAt: "", updatedAt: "" },
      { id: "a3", name: "Home & admin", description: null, status: "active", createdAt: "", updatedAt: "" },
      { id: "a4", name: "Money", description: null, status: "active", createdAt: "", updatedAt: "" },
    ],
    life_links: { __byArg: { arg: "goalId", map: {
      g1: [{ id: "l1", kind: "goal_project", goalId: "g1", otherRef: "project:p1", createdAt: "" }],
      g2: [{ id: "l2", kind: "goal_project", goalId: "g2", otherRef: "project:p2", createdAt: "" }],
    }, fallback: [] } },
    life_progress: { __byArg: { arg: "goalId", map: PROGRESS_BY, fallback: null } },
    life_habit_history: { __byArg: { arg: "habitId", map: HIST, fallback: [] } },
    list_terrence_projects: [
      { id: "p1", title: "Autumn marathon block", objective: "", currentState: "", status: "active", milestones: [{ title: "Long run 30 km", status: "open", dueAt: "2026-11-08" }, { title: "10 km tempo", status: "done", dueAt: null }, { title: "Taper starts", status: "open", dueAt: "2026-11-22" }], nextAction: "Book the track", blockers: [], dependencies: [], contextItemIds: [], provenanceSource: "", createdAt: "", updatedAt: "", completedAt: null },
      { id: "p2", title: "TaiyoSkin landing page", objective: "", currentState: "", status: "active", milestones: [{ title: "Hero + copy", status: "done", dueAt: null }, { title: "Pricing section", status: "open", dueAt: "2026-11-04" }, { title: "Checkout test", status: "open", dueAt: "2026-11-14" }], nextAction: "Write the pricing section copy", blockers: [], dependencies: [], contextItemIds: [], provenanceSource: "", createdAt: "", updatedAt: "", completedAt: null },
    ],
    read_tasks: [
      { title: "Buy trail shoes", status: "active", priority: "high", tags: ["goal:g1"], venture: null },
      { title: "Print residence card photocopy", status: "active", priority: null, tags: ["goal:g3"], venture: null },
      { title: "Email landlord about renewal", status: "waiting", priority: null, tags: ["goal:g3"], venture: null },
      { title: "Order Deep Work audiobook", status: "backlog", priority: null, tags: ["goal:g4"], venture: null },
    ],
    life_week_plan_get: { weekStart: "2026-10-26", priority: "Finish the pricing section and get the long run in", priorityGoalId: "g2", actions: [
      { text: "Pricing section copy", goalId: "g2", done: false }, { text: "Run 10 km on Saturday", goalId: "g1", done: false },
      { text: "Book the ward-office slot", goalId: "g3", done: false }, { text: "Pay rent", goalId: null, done: true } ], note: null, updatedAt: "2026-10-26T08:00:00+09:00" },
    life_date_list: DATES.filter((d) => d.inDays < 400),
    life_date_range: DATES,
    life_insight: { recommendation: INSIGHT, nudged: true, held: null },
    life_week_observations: [REC("r2", "habit_below_target", "Cold shower was done 1 of 3 days", "1 done and 1 not done so far this week.", "Try it right after the morning stretch", "goals:h4")],
    recommendation_get: { recommendation: INSIGHT, outcomes: [], evidence: [] },
    activity_list: [
      { activityId: "ac1", scope: "personal", kind: "goal_progress", subjectRef: "goals:g1", occurredAt: "2026-10-25T07:30:00+09:00", recordedAt: "", source: "app", provenance: "manual", certainty: "confirmed", sourceRef: null, actor: "taisun", summary: "Run 300 km this year: 202 → 212", dataJson: null },
      { activityId: "ac2", scope: "personal", kind: "goal_progress", subjectRef: "goals:g2", occurredAt: "2026-10-27T20:00:00+09:00", recordedAt: "", source: "app", provenance: "manual", certainty: "confirmed", sourceRef: null, actor: "taisun", summary: "TaiyoSkin: 8 → 9", dataJson: null },
      { activityId: "ac3", scope: "personal", kind: "goal_progress", subjectRef: "goals:g4", occurredAt: "2026-10-22T22:00:00+09:00", recordedAt: "", source: "app", provenance: "manual", certainty: "confirmed", sourceRef: null, actor: "taisun", summary: "Read 12 books: 7 → 8", dataJson: null },
    ],
    weekly_review_read: REVIEW,
    workout_week_summary: { weekStart: "2026-10-19", sessions: 4, completed: 3, partiallyCompleted: 1, fromAmara: 2, doneSets: 58, totalReps: 512, totalHoldS: 180, loadVolumeKg: 11400, activeS: 11220, source: "workout" },
    briefing_daily_read: BRIEF,
    briefing_runtime: { runsWhileClosed: false, timerStartedAt: "2026-10-28T06:00:00+09:00", jobs: [], modelInference: "none", note: "" },
    briefing_recommendations: [],
    money_summary_read: MONEY,
    fx_rate_get: { rate: 151.2, date: "2026-10-27", source: "ecb" },
    proactive_settings_get: { checkin: { enabled: true, at: "22:00" }, habits: { enabled: true }, money: { enabled: true, weekday: "Sun", at: "19:00" }, nudges: { enabled: true, telegram: true, maxPerDay: 2, quietFrom: "22:00", quietTo: "07:00" } },
    habit_mark: { changed: true, id: "hist-1" },
  };
}
