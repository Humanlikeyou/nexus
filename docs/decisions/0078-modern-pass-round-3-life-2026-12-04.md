# 0078: Modern pass Round 3 approved; Life › Overview built first (Taisun, 2026-12-04)

**Taisun's words (Claude Code chat, 2026-12-04):** "OK,I want you to use all of your design skills to design more modern UX UI design that still fits into the Amara style. Before you design anything I want to see the mock ups" — then, after the Round 3 mock-ups (11 Life, 12 Mind–Body, 13 Agents, 14 Neuro; canvas https://claude.ai/artifact/5SPyDCrn8miUfcAw7MT5WE, page Round 3): "Approved, build Life first".

**Built (mock-up 11, `src-console/life/OverviewView.tsx`, `life/glance/*`):**
- Layout: This week's plan | Coming up; Goals | Habits; Money, Last week, Training and neuro as three tiles; Amara's insight kept full width under them. Two columns down to a 760 px page, one column below.
- This week's plan (was "Today"): "N of M done" and a done bar for the plan's own actions, to-dos as rounded rows with 21 px checks, and an add bar that appends a plan action through `life_week_plan_set` (the plan holds five; the field says so when full). No new backend command.
- Coming up: one vertical timeline, "In 3 days · Sat Oct 31", closest first; three days or less in amber.
- Goals: one tile per goal (area, name, big %, pace bar with its tick, pace + countdown, amount, next milestone).
- Habits: one row each: name, the last 7 days as dots under weekday initials, the run, and Done / Not today as two icon buttons (`habit_mark`, same aria labels).
- Money: share of a usual month as the big number, a bar with a line where a usual month would be today, the amounts under it; buffer, saved and recurring kept.
- Last week: big numbers, sleep as hours and minutes with the change on the week before.
- Page opts into the scoped modern card surface (`data-modern`).

**Differences from the mock-up, on purpose:**
- No Amara's take card: the mock-up drew one, but Life › Overview has had no take since 6082d6c (Taisun's Dec 3 pick) and the standing rule is to keep the take exactly as it is.
- The section tabs stay above the headline (shared shell), not beside it.
- Training and neuro keeps the briefing's 7-day totals: there is no per-day series, so the mock-up's daily bars would be invented.
- Big numbers use the 34 px display size: the φ type scale tops out at 34 (decision 0042), the mock-up's 55 px is off it.
- Removed from the tile: the 28-day habit strip, the 12-week habit sparkline and the monthly spending sparkline (the mock-up shows 7 days and no sparklines).

**Tests updated on purpose (design changed):** Overview tile name "This week's plan", 7-day habit strip, sleep "7h 18m", money sentence; new unit test for the add bar.
