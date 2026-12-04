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

## Amendment (Taisun, 2026-12-04, after the 13:36 install)

**Taisun's words:** "It good but not exactly like the mockup. And it's missing the Amara take section from the mock up" — then: "And the length of the cards compared to the mockup are not the same. Fix that. Also when I go on the page I want some animation like the cards fade in and slide up at slightly different speeds when I click on the overview tab".

- **Amara's take is back on Life › Overview**, under the header (`PageTake surface="goals"`, the Life take generator), as the mock-up shows. This reverses the Dec 3 removal for Overview only; the other Life tabs still carry no take. The card itself is unchanged.
- **Header as in the mock-up:** "Life · Overview" eyebrow, "Life" as the 40 px headline, the summary line under it. Life's section tabs (the shell's own bar, one bar) sit to the right of the headline on windows 1600 px and wider and keep their place above it on narrower ones. Overview uses the mock-up's wider column (up to 1330 px).
- **Card lengths as in the mock-up:** five plan rows (the rest behind "Show N more"), the priority on one line, four dates (plus "N more in Dates & deadlines"), three goal tiles filling the row (the week's focus, then goals behind, soonest deadline first; plus "N more in Goals & projects"). Habit runs read "6 days".
- **Entrance motion:** the header, the take and every card fade in and slide up 21 px, each with its own duration (0.52–0.8 s) and a staggered start (up to 0.48 s), every time Overview opens. Off under reduced motion (system or Amara's setting).

## Amendment 2 (Taisun, 2026-12-04, 14:5x)

**Taisun's words:** "Line up the other pages in life with the overview" — "and ensure all those pages are wired properly and pulling the appropriate data" — "and add the animation similar to the life overview page".

- **One Life column:** Goals & projects, Habits & routines, Weekly review, Briefings, Dates & deadlines and Personal money use Overview's wider column (up to 1330 px), and the Life tab bar sits on the same edge (`life/life.css`). Other hosts keep the shared column.
- **Entrance on every Life tab:** the headline and each block fade in and slide up 21 px, 0.52–0.8 s, staggered 55 ms apart; dialogs are left alone; off under reduced motion.
- **Wiring:** every command the Life tabs call is registered; sample mode is off in the installed app. One real gap was found and fixed in its own commit: the daily table (Patterns, the weekly review, Life › Last week) had no sleep, HRV or recovery after 2026-05-26 because NOOP Local Access's `metric_series` reads `metricSeries`, which only the WHOOP export fills. It now also reads NOOP's `dailyMetric` (the same rows Fitness reads).
