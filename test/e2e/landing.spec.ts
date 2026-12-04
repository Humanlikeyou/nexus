import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { activeField, emulateDisplay, expect, navButton, openApp, test, type Theme } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Home landing page: the lens shows the real voice state. LANDING_SHOTS=<dir> saves screenshots (blur on). */
const STATE = "amara-voice://state";
const LEVEL = "amara-voice://level";
const SMALL = { width: 900, height: 620 };
const WIDE = { width: 1280, height: 800 };
const STATUS = responses().voice_status as Record<string, unknown>;
const voice = (over: Record<string, unknown>) => ({ ...responses(), voice_status: { ...STATUS, ...over } });
const waiting = voice({ state: "idle" });
const stopped = voice({ running: false, state: "stopped", pid: null, rss_mb: null });

const emit = (page: Page, event: string, payload: Record<string, unknown>) =>
  page.evaluate(([e, p]) => (window as unknown as { __E2E_EMIT: (e: unknown, p: unknown) => void }).__E2E_EMIT(e, { ts: Date.now(), ...p }), [event, payload] as const);
const lens = (page: Page) => page.locator('.amara-lens[data-size="320"]');
const line = (page: Page) => page.locator(".landing__line");
const NAV = ["Today", "Life", "Mind–Body", "Enterprise", "Agents", "Smart home", "Settings"]; // decision 0009

/** e2e Chromium reports reduced transparency; force it off so shots show the real look. */
async function realLook(page: Page, theme: Theme) {
  await emulateDisplay(page, theme, "no-preference");
}

test("Landing: launch opens the lens with no sidebar, toolbar or footer, and the buttons replace them", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, data: waiting });
  await expect(lens(page)).toBeVisible();
  await expect(page.locator("nav.system-constellation")).toHaveCount(0);
  await expect(page.locator(".field-clock")).toHaveCount(0);
  await expect(page.locator(".landing__nav").getByRole("button")).toHaveText(NAV);
  await expect(activeField(page, "Home").getByRole("heading", { level: 1 })).toHaveText("Command Center");
  expect(consoleErrors).toEqual([]);
});

test("Landing: launch ignores anything left in storage and lands on the lens", async ({ page, theme }) => {
  await page.addInitScript(() => { sessionStorage.setItem("amara.business.view", "revenue"); });
  await openApp(page, { theme, data: waiting });
  await expect(lens(page)).toBeVisible();
});

test("Landing: running and waiting for the wake word glows as listening, though the feed says idle", async ({ page, theme }) => {
  await openApp(page, { theme, data: waiting });
  await emit(page, STATE, { state: "idle" });
  await expect(lens(page)).toHaveAttribute("data-state", "listening");
  await expect(line(page)).toHaveText("Amara is listening");
});

test("Landing: thinking and speaking drive the big lens live", async ({ page, theme }) => {
  await openApp(page, { theme, data: waiting });
  await expect(lens(page)).toHaveAttribute("data-state", "listening");
  await emit(page, STATE, { state: "thinking" });
  await expect(lens(page)).toHaveAttribute("data-state", "thinking");
  await expect(line(page)).toHaveText("Amara is thinking");
  await emit(page, STATE, { state: "speaking", utteranceId: "u1" });
  await expect(line(page)).toHaveText("Amara is speaking");
  for (let i = 0; i < 12; i++) { await emit(page, LEVEL, { rms: 1, peak: 1, state: "speaking", utteranceId: "u1" }); await page.waitForTimeout(33); }
  await expect.poll(() => lens(page).evaluate((el) => Number((el as HTMLElement).style.getPropertyValue("--lens-scale")))).toBeGreaterThan(1.05);
  await emit(page, STATE, { state: "idle" });
  await expect(lens(page)).toHaveAttribute("data-state", "listening");
  await expect(page.getByTestId("amara-voice-announcer")).toHaveText("Amara is listening");
});

