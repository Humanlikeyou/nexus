import { expect, openApp, openView, test } from "./fixtures/tauri-mock";
import { R3_DATA } from "./fixtures/round3";

/** Taisun 2026-12-05: Insights › What moves you › Log today. Yes / No are plain buttons; a tap saves in place
 * (the list never blanks or reloads) and shows the pressed answer. */
test("Log today: Yes / No save in place, the card never blanks", async ({ page, theme }) => {
  await openApp(page, { theme, data: { ...R3_DATA, noop_journal_log: null }, reduceMotion: true });
  const f = await openView(page, "Fitness");
  await f.getByRole("radiogroup", { name: "Fitness section" }).getByRole("radio", { name: "Insights", exact: true }).click();
  await f.getByRole("radiogroup", { name: "Insights section" }).getByRole("radio", { name: "What moves you", exact: true }).click();
  const list = f.getByRole("list", { name: "Today's questions" });
  const group = list.getByRole("group").first();
  const yes = group.getByRole("button", { name: "Yes" });
  const no = group.getByRole("button", { name: "No" });
  await expect(yes).toBeEnabled();
  const before = await list.getByRole("listitem").count();
  await no.click();
  await expect(no).toHaveAttribute("aria-pressed", "true");
  await expect(list.getByRole("listitem")).toHaveCount(before);
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await expect(no).toHaveAttribute("aria-pressed", "false");
  await expect(list.getByRole("listitem")).toHaveCount(before);
  await expect(f.getByRole("status").filter({ hasText: /^Saved: / })).toBeVisible();
});
