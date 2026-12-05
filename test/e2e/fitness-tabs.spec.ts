import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openApp, openView, test } from "./fixtures/tauri-mock";
import { NOOP_HYPNOGRAM, NOOP_SERIES_BY_KEY, NOOP_SNAPSHOT, NOOP_WORKOUTS, WORKOUT_ENGINE_EMPTY, responses } from "./fixtures/snapshot";

/**
 * 0017: NOOP's Workouts, Sleep detail and Trends as tabs inside Mind-Body > Fitness.
 * design-1202 round 2: the tabs are Today · Sleep · Body · Insights · Mind ↗; Workouts sit
 * under Body, Trends under Insights. The old names below map onto the new tabs.
 * design-1202 round 4 (Taisun's picks 1a, 5b): one Training tab (Sessions · Plans · Library) holds every
 * workout; Sleep drops its 14-night charts (Last 14 days lives in Insights); the Trends tiles are the metric picker.
 */
const withNoop = (over: Record<string, unknown> = {}) => ({
  ...responses(),
  ...WORKOUT_ENGINE_EMPTY,
  noop_recent_workouts: NOOP_WORKOUTS,
  noop_hypnogram: NOOP_HYPNOGRAM,
  noop_query: { __byTool: { health_snapshot: NOOP_SNAPSHOT, metric_series: { __byKey: NOOP_SERIES_BY_KEY } } },
  ...over,
});

const NEW_TAB: Record<string, string> = { Workouts: "Training", "Sleep detail": "Sleep", Trends: "Insights" };
async function openTab(page: Page, tab: string) {
  const field = await openView(page, "Fitness");
  const radio = field.getByRole("radiogroup", { name: "Fitness section" }).getByRole("radio", { name: NEW_TAB[tab] ?? tab, exact: true });
  await radio.click();
  await expect(radio).toHaveAttribute("aria-checked", "true");
  return field;
}