test("Landing: voice off is dim and says so, even if a stale feed says otherwise", async ({ page, theme }) => {
  await openApp(page, { theme, data: stopped });
  await expect(line(page)).toHaveText("Amara's voice is off");
  await expect(lens(page)).toHaveAttribute("data-state", "idle");
  await emit(page, STATE, { state: "speaking" });
  await page.waitForTimeout(100);
  await expect(lens(page)).toHaveAttribute("data-state", "idle");
  await emit(page, STATE, { state: "error", reason: "unavailable" });
  await expect(line(page)).toHaveText("Amara's voice is off");
  const dim = await lens(page).locator(".amara-lens__core").evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(dim).toBeLessThan(.3);
});

test("Landing: other honest states", async ({ page, theme }) => {
  await openApp(page, { theme, data: voice({ installed: false, running: false, state: "not_installed" }) });
  await expect(line(page)).toHaveText("Amara Voice isn't set up");
  await expect(lens(page)).toHaveAttribute("data-state", "idle");
});

test("Landing: an unreachable status shows the error state, never a glow", async ({ page, theme }) => {
  await openApp(page, { theme, failing: ["voice_status"] });
  await expect(line(page)).toHaveText("Checking Amara Voice…");
  await expect(line(page)).toHaveText("Can't reach Amara Voice", { timeout: 5000 });
  await expect(lens(page)).toHaveAttribute("data-state", "error");
});

test("Landing: a failed turn shows error, and says she is still listening", async ({ page, theme }) => {
  await openApp(page, { theme, data: voice({ state: "error" }) });
  await expect(lens(page)).toHaveAttribute("data-state", "error");
  await expect(line(page)).toHaveText("Her last reply failed. Amara is still listening.");
});

