import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, routeSettled, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";
import { richLife } from "./fixtures/life-rich";

/** Life › Overview, "Life at a glance" (direction A, Taisun's pick Dec 3 2026), end to end against the mocked backend.
 *  NOW is Wed 2026-10-28 14:00 JST. */
type Call = { cmd: string; args?: Record<string, unknown> };
const calls = (page: Page, cmd: string) => page.evaluate((c) => ((window as unknown as { __E2E_CALLS: Call[] }).__E2E_CALLS).filter((x) => x.cmd === c), cmd);
const waitCall = async (page: Page, cmd: string, n = 1) => { await expect.poll(async () => (await calls(page, cmd)).length).toBeGreaterThanOrEqual(n); return (await calls(page, cmd))[n - 1].args ?? {}; };
async function overview(page: Page) {
  await navButton(page, "Life").click();
  await routeSettled(page).catch(() => undefined);
  const field = activeField(page, "Life");
  await expect(field.getByRole("heading", { level: 1, name: "Life" })).toBeVisible();
  return field;
}
const tile = (field: ReturnType<typeof activeField>, name: string) => field.getByRole("region", { name, exact: true });

test("rich data: summary line, goals with pace, habits with streaks, a de-duplicated to-do, dates, honest money; axe clean", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, reduceMotion: true, data: richLife() as never });
  const field = await overview(page);
  await expect(field.getByText("2 of 5 goals on pace · 1 of 5 habits done today")).toBeVisible();
  await expect(field.getByText("Next up: Rent due, in 3 days")).toBeVisible();

  const today = tile(field, "This week's plan"); // mock-up 11 (decision 0078): the Today tile became This week's plan
  await expect(today).toContainText("Finish the pricing section and get the long run in");
  // "Run 10 km on Saturday" is a plan action and g1's next action: once.
  await expect(today.getByRole("list", { name: "To do" }).locator("li", { hasText: "Run 10 km on Saturday" })).toHaveCount(1);
  // Five rows (mock-up 11 card length): the rest, done ones included, are one click away.
  await expect(today.getByRole("list", { name: "To do" }).locator(":scope > li:not(.lg-more)")).toHaveCount(5);
  await today.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await expect(today.getByRole("checkbox", { name: "Untick: Pay rent" })).toBeChecked();

  const goals = tile(field, "Goals").getByRole("list", { name: "Goal progress" });
  // Three tiles (mock-up 11): the week's focus goal first, then goals behind, soonest deadline first.
  await expect(goals.locator(":scope > li")).toHaveCount(3);
  await expect(goals.locator(":scope > li").first()).toContainText("Launch the TaiyoSkin landing page");
  await expect(goals).toContainText("Behind");
  await expect(tile(field, "Goals")).toContainText("2 more in Goals & projects");
  // The roadmap is empty in the mock, so the dated project milestone shows as the goal's next milestone.
  await expect(goals).toContainText("Next: Long run 30 km · Nov 8");
  await expect(goals).toContainText("Next: Pricing section · Nov 4");

  const habits = tile(field, "Habits");
  await expect(habits.getByRole("list", { name: "Habits" }).locator(":scope > li")).toHaveCount(5);
  await expect(habits.getByRole("list", { name: /Meditate, last 7 days/ }).locator("li")).toHaveCount(7);
  await expect(habits).toContainText("6days"); // the run, "6 days" (mock-up 11)
  await expect(habits).toContainText("day with no record ends a streak");

  const dates = tile(field, "Coming up").getByRole("list", { name: "Coming up" });
  await expect(dates).toContainText("Rent due");
  await expect(dates).not.toContainText("Run 300 km this year"); // a goal deadline shows on its goal

  const money = tile(field, "Money, this month");
  await expect(money).toContainText("187k");
  await expect(money).toContainText("vs a usual month (232k JPY)");
  await expect(money).toContainText("Recurring");
  await expect(money).not.toContainText(/Subscriptions|Bills|Left after/);

  await expect(tile(field, "Last week")).toContainText("7h 18m"); // 7.3 h, written as hours and minutes (mock-up 11)
  await expect(tile(field, "Training and neuro")).toContainText("58");
  await expect(tile(field, "Amara's insight")).toContainText("hasn't moved in 12 days");
  await expect(field).not.toContainText("couldn't be read");

  await page.waitForTimeout(300);
  const r = await new AxeBuilder({ page }).include(".lg-page").analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