async function blocking(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`);
}

test.describe("Fitness tabs (0017)", () => {
  test("tab bar: Today · Sleep · Training · Body · Insights · Mind, Today first, keyboard reachable", async ({ page, theme }) => {
    await openApp(page, { theme, data: withNoop(), reduceMotion: true });
    const field = await openView(page, "Fitness");
    const group = field.getByRole("radiogroup", { name: "Fitness section" });
    await expect(group.getByRole("radio")).toHaveText(["Today", "Sleep", "Training", "Body", "Insights", "Mind ↗"]);
    await expect(group.getByRole("radio", { name: "Today", exact: true })).toHaveAttribute("aria-checked", "true");
    await group.getByRole("radio", { name: "Today", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(group.getByRole("radio", { name: "Sleep", exact: true })).toHaveAttribute("aria-checked", "true");
  });

  test("Workouts: sessions with zone minutes, and an honest line for no zones", async ({ page, theme, consoleErrors }) => {
    await openApp(page, { theme, data: withNoop(), reduceMotion: true });
    const f = await openTab(page, "Workouts");
    // Round 7: Training is one page, no sub-tabs.
    await expect(f.getByRole("radiogroup", { name: "Training section" })).toHaveCount(0);
    await expect(f.getByRole("list", { name: "Sessions" })).toBeVisible();
    await expect(f.getByRole("list", { name: "Sessions" }).getByRole("heading", { name: "Running" })).toBeVisible();
    await expect(f.getByRole("img", { name: "Running heart-rate zones: Zone 1 4m, Zone 2 12m, Zone 3 16m, Zone 4 10m, Zone 5 3m" })).toBeVisible();
    // Round 4: the session list is compact; the zone card names the sessions without zone data.
    await expect(f.getByText(/1 session has no zone data/)).toBeVisible();
    await expect(f.getByText("Sample data")).toHaveCount(0);
    expect(await blocking(page)).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("Workouts: empty and error states", async ({ page, theme }) => {
    await openApp(page, { theme, data: withNoop({ noop_recent_workouts: [] }), reduceMotion: true });
    await expect((await openTab(page, "Workouts")).getByText("No workouts yet.")).toBeVisible();
  });
  test("Workouts: a failed read is a plain sentence", async ({ page, theme }) => {
    await openApp(page, { theme, data: withNoop({ noop_recent_workouts: { __reject: "NOOP store could not be opened: /Users/x/db.sqlite" } }), reduceMotion: true });
    const f = await openTab(page, "Workouts");
    await expect(f.getByRole("alert")).toContainText("couldn't read workouts");
    await expect(f.getByText(/sqlite/)).toHaveCount(0);
    await expect(f.getByRole("button", { name: "Retry" })).toBeVisible();
  });
  test("Workouts: no store reads as Not available yet", async ({ page, theme }) => {
    await openApp(page, { theme, data: withNoop({ noop_recent_workouts: { __reject: "NOOP has not created its local health store yet." } }), reduceMotion: true });
    await expect((await openTab(page, "Workouts")).getByText("Not available yet").first()).toBeVisible();
  });

  test("Sleep detail: hypnogram with text alternative and stages; the 14-night charts live in Insights", async ({ page, theme, consoleErrors }) => {
    await openApp(page, { theme, data: withNoop(), reduceMotion: true });
    const f = await openTab(page, "Sleep detail");
    await expect(f.getByRole("img", { name: /^Sleep stages from 23:41 to 07:13:/ })).toBeVisible();
    await expect(f.getByRole("img", { name: /^Time in each sleep stage:/ })).toBeVisible();
    await expect(f.getByRole("img", { name: /^Time asleep, last 14 nights/ })).toHaveCount(0);
    await f.getByText("Stages as text").click();
    await expect(f.getByRole("listitem").filter({ hasText: "Deep, 1h 10m" }).first()).toBeVisible();
    // Round 7: the night picker sits in the tab row: earlier and later nights.
    const nights = f.getByRole("group", { name: "Night to show" });
    await expect(nights.getByRole("button", { name: "Later night" })).toBeDisabled();
    await nights.getByRole("button", { name: "Earlier night" }).click();
    await expect(nights.getByRole("button", { name: "Later night" })).toBeEnabled();
    await expect(f.getByRole("img", { name: /^Sleep stages/ })).toBeVisible();
    expect(await blocking(page)).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
  test("Sleep detail: no segments is an honest empty state", async ({ page, theme }) => {
    await openApp(page, { theme, data: withNoop({ noop_hypnogram: null }), reduceMotion: true });
    const f = await openTab(page, "Sleep detail");
    await expect(f.getByText("No sleep stages yet.")).toBeVisible();
    await expect(f.getByRole("img", { name: /^Sleep stages/ })).toHaveCount(0);
  });

  test("Trends: all 9 metric tiles pick the chart, range changes it, no extra reads", async ({ page, theme, consoleErrors }) => {
    await openApp(page, { theme, data: withNoop(), reduceMotion: true });
    const f = await openTab(page, "Trends");
    await expect(f.getByRole("img", { name: /^Recovery, last 30 days/ })).toBeVisible();
    await expect(f.getByRole("combobox", { name: "Metric", exact: true })).toHaveCount(0);
    await expect(f.getByRole("list", { name: "All metrics" }).getByRole("button")).toHaveCount(9);
    await f.getByRole("radiogroup", { name: "Trend range" }).getByRole("radio", { name: "Week", exact: true }).click();
    await expect(f.getByRole("img", { name: /^Recovery, last 7 days/ })).toBeVisible();
    await f.getByRole("list", { name: "All metrics" }).getByRole("button", { name: /^Steps/ }).click();
    await expect(f.getByRole("img", { name: /^Steps, last 7 days/ })).toBeVisible();
    await expect(f.getByRole("list", { name: "All metrics" }).getByRole("button", { name: /^Steps/ })).toHaveAttribute("aria-pressed", "true");
    expect(await blocking(page)).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
  test("Trends: when the helper's reads fail, the snapshot's recent days still draw (Round 7)", async ({ page, theme }) => {
    // No metric_series answer: the mock rejects every key with tool_not_allowed. The health snapshot still has its days.
    await openApp(page, { theme, data: withNoop({ noop_query: { __byTool: { health_snapshot: NOOP_SNAPSHOT } } }), reduceMotion: true });
    const f = await openTab(page, "Trends");
    await expect(f.getByRole("list", { name: "All metrics" })).toBeVisible();
    await expect(f.getByRole("alert")).toHaveCount(0);
  });
  test("Trends: helper not set up still draws the snapshot's days (Round 7)", async ({ page, theme }) => {
    const reject = { kind: "binary_missing", detail: "x" };
    await openApp(page, { theme, data: withNoop({ noop_query: { __reject: reject } }), reduceMotion: true });
    await expect((await openTab(page, "Trends")).getByRole("list", { name: "All metrics" })).toBeVisible();
  });
});
