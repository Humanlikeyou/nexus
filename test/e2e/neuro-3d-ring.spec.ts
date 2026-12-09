import AxeBuilder from "@axe-core/playwright";
import { activeField, expect, navButton, openApp, test } from "./fixtures/tauri-mock";
import { responses } from "./fixtures/snapshot";

/** Prompt 33 (mock-up 01): the Brainwave rings card. The last session's bands as a donut against your usual (dots), the live
 *  rings beside it, and the last session's shares as chips; the donut's label is its text alternative. */
const sess = (i: number, b: number[]) => ({ id: `b${i}`, device_type: "muse", start: `2026-11-${String(10 + i).padStart(2, "0")}T21:00:00+09:00`, end: `2026-11-${String(10 + i).padStart(2, "0")}T21:20:00+09:00`, duration_secs: 1200, data_points: 100, summary: { avg_focus: 0.6, avg_relaxation: 0.6 }, samples: { stepSecs: 5, focus: [50, 60], calm: [60, 62], bands: { delta: [b[0], b[0]], theta: [b[1], b[1]], alpha: [b[2], b[2]], beta: [b[3], b[3]], gamma: [b[4], b[4]] } } });
const SESS = [8, 7, 6, 5].map((i) => sess(i, [18 - i, 14, 20 + i, 24, 13]));

test("Neuro rings: the last session's band donut with a text alternative, the live rings at rest, axe serious/critical = 0", async ({ page, theme }) => {
  await openApp(page, { theme, reduceMotion: true, data: { ...responses(), list_sessions: SESS, get_muse_state: { connected: true, device_name: "Muse 2", streaming: false }, load_kv: null, save_kv: null } });
  await navButton(page, "Mind–Body").click();
  const field = activeField(page, "Mind–Body");
  await field.getByRole("radio", { name: "Neuro", exact: true }).click();
  await expect(field.getByRole("heading", { level: 1 })).toHaveText("Neuro");
  const rings = field.getByRole("region", { name: "Brainwave rings" });
  await expect(rings.getByRole("img", { name: /^Last session's band power: Delta \d+%, Theta \d+%, Alpha \d+%, Beta \d+%, Gamma \d+%$/ })).toBeVisible();
  await expect(rings.getByRole("list", { name: "Last session against your usual" }).getByRole("listitem")).toHaveCount(5);
  await expect(rings.getByRole("img", { name: "Live band power: not streaming" })).toContainText("at rest");
  await expect(rings.getByText("Not streaming")).toBeVisible();
  await page.waitForTimeout(500);
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});
