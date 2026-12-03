import type { ComponentPropsWithRef, MouseEvent, ReactNode } from "react";
import { cx, describe } from "./shared";
import "./Toggle.css";

type ToggleBase = Omit<ComponentPropsWithRef<"button">, "children" | "role" | "onChange"> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** Why the switch is disabled right now: a tooltip and its description, only while disabled. */
  disabledReason?: string;
};

/** A switch needs a name: visible children, or an aria-label / aria-labelledby. */
export type ToggleProps =
  | (ToggleBase & { children: ReactNode })
  | (ToggleBase & { children?: never; "aria-label": string })
  | (ToggleBase & { children?: never; "aria-labelledby": string });

export function Toggle({ checked, onCheckedChange, disabledReason, className, children, type = "button", onClick, ...rest }: ToggleProps) {
  const why = rest.disabled && disabledReason ? disabledReason : undefined;
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    onClick?.(event);
    if (!event.defaultPrevented) onCheckedChange(!checked);
  }
  return (
    <button {...rest} title={why ?? rest.title} {...describe(why)} type={type} role="switch" aria-checked={checked} className={cx("ui-toggle", className)} data-checked={checked || undefined} onClick={handleClick}>
      {children != null && <span className="ui-toggle__label">{children}</span>}
      <span className="ui-toggle__track" aria-hidden="true"><span className="ui-toggle__thumb" /></span>
    </button>
  );
}