test("Landing: Today opens the dashboard, Home returns to the lens, ⌘1 and ⌘K work", async ({ page, theme, consoleErrors }) => {
  await openApp(page, { theme, data: waiting });
  await navButton(page, "Today").click();
  const today = activeField(page, "Today");
  await expect(today.getByRole("heading", { level: 1 })).toHaveText(/^Good (morning|afternoon|evening), Taisun$/);
  await expect(today.locator(".td-head__line")).toBeVisible();
  await expect(page.locator(".toolbar-location")).toHaveText("Today");
  await expect(lens(page)).toHaveCount(0);
  await navButton(page, "Home").click();
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("Meta+3");
  await expect(activeField(page, "Mind–Body").getByRole("heading", { level: 1 })).toHaveText("Mind–Body");
  await page.keyboard.press("Meta+1");
  await expect(lens(page)).toBeVisible();
  await page.keyboard.press("Meta+k");
  await page.getByRole("combobox", { name: "Search or ask Amara" }).fill("Home › Today");
  await page.keyboard.press("Enter");
  await expect(activeField(page, "Today").locator(".td-head__line")).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test("Landing: every button is keyboard reachable with the emerald focus ring", async ({ page, theme, browserName }) => {
  await openApp(page, { theme, data: waiting });
  const buttons = page.locator(".landing__nav").getByRole("button");
  // WebKit follows macOS: plain Tab skips buttons unless Keyboard navigation is on; Option+Tab always reaches them.
  const next = browserName === "webkit" ? "Alt+Tab" : "Tab";
  // design-1110b A: the Home chat sits between the lens and the buttons, so its controls come first in Tab order.
  for (let i = 0; i < 8 && !(await buttons.first().evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(next);
  await expect(buttons.first()).toBeFocused();
  for (const [i, name] of NAV.entries()) {
    if (i > 0) await page.keyboard.press(next);
    await expect(buttons.filter({ hasText: name })).toBeFocused();
  }
  const ring = await buttons.last().evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineStyle} ${s.outlineWidth} ${s.outlineOffset} ${s.outlineColor}`; });
  expect(ring).toBe("solid 3px 2px rgb(52, 199, 154)");
  await page.keyboard.press("Enter");
  await expect(activeField(page, NAV[NAV.length - 1])).toBeVisible(); // the last button (Settings, decision 0009)
});

// Nov 13: the take now stays on Home at every height (it used to vanish under 760px), so on short windows the lens gives way first: its floor is the 136px --landing-lens-min.
test("Landing: fits the window at every size with no clipping or page scroll", async ({ page, theme }) => {
  await openApp(page, { theme, data: waiting });
  for (const [width, height, min] of [[1280, 800, 320], [1440, 900, 320], [1920, 1080, 320], [1024, 700, 150], [900, 620, 136], [820, 600, 136], [1600, 600, 136]] as const) {
    await page.setViewportSize({ width, height });
    const box = (await lens(page).boundingBox())!;
    expect(box.width, `${width}×${height}`).toBeGreaterThanOrEqual(min);
    expect(box.width, `${width}×${height}`).toBeLessThanOrEqual(320);
    expect(box.y, `${width}×${height}`).toBeGreaterThanOrEqual(0);
    expect(box.x, `${width}×${height}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${width}×${height}`).toBeLessThanOrEqual(width);
    const scroll = await page.locator(".landing").evaluate((el) => ({ w: el.scrollWidth <= el.clientWidth, h: el.scrollHeight <= el.clientHeight }));
    expect(scroll, `${width}×${height}`).toEqual({ w: true, h: true });
    const last = (await page.locator(".landing__nav").getByRole("button").last().boundingBox())!;
    expect(last.y + last.height, `${width}×${height}`).toBeLessThanOrEqual(height);
    expect(last.x + last.width, `${width}×${height}`).toBeLessThanOrEqual(width);
  }
});

test("Landing: the seven buttons sit in one centred row at both window sizes", async ({ page, theme }) => {
  await openApp(page, { theme, data: waiting });
  for (const viewport of [WIDE, SMALL]) {
    await page.setViewportSize(viewport);
    const boxes = await Promise.all((await page.locator(".landing__nav").getByRole("button").all()).map(async (b) => (await b.boundingBox())!));
    expect(boxes).toHaveLength(7);
    expect(new Set(boxes.map((b) => b.y)).size, `${viewport.width}: one row`).toBe(1);
    // Centred under the lens, which sits in the larger golden section on a wide window.
    const stage = (await page.locator(".landing__stage").boundingBox())!;
    const left = boxes[0].x;
    const right = stage.x + stage.width - (boxes[6].x + boxes[6].width);
    expect(Math.abs(left - stage.x - right), `${viewport.width}: centred`).toBeLessThanOrEqual(1);
    expect(left, `${viewport.width}: side margin`).toBeGreaterThanOrEqual(24);
    const gaps = boxes.slice(1).map((b, i) => Math.round(b.x - (boxes[i].x + boxes[i].width)));
    expect(new Set(gaps).size, `${viewport.width}: even gaps`).toBe(1);
  }
});

test("Landing: reduced motion keeps the honest glow, with nothing running", async ({ page, theme }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page, { theme, data: waiting });
  await expect(lens(page)).toHaveAttribute("data-state", "listening");
  expect(await lens(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  const core = await lens(page).locator(".amara-lens__core").evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(core).toBeGreaterThan(.9);
});

test("Landing: reduced transparency stays dim when voice is off", async ({ page, theme }) => {
  await openApp(page, { theme, data: stopped });
  await expect(line(page)).toHaveText("Amara's voice is off");
  const core = await lens(page).locator(".amara-lens__core").evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(core).toBeLessThan(.3);
});

test("Landing: adds no blurred layer", async ({ page, theme }) => {
  await realLook(page, theme);
  await openApp(page, { theme, data: waiting });
  const blurred = await page.locator(".landing").evaluate((root) => [root, ...root.querySelectorAll("*")].filter((el) => {
    const s = getComputedStyle(el); return (s.backdropFilter || "none") !== "none";
  }).length);
  expect(blurred).toBe(0);
});

test("Landing: no serious or critical axe violations, listening or off", async ({ page, theme }) => {
  for (const data of [waiting, stopped]) {
    await openApp(page, { theme, data, reduceMotion: true });
    await expect(line(page)).not.toHaveText("Checking Amara Voice…");
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  }
});

test("Landing: stays the dark design in light theme too", async ({ page, theme }) => {
  await openApp(page, { theme, data: waiting });
  await expect(line(page)).toHaveCSS("color", "rgb(244, 241, 234)");
  await expect(page.locator(".landing__wordmark")).toHaveCSS("color", "rgb(199, 154, 98)");
  expect(await page.locator(".landing").evaluate((el) => getComputedStyle(el).backgroundImage)).toContain("radial-gradient");
});

test.describe("sign-off shots", () => {
  test.skip(() => !process.env.LANDING_SHOTS, "LANDING_SHOTS not set");
  test("six buttons 1280x800", async ({ page, theme }) => {
    await realLook(page, theme);
    await page.setViewportSize(WIDE);
    await openApp(page, { theme, data: waiting });
    await expect(line(page)).toHaveText("Amara is listening");
    await page.waitForTimeout(1900);
    await page.screenshot({ path: `${process.env.LANDING_SHOTS}/landing-six-1280x800-${theme}.png` });
  });
  for (const [name, data] of [["listening", waiting], ["voice-off", stopped]] as const) {
    for (const [size, viewport] of [["1280x800", WIDE], ["900x620", SMALL]] as const) {
      test(`${name} ${size}`, async ({ page, theme }) => {
        await realLook(page, theme);
        await page.setViewportSize(viewport);
        await openApp(page, { theme, data });
        await expect(line(page)).toHaveText(name === "listening" ? "Amara is listening" : "Amara's voice is off");
        await page.waitForTimeout(1900); // the listening ring at the top of its slow breath
        await page.screenshot({ path: `${process.env.LANDING_SHOTS}/landing-${name}-${size}-${theme}.png` });
      });
    }
  }
});

test.describe("Landing: the welcome", () => {
  const welcome = (page: Page) => page.locator(".landing__welcome");
  const recent = "2026-10-28T04:30:00.000Z";

  test("greeting, time, date and weather, on the golden section", async ({ page, theme }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, { theme });
    await expect(welcome(page).locator(".landing__greeting")).toHaveText(/Taisun/);
    await expect(welcome(page).locator(".landing__time")).toHaveText(/^\d{1,2}:\d{2} (AM|PM)$/);
    await expect(welcome(page).locator(".landing__date")).toHaveText(/^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}$/);
    await expect(welcome(page).locator(".landing__weather")).toContainText("18° Clear");
    const lens = (await page.locator(".landing .amara-lens").boundingBox())!;
    expect(lens.x + lens.width / 2).toBeCloseTo(1280 * .691, -2); // the middle of the larger 61.8% section
  });

  test("a brief's greeting wins, and a long one holds its place", async ({ page, theme }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, { theme, data: { ...responses(), home_brief: { greeting: "Good to see you this morning, Taisun.", weather: null, updatedAt: recent } } });
    const greeting = welcome(page).locator(".landing__greeting");
    await expect(greeting).toHaveText("Good to see you this morning, Taisun.");
    await expect(page.locator(".landing__weather")).toHaveCount(0);
    const text = (await greeting.boundingBox())!;
    const lens = (await page.locator(".landing .amara-lens").boundingBox())!;
    expect(text.x + text.width).toBeLessThan(lens.x);
  });

  test("no brief, old brief and partial weather show less, never a placeholder", async ({ page, theme }) => {
    await openApp(page, { theme, data: { ...responses(), home_brief: { greeting: "Old line", weather: { place: "Tokyo", tempC: 9, summary: "rain", highC: 10, lowC: 2 }, updatedAt: "2026-10-27T01:00:00.000Z" } } });
    await expect(welcome(page).locator(".landing__greeting")).not.toHaveText("Old line");
    await expect(page.locator(".landing__weather")).toHaveCount(0);
  });

  test("a missing field just drops out of the line", async ({ page, theme }) => {
    await openApp(page, { theme, data: { ...responses(), home_brief: { greeting: null, weather: { place: "Utsunomiya", tempC: 14, summary: "rain", highC: null, lowC: null }, updatedAt: recent } } });
    await expect(page.locator(".landing__weather")).toContainText("14° Rain");
    await expect(page.locator(".landing__weather")).toContainText("Utsunomiya");
    await expect(page.locator(".landing__weather")).not.toContainText("High");
  });

  test("the small window keeps everything, without crowding the lens", async ({ page, theme }) => {
    await page.setViewportSize({ width: 900, height: 620 });
    await openApp(page, { theme });
    await expect(welcome(page).locator(".landing__weather")).toBeVisible();
    const end = (await welcome(page).boundingBox())!;
    const stage = (await page.locator(".landing .amara-lens").boundingBox())!;
    expect(end.y + end.height).toBeLessThanOrEqual(stage.y + 1);
  });

  test("shows the live heart rate under the weather", async ({ page, theme }) => {
    await openApp(page, { theme, data: waiting });
    await realLook(page, theme);
    await expect(page.getByRole("img", { name: /^Heart rate \d+ beats per minute$/ })).toBeVisible();
    const trace = page.locator(".landing__trace");
    await expect(trace).toBeVisible();
    await expect(trace.locator(".landing__trace-line")).toHaveCount(1);
    expect(await trace.boundingBox()).toMatchObject({ width: 233, height: 55 });
    if (process.env.HR_SHOT) await page.screenshot({ path: process.env.HR_SHOT });
    await page.setViewportSize({ width: 900, height: 620 });
    await expect(trace).toBeHidden();
    await expect(page.locator(".landing__pulse")).toBeVisible();
    if (process.env.HR_SHOT) await page.screenshot({ path: process.env.HR_SHOT.replace(".png", "-small.png") });
  });
});

/** Taisun: Home must fit the window, never scroll. Worst case = the sample take (text, memory, chips, window line, today's one thing) plus the live heart trace. */
const NO_SCROLL_SIZES = [[1280, 800], [1024, 640], [900, 560]] as const;
for (const sample of [true, false]) {
  test(`Landing: ${sample ? "with a full take" : "with the take unwired"} it fits 1280×800, 1024×640 and 900×560 with no scrolling, nothing hidden that matters`, async ({ page, theme }) => {
    if (sample) await page.addInitScript(() => { localStorage.setItem("nexus.sampleAdapters", "1"); });
    await openApp(page, { theme, data: waiting, reduceMotion: true });
    // Settled: the take swaps height while it reads (that moment is transient and clips rather than scrolls).
    await expect(page.locator(".landing .take")).not.toHaveAttribute("data-state", "regenerating");
    for (const [width, height] of NO_SCROLL_SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      const m = await page.locator(".landing").evaluate((el) => {
        const r = (sel: string) => { const b = el.querySelector(sel)?.getBoundingClientRect(); return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } : null; };
        return { scrollH: el.scrollHeight, clientH: el.clientHeight, scrollW: el.scrollWidth, clientW: el.clientWidth, lens: r(".amara-lens"), take: r(".landing .take"), nav: r(".landing__nav"), hr: r(".landing__heart-rate") };
      });
      console.log(`MEASURE sample=${sample} ${width}x${height} ${theme} ${JSON.stringify(m)}`);
      const at = `${width}×${height}`;
      expect(m.scrollH, `${at}: no vertical scroll`).toBeLessThanOrEqual(m.clientH);
      expect(m.scrollW, `${at}: no horizontal scroll`).toBeLessThanOrEqual(m.clientW);
      expect(await page.locator(".landing").evaluate((el) => getComputedStyle(el).overflowY), at).toBe("hidden");
      await expect(lens(page), at).toBeVisible();
      await expect(page.locator(".landing .take"), at).toBeVisible();
      await expect(page.locator(".landing__heart-rate"), at).toBeVisible();
      await expect(page.locator(".landing__greeting"), at).toBeVisible();
      await expect(page.locator(".landing__date"), at).toBeVisible();
      const buttons = page.locator(".landing__nav").getByRole("button");
      await expect(buttons, at).toHaveCount(7);
      for (const b of await buttons.all()) {
        await expect(b, at).toBeVisible();
        const box = (await b.boundingBox())!;
        expect(box.y + box.height, `${at}: button inside window`).toBeLessThanOrEqual(height);
      }
      // Everything on screen stays inside the window: the take's bottom edge and the lens included.
      for (const sel of [".landing .take", ".amara-lens"]) {
        const box = (await page.locator(sel).first().boundingBox())!;
        expect(box.y, `${at} ${sel} top`).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, `${at} ${sel} bottom`).toBeLessThanOrEqual(height);
      }
    }
    // The clamp is visual only: the full take text is still in the page for screen readers.
    if (sample) {
      const body = page.locator(".landing .take__body").first();
      const full = (await body.textContent())!.trim();
      expect(full.length).toBeGreaterThan(40);
      expect(await body.evaluate((el) => el.textContent!.trim().length)).toBe(full.length);
    }
    await page.setViewportSize({ width: 1024, height: 640 });
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  });
}
