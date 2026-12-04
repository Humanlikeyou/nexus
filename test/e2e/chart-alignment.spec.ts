import type { Page } from "@playwright/test";
import { activeField, expect, navButton, openApp, openMore, openView, routeSettled, test } from "./fixtures/tauri-mock";

/** Every plot on Mind–Body shares one column: these edges are measured, so it can't drift by eye. */
const SIZES = [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 900, height: 620 }];
const TOLERANCE = 1;

type Box = { left: number; right: number };
// Sections and fitness columns are solid cards (design-1110 D2): their content starts at the card's padding edge (`inner`).
const boxes = (page: Page, selector: string) => page.locator(selector).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { left: r.left, right: r.right, inner: r.left + parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth), innerRight: r.right - parseFloat(c.paddingRight) - parseFloat(c.borderRightWidth), name: e.className.toString() || e.tagName }; }));
const sameEdges = (items: Box[], expected: Box, label: string) => {
  for (const item of items) {
    expect(Math.abs(item.left - expected.left), `${label}: left edge`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(item.right - expected.right), `${label}: right edge`).toBeLessThanOrEqual(TOLERANCE);
  }
};

async function openOverview(page: Page, theme: "light" | "dark") {
  await openApp(page, { theme });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.locator(".mb-band .mb-tile").first().waitFor();
  // Mock-up 12 (decision 0079 amendment): each card's detailed 0045 chart opens under "Show detailed chart".
  for (const summary of await field.locator(".mb-more > summary").all()) await summary.click();
  await field.locator(".mind-body__chart").first().waitFor();
  await routeSettled(page);
  return field;
}

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize(size); });

    // Round 3 mock-up 12 (decision 0079): the cards sit on a 12-column grid (Sleep | Trends, Training load | Week and
    // month, Also that day | Focus drivers; one column when narrow), each with its detailed chart opened under it.
    // Cards in one column share both edges, and every row head and plot stays inside its own card.
    test("Mind–Body: cards share their column's edges and every plot stays inside its card", async ({ page, theme }) => {
      await openOverview(page, theme);
      const card = async (area: string) => (await boxes(page, `.mb-card[data-area="${area}"]`))[0];
      // Sleep | Trends and Training load | Week and month share both column edges; Also that day | Focus drivers split 6/6.
      const left = (await Promise.all(["sleep", "load"].map(card))).filter(Boolean);
      const right = (await Promise.all(["trends", "compare"].map(card))).filter(Boolean);
      expect(left).toHaveLength(2);
      sameEdges(left, left[0], "left column");
      sameEdges(right, right[0], "right column");
      const also = await card("also"), drivers = await card("drivers");
      expect(Math.abs(also.left - left[0].left), "also left").toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(drivers.right - right[0].right), "drivers right").toBeLessThanOrEqual(TOLERANCE);
      for (const area of ["sleep", "trends", "load", "drivers"]) {
        const c = await card(area);
        for (const head of await boxes(page, `.mb-card[data-area="${area}"] .mb-row__head`)) expect(head.left - c.inner, `${area} row head`).toBeGreaterThanOrEqual(-TOLERANCE);
        for (const plot of await boxes(page, `.mb-card[data-area="${area}"] [data-plot], .mb-card[data-area="${area}"] .mind-body__chart`)) {
          expect(plot.left, `${area} plot left`).toBeGreaterThanOrEqual(c.inner - TOLERANCE);
          expect(plot.right, `${area} plot right`).toBeLessThanOrEqual(c.innerRight + TOLERANCE);
        }
      }
      const tiles = await boxes(page, ".mb-band > .mb-tile");
      expect(tiles).toHaveLength(2);
    });

    test("Mind–Body: nothing overflows its plot", async ({ page, theme }) => {
      await openOverview(page, theme);
      const inside = await page.locator(".mind-body__chart").evaluateAll((charts) => charts.map((chart) => {
        const box = chart.getBoundingClientRect();
        return [...chart.querySelectorAll(".mind-body__dot, path")].every((el) => { const r = el.getBoundingClientRect(); return r.width === 0 || (r.left >= box.left - .5 && r.right <= box.right + .5); });
      }));
      expect(inside.length).toBeGreaterThanOrEqual(1);
      expect(inside.every(Boolean)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
    });

    test("Fitness: rings and detail rows share three columns", async ({ page, theme }) => {
      await openApp(page, { theme });
      await openView(page, "Fitness");
      await openMore(page);
      const cards = await boxes(page, ".fitness__row--today > *");
      expect(cards).toHaveLength(3);
      // design-1111r B: each card's lead number starts on its card's content edge.
      const leads = await boxes(page, ".fitness__row--today .rx__num, .fitness__row--today .sleep-dawn__dur");
      expect(leads).toHaveLength(3);
      for (const [i, lead] of leads.entries()) expect(Math.abs(lead.left - cards[i].inner), "lead number on its column").toBeLessThanOrEqual(TOLERANCE);
      // Tiles on the field share the three columns; tiles inside a card start at that card's content edge.
      const tiles = await boxes(page, ".fitness__tiles:not(.ui-card .fitness__tiles) > *");
      const nested = await page.locator(".ui-card .fitness__tiles").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => {
        const card = e.closest(".ui-card")!; const c = getComputedStyle(card);
        return { tile: (e.firstElementChild as HTMLElement).getBoundingClientRect().left, inner: card.getBoundingClientRect().left + parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth) };
      }));
      for (const n of nested) expect(Math.abs(n.tile - n.inner), "tile on its card's edge").toBeLessThanOrEqual(TOLERANCE);
      for (const tile of tiles) expect(Math.min(...cards.map((card) => Math.abs(card.left - tile.left))), "tile on a column").toBeLessThanOrEqual(TOLERANCE);
    });
  });
}
