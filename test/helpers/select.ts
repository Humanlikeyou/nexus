import { fireEvent, screen, within } from "@testing-library/react";

/**
 * design-1202 round 4: Select is a menu (combobox + listbox) or, for 2–4 short options, a segmented radiogroup.
 * Picks the option with this value the way a person would: click the segment, or open the menu and click the item.
 */
export function chooseValue(label: string | RegExp, value: string, root: HTMLElement = document.body): void {
  const scope = within(root);
  const group = scope.queryByRole("radiogroup", { name: label });
  if (group) {
    const seg = group.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!seg) throw new Error(`No segment with value ${value} in ${String(label)}`);
    fireEvent.click(seg);
    return;
  }
  const trigger = scope.getByRole("combobox", { name: label });
  fireEvent.click(trigger);
  const list = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
  const item = list?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
  if (!item) throw new Error(`No option with value ${value} in ${String(label)}`);
  fireEvent.click(item);
}

/** The options a Select offers, as their labels (opens and closes a menu). */
export function optionLabels(label: string | RegExp): string[] {
  const group = screen.queryByRole("radiogroup", { name: label });
  if (group) return within(group).getAllByRole("radio").map((r) => r.textContent ?? "");
  const trigger = screen.getByRole("combobox", { name: label });
  fireEvent.click(trigger);
  const names = screen.getAllByRole("option").map((o) => o.textContent ?? "");
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  return names;
}

/** The value the Select shows now. */
export function selectedValue(label: string | RegExp): string | null {
  const group = screen.queryByRole("radiogroup", { name: label });
  if (group) return group.querySelector<HTMLElement>('[aria-checked="true"]')?.dataset.value ?? null;
  return screen.getByRole("combobox", { name: label }).getAttribute("data-value");
}

/**
 * Sets a form control found by element (id or label lookup): a Select menu or segmented control is picked by its
 * option value the way a person would; a text, number or date field gets a change event as before.
 */
export function setField(el: HTMLElement, value: string): void {
  const role = el.getAttribute("role");
  if (role === "radiogroup") {
    const seg = el.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!seg) throw new Error(`No segment with value ${value}`);
    fireEvent.click(seg);
    return;
  }
  if (role === "combobox" && el.tagName === "BUTTON") {
    fireEvent.click(el);
    const list = document.getElementById(el.getAttribute("aria-controls") ?? "");
    const item = list?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`);
    if (!item) throw new Error(`No option with value ${value}`);
    fireEvent.click(item);
    return;
  }
  fireEvent.change(el, { target: { value } });
}

/** A Select by its label, whichever shape it took: the segmented radiogroup or the menu's combobox trigger. */
export function field(label: string | RegExp, root: HTMLElement = document.body): HTMLElement {
  const scope = within(root);
  return scope.queryByRole("radiogroup", { name: label }) ?? scope.getByRole("combobox", { name: label });
}
