import { describe, expect, it } from "vitest";
import type { Goal, LifeData } from "../lifeApi";
import { comingUp, goalRows, habitRows, moneyGlance, nextMilestone, shortNum, streakOf, todoItems } from "./model";

const TODAY = "2026-11-25"; // a Wednesday
const goal = (id: string, extra: Partial<Goal> = {}): Goal => ({ id, title: `Goal ${id}`, category: "personal", target: 10, current: 2, unit: "steps", deadline: null, created_at: "", updated_at: "", ...extra } as Goal);
const data = (over: Partial<LifeData> = {}): LifeData => ({ today: TODAY, goals: [], areas: [], links: {}, progress: {}, history: {}, projects: [], tasks: [], plan: null, dates: [], activity: [], brief: null, review: null, workouts: null, money: null, failed: [], ...over });
const days = (states: Record<string, string>) => new Map(Object.entries(states)) as Map<string, "done" | "not_done" | "no_record">;

describe("glance rules", () => {
  it("streak: counts back from yesterday while today is unmarked, includes today once done, and a day with no record ends it", () => {
    expect(streakOf(days({ "2026-11-24": "done", "2026-11-23": "done", "2026-11-22": "not_done" }), TODAY)).toEqual({ n: 2, capped: false });
    expect(streakOf(days({ [TODAY]: "done", "2026-11-24": "done" }), TODAY)).toEqual({ n: 2, capped: false });
    // Nov 23 has no record: the streak stops there (open question for Taisun; see model.ts).
    expect(streakOf(days({ "2026-11-24": "done", "2026-11-22": "done" }), TODAY)).toEqual({ n: 1, capped: false });
    const all: Record<string, string> = {};
    for (let i = 0; i < 84; i++) all[new Date(Date.parse(`${TODAY}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10)] = "done";
    expect(streakOf(days(all), TODAY)).toEqual({ n: 84, capped: true });
  });
  it("habit rows: 28 cells, future days apart, paused habits can't be marked", () => {
    const h = goal("h", { category: "habit", life: { frequency: { times: 3, per: "week" }, status: "paused" } as never });
    const [r] = habitRows(data({ goals: [h], history: { h: [{ day: "2026-11-24", state: "done" }] } }));
    expect(r.last28).toHaveLength(28);
    expect(r.last28[27]).toBe("no_record");
    expect(r.thisWeek).toMatchObject({ done: 1, target: 3 });
    expect(r.paused).toBe(true);
  });
  it("to-do: the same words from two sources show once, the plan action wins; only plan actions are tickable", () => {
    const d = data({
      goals: [goal("a", { life: { nextAction: "Run 10 km on Saturday" } as never })],
      plan: { weekStart: "2026-11-23", priority: null, priorityGoalId: null, actions: [{ text: "Run 10 km  on saturday", goalId: "a", done: false }], note: null, updatedAt: "x" },
      tasks: [{ title: "Run 10 km on Saturday", status: "active", priority: null, tags: [], venture: null }, { title: "Biz", status: "active", priority: null, tags: [], venture: "v" }],
    });
    const t = todoItems(d);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ from: "This week's plan", planIndex: 0 });
  });
  it("next milestone: the roadmap's first open step, else the soonest dated milestone of a linked project", () => {
    const d = data({
      goals: [goal("a")],
      links: { a: [{ id: "l", kind: "goal_project", goalId: "a", otherRef: "project:p", createdAt: "" }] },
      projects: [{ id: "p", title: "P", objective: "", currentState: "", status: "active", milestones: [{ title: "Later", status: "open", dueAt: "2026-12-20" }, { title: "Done", status: "done", dueAt: "2026-11-30" }, { title: "Soon", status: "open", dueAt: "2026-12-01" }, { title: "No date", status: "open", dueAt: null }], nextAction: null, blockers: [], dependencies: [], contextItemIds: [], provenanceSource: "", createdAt: "", updatedAt: "", completedAt: null }],
    });
    expect(nextMilestone(d, d.goals[0], null)).toEqual({ title: "Soon", dueAt: "2026-12-01", from: "project" });
    expect(nextMilestone(d, d.goals[0], { goalId: "a", status: "accepted", draftedAt: null, steps: [{ id: "s", title: "Step one", why: "", size: "small", order: 1, done: false, doneAt: null, notYetCount: 0, smallerSuggestion: null }], pct: 0 } as never)?.title).toBe("Step one");
  });
  it("goal pace comes from the briefing's trajectory states; unknown states show no pace", () => {
    const d = data({ goals: [goal("a"), goal("b")], brief: { trajectories: [{ goalId: "a", state: "on_pace", expectedPct: 40.4, progressPct: 30 }, { goalId: "b", state: "no_deadline", expectedPct: null, progressPct: null }] } as never });
    const [a, b] = goalRows(d);
    expect(a).toMatchObject({ pace: "on_pace", expected: 40, pct: 30 });
    expect(b).toMatchObject({ pace: "none", expected: null, pct: null });
  });
  it("coming up: open dates only, soonest first; goal deadlines stay on their goal", () => {
    const dt = (id: string, inDays: number, done = false) => ({ id, title: id, date: `2026-12-${String(inDays).padStart(2, "0")}`, lane: "personal", sub: "", leadDays: [], goalId: null, done, inDays, reminders: [], activeWindow: null }) as never;
    const d = data({ dates: [dt("b", 9), dt("a", 3), dt("x", 5, true)], goals: [goal("g", { deadline: "2026-11-27" })] });
    expect(comingUp(d).map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("money: nothing without this month's spend; recurring is a total, never called subscriptions", () => {
    expect(moneyGlance(null, TODAY)).toBeNull();
    const base = { currency: "JPY", as_of: "", months_of_data: 3, single_account: true, account_id: null, months: [], current_month: "2026-11", usual_monthly_spend: null, buffer_months: null, savings_rate: null, recurring: [] };
    expect(moneyGlance({ ...base, current_spend: null }, TODAY)).toBeNull();
    const m = moneyGlance({ ...base, current_spend: 100000, usual_monthly_spend: 200000, recurring: [{ label: "A", amount: 1000, months: 3, last_date: "" }, { label: "B", amount: 500, months: 3, last_date: "" }] }, TODAY)!;
    expect(m.usedPct).toBe(50);
    expect(Math.round(m.elapsedPct)).toBe(83);
    expect(m.underPace).toBe(true);
    expect(m.recurring).toEqual({ total: 1500, count: 2 });
    expect(shortNum(187400)).toBe("187k");
    expect(shortNum(1500000)).toBe("1.5M");
  });
});