// Taisun 2026-12-10 (decision 0088): on a wide window the tab bar sat beside the title and covered long titles on the other
// Life tabs, so it keeps its own row, right-aligned above the header, on every tab and width.
test("mock-up 11 header: eyebrow, the 40 px Life, one tab bar in its own row above it, and Amara's take under it", async ({ page, theme }) => {
  await page.setViewportSize({ width: 1728, height: 1100 });
  await page.addInitScript(() => localStorage.setItem("nexus.sampleAdapters", "1"));
  await openApp(page, { theme, reduceMotion: true, data: richLife() as never });
  const field = await overview(page);
  const hero = field.locator(".lg-hero");
  await expect(hero).toContainText("Life · Overview");
  await expect(field.getByRole("radiogroup", { name: "Life view" })).toHaveCount(1);
  await expect(field.getByRole("radio", { name: "Overview", exact: true })).toHaveAttribute("aria-checked", "true");
  const heroBox = (await hero.boundingBox())!, barBox = (await field.getByRole("radiogroup", { name: "Life view" }).boundingBox())!;
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(heroBox.y + 1);
  expect(barBox.x + barBox.width).toBeGreaterThan(heroBox.x + heroBox.width - 40); // right-aligned
  // No Life tab puts its title or first card under the bar.
  for (const tab of ["Goals & projects", "Briefings", "Dates & deadlines"]) {
    await field.getByRole("radio", { name: tab, exact: true }).click();
    const bar = (await field.getByRole("radiogroup", { name: "Life view" }).boundingBox())!;
    const first = (await field.locator(".page-inset > *:not(dialog)").first().boundingBox())!;
    expect(bar.y + bar.height, tab).toBeLessThanOrEqual(first.y + 1);
  }
  await field.getByRole("radio", { name: "Overview", exact: true }).click();
  const take = field.getByRole("region", { name: /^Amara's take/ }).first();
  await expect(take).toBeVisible();
  const takeBox = (await take.boundingBox())!, planBox = (await tile(field, "This week's plan").boundingBox())!;
  expect(takeBox.y).toBeGreaterThan(heroBox.y + heroBox.height - 1);
  expect(planBox.y).toBeGreaterThan(takeBox.y);
  await field.getByRole("radio", { name: "Habits & routines", exact: true }).click();
  await expect(field.getByRole("radio", { name: "Habits & routines", exact: true })).toHaveAttribute("aria-checked", "true");
});

test("a habit marked and a plan action ticked save through the existing commands; links open the drill-downs", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, reduceMotion: true, data: richLife() as never });
  const field = await overview(page);
  await tile(field, "Habits").getByRole("button", { name: "Done today: Stretch" }).click();
  expect(await waitCall(page, "habit_mark")).toEqual({ habitId: "h2", day: "2026-10-28", done: true, source: "manual" });
  await expect(field.getByText("Marked “Stretch” done today.")).toBeVisible();

  await tile(field, "This week's plan").getByRole("checkbox", { name: "Tick: Pricing section copy" }).click();
  const saved = await waitCall(page, "life_week_plan_set");
  expect((saved.plan as { actions: Array<{ text: string; done: boolean }> }).actions[0]).toMatchObject({ text: "Pricing section copy", done: true });
  // Goal next actions and tasks aren't plan actions: no tick, but a + adds one to the plan (Taisun 2026-12-10).
  await expect(tile(field, "This week's plan").getByRole("checkbox", { name: /Print residence card/ })).toHaveCount(0);

  await tile(field, "Goals").getByRole("button", { name: "All goals ›" }).click();
  await expect(field.getByRole("radio", { name: "Goals & projects", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(consoleErrors).toEqual([]);
});

test("one failing source blanks only its own tile", async ({ page, theme }) => {
  await openApp(page, { theme, reduceMotion: true, data: richLife() as never, failing: ["money_summary_read", "briefing_daily_read"] });
  const field = await overview(page);
  await expect(tile(field, "Money, this month")).toContainText("Your money summary couldn't be read just now");
  await expect(tile(field, "Training and neuro")).toContainText("Today's briefing couldn't be read just now");
  await expect(tile(field, "Goals")).toContainText("Pace couldn't be read just now");
  for (const name of ["This week's plan", "Habits", "Coming up", "Last week"]) await expect(tile(field, name)).not.toContainText("couldn't be read");
  await expect(field.getByText("5 active goals · 1 of 5 habits done today")).toBeVisible();
});

test("first run: each tile has a plain-language empty state and nothing crashes", async ({ page, theme, consoleErrors }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const bare = { ...responses(), read_goals: [], life_areas: [], list_terrence_projects: [], read_tasks: [], life_date_list: [], life_week_plan_get: null, money_summary_read: null, weekly_review_read: null, workout_week_summary: null, briefing_daily_read: null, life_insight: { recommendation: null, nudged: false, held: null } };
  await openApp(page, { theme, reduceMotion: true, data: bare as never });
  const field = await overview(page);
  await expect(field.getByText("Your life, at a glance")).toBeVisible();
  for (const [name, text] of [["This week's plan", "Nothing planned yet"], ["Goals", "No active goals yet"], ["Habits", "No habits yet"], ["Coming up", "Nothing dated coming up"], ["Money, this month", "No statement imported yet"], ["Last week", "isn't ready yet"], ["Training and neuro", "isn't built yet"]] as const) {
    await expect(tile(field, name)).toContainText(text);
  }
  await tile(field, "Habits").getByRole("button", { name: "Add your first habit ›" }).click();
  await expect(field.getByRole("radio", { name: "Habits & routines", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(errors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("Personal money never shows an unrendered value in a card title", async ({ page, theme }) => {
  await openApp(page, { theme, reduceMotion: true, data: richLife() as never });
  await overview(page);
  const field = activeField(page, "Life");
  await field.getByRole("radio", { name: "Personal money", exact: true }).click();
  await routeSettled(page).catch(() => undefined);
  await expect(field.getByRole("heading", { level: 1, name: "Personal money" })).toBeVisible();
  await expect(field).not.toContainText("[object Object]");
});
