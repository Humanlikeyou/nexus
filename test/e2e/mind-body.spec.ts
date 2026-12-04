import fs from "node:fs";
import { activeField, expect, navButton, openApp, openSettingsTab, test, openMore } from "./fixtures/tauri-mock";
import { NOOP_HYPNOGRAM, responses } from "./fixtures/snapshot";

const SHOTS = process.env.MIND_BODY_SHOTS; // e.g. /tmp/mind-body-shots (screenshots only when set)
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test.describe("Mind–Body", () => {
  test("data state: three panels, readiness, n and disclaimer", async ({ page, theme, consoleErrors }) => {
    await openApp(page, { theme });
    await navButton(page, "Mind–Body").click();
    const f = activeField(page, "Mind–Body");
    await expect(f.getByRole("heading", { level: 1 })).toHaveText("Mind–Body");
    await openMore(page);
    // Round 3 mock-up 12 (decision 0079): the 0045 charts are back as cards (decision 0077), under the readiness band.
    for (const name of ["Readiness", "Sleep", "Trends against your usual", "Training load", "Week and month", "Also that day", "Focus drivers"]) await expect(f.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    // Each card's detailed 0045 chart is one click away (decision 0079 amendment, "Mock-up exactly").
    await expect(f.locator(".mb-more > summary")).toHaveCount(5);
    for (const summary of await f.locator(".mb-more > summary").all()) await summary.click();
    await expect(f.getByRole("heading", { level: 3, name: "Session body context" })).toBeVisible();
    await expect(f.getByLabel(/^Readiness: (High|Moderate|Low)$/)).toBeVisible();
    await expect(f.getByLabel(/^Recovery \d+%$/)).toBeVisible();
    const band = f.locator(".mb-band");
    for (const stat of ["HRV", "Resting heart rate", "Respiratory rate"]) await expect(band.getByText(stat, { exact: true })).toBeVisible();
    await expect(f.locator(".mb-take").getByRole("region", { name: "Amara's take" })).toBeVisible();
    await expect(f.locator(".r3-hero")).toContainText("Mind–Body · Overview");
    await expect(f.getByText("Collecting data: 1/15 sessions")).toBeVisible();
    await expect(f.getByText("n = 1 matched sessions")).toBeVisible();
    await expect(f.getByText("Correlation, not causation.")).toBeVisible();
    await expect(f.getByText("Personal estimates, not medical data.").last()).toBeVisible();
    expect(consoleErrors).toEqual([]);
    await shot(page, `data-${theme}`);
  });

  test("Sleep card: the night's real stages as a timeline (mock-up 12), totals only when there's no stage timing", async ({ page, theme }) => {
    await openApp(page, { theme, reduceMotion: true, data: { ...responses(), noop_hypnogram: NOOP_HYPNOGRAM } as never });
    await navButton(page, "Mind–Body").click();
    const sleep = activeField(page, "Mind–Body").locator('.mb-card[data-area="sleep"]');
    const lanes = sleep.locator(".mb-lanes[data-timeline]");
    await expect(lanes).toBeVisible();
    await expect(lanes.locator(".mb-lanes__lane")).toHaveCount(4);
    // NOOP_HYPNOGRAM: 9 segments, 2 of them deep, 1 awake.
    await expect(lanes.locator('span[data-tone="deep"]')).toHaveCount(2);
    await expect(lanes.locator('span[data-tone="awake"]')).toHaveCount(1);
    await expect(sleep).toContainText("Last night · 23:41 to 07:13");
    await expect(sleep.getByRole("button", { name: /Show detailed chart/ }).or(sleep.locator(".mb-more > summary"))).toBeVisible();
  });

  test("Sleep card without stage timing: lanes show totals and say so", async ({ page, theme }) => {
    await openApp(page, { theme, reduceMotion: true });
    await navButton(page, "Mind–Body").click();
    const sleep = activeField(page, "Mind–Body").locator('.mb-card[data-area="sleep"]');
    await expect(sleep.locator(".mb-lanes")).toBeVisible();
    await expect(sleep.locator(".mb-lanes[data-timeline]")).toHaveCount(0);
    await expect(sleep.getByRole("img", { name: /no stage timing for this night/ })).toBeVisible();
  });

  test("binary_missing: setup steps in .subsystem-inactive", async ({ page, theme }) => {
    const data = { ...responses(), noop_query: { __reject: { kind: "binary_missing", detail: "NOOP isn't installed. Build it with swift build -c release, then set its path in Settings." } } };
    await openApp(page, { theme, data });
    await navButton(page, "Mind–Body").click();
    const f = activeField(page, "Mind–Body");
    const inactive = f.locator(".subsystem-inactive");
    await expect(inactive).toBeVisible();
    await expect(inactive).toContainText("Amara's health reader isn't set up on this Mac yet.");
    await expect(inactive).not.toContainText("NOOP");
    await expect(f.getByRole("button", { name: "Check again" })).toBeVisible();
    await shot(page, `inactive-${theme}`);
  });

  test("bad_output: retry state, no crash", async ({ page, theme }) => {
    const data = { ...responses(), noop_query: { __reject: { kind: "bad_output", detail: "x" } } };
    await openApp(page, { theme, data });
    await navButton(page, "Mind–Body").click();
    const f = activeField(page, "Mind–Body");
    await expect(f.getByText("Couldn't load this chart.")).toBeVisible();
    await expect(f.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  // Round 4 (Taisun's pick 4a): the WHOOP connection paths live once, in Settings › Health data.
  test("Settings › Health data › WHOOP connection", async ({ page, theme }) => {
    await openApp(page, { theme });
    const f = await openSettingsTab(page, "Health data");
    await openMore(page);
    await expect(f.getByRole("radio", { name: "Health sync (recommended)" })).toHaveAttribute("aria-checked", "true");
    await f.getByLabel("Health reader path").fill("relative/noop");
    await expect(f.getByText("Use a full path that starts with /.")).toBeVisible();
    await f.locator("#noop-settings").scrollIntoViewIfNeeded();
    if (SHOTS) await f.locator("#noop-settings").screenshot({ path: `${SHOTS}/settings-${theme}.png` });
  });
});
