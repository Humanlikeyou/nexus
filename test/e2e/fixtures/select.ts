import type { Locator } from "@playwright/test";

/**
 * design-1202 round 4: a Select is a pop-up menu (combobox + listbox) or, for 2–4 short choices, a segmented
 * radiogroup. Picks by option value (or position) the way a person does: click the segment, or open the menu and
 * click the item. `field` is the labelled control (getByLabel / getByRole).
 */
export async function chooseOption(field: Locator, pick: string | { index: number }): Promise<void> {
  const role = await field.getAttribute("role");
  const sel = typeof pick === "string" ? `[data-value="${pick.replace(/"/g, '\\"')}"]` : null;
  if (role === "radiogroup") {
    const seg = sel ? field.locator(sel) : field.getByRole("radio").nth((pick as { index: number }).index);
    await seg.click();
    return;
  }
  await field.click();
  const list = field.page().getByRole("listbox");
  const item = sel ? list.locator(sel) : list.getByRole("option").nth((pick as { index: number }).index);
  await item.click();
}

/** The labels a Select offers (opens and closes a menu). */
export async function optionTexts(field: Locator): Promise<string[]> {
  if ((await field.getAttribute("role")) === "radiogroup") return field.getByRole("radio").allTextContents();
  await field.click();
  const list = field.page().getByRole("listbox");
  const names = await list.getByRole("option").allTextContents();
  await field.page().keyboard.press("Escape");
  return names;
}

/** The value a Select shows now (segmented: the checked segment; menu: the trigger). */
export async function selectedOf(field: Locator): Promise<string | null> {
  if ((await field.getAttribute("role")) === "radiogroup") return field.locator('[aria-checked="true"]').getAttribute("data-value");
  return field.getAttribute("data-value");
}
