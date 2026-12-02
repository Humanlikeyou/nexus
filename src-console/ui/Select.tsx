import { Check, ChevronsUpDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { layerHost, useAnchoredLayer, useOutsidePress } from "./Popover";
import { cx, joinIds } from "./shared";
import "./Field.css";
import "./TextField.css";
import "./Select.css";

export type SelectOption = { value: string; label: string; disabled?: boolean };

/** The change callback keeps the native shape (`e.target.value`), so callers read it the same way as before. */
export type SelectChange = { target: { value: string }; currentTarget: { value: string } };

export type SelectProps = {
  label: string;
  /** Keeps the label for assistive tech but hides it visually. */
  hideLabel?: boolean;
  description?: ReactNode;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (e: SelectChange) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
  name?: string;
  title?: string;
  size?: "regular" | "small";
  "aria-describedby"?: string;
  /**
   * "auto" (default): 2–4 short, fixed choices are a segmented control (Taisun, Dec 2, t406u); longer or
   * open-ended lists are a pop-up menu. "menu" and "segmented" force one.
   */
  variant?: "auto" | "menu" | "segmented";
};

const SHORT = 16;
/** 2–4 choices, all short, none a placeholder ("Choose…" has an empty value): a segmented control reads better than a menu. */
export function segmentedFits(options: SelectOption[]): boolean {
  return options.length >= 2 && options.length <= 4 && options.every((o) => o.value !== "" && o.label.length <= SHORT);
}

/** A macOS pop-up button and vibrancy menu, or for 2–4 short choices a segmented control. */
export function Select({ variant = "auto", ...props }: SelectProps) {
  const segmented = variant === "segmented" || (variant === "auto" && segmentedFits(props.options));
  return segmented ? <SegmentedField {...props} /> : <MenuSelect {...props} />;
}

function useValue(value: string | undefined, defaultValue: string | undefined, options: SelectOption[], onChange?: (e: SelectChange) => void) {
  const [inner, setInner] = useState(defaultValue ?? options[0]?.value ?? "");
  const current = value ?? inner;
  const set = (v: string) => { if (v === current) return; if (value === undefined) setInner(v); onChange?.({ target: { value: v }, currentTarget: { value: v } }); };
  return [current, set] as const;
}

function SegmentedField({ label, hideLabel = false, description, options, value, defaultValue, onChange, disabled, className, id, title, size = "regular", "aria-describedby": describedBy }: SelectProps) {
  const autoId = useId();
  const labelId = `${autoId}-label`;
  const descriptionId = description ? `${autoId}-description` : undefined;
  const [current, set] = useValue(value, defaultValue, options, onChange);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const selected = options.findIndex((o) => o.value === current);
  const focusIndex = selected >= 0 ? selected : enabled[0] ?? 0;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = refs.current.findIndex((b) => b === e.target);
    if (at < 0 || disabled) return;
    const pos = enabled.indexOf(at);
    let next: number | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = enabled[(pos + 1) % enabled.length];
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next == null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    set(options[next].value);
  };
  return (
    <div className={cx("ui-text-field ui-select", className)} title={title}>
      <span id={labelId} className={cx("ui-text-field__label", hideLabel && "ui-visually-hidden")}>{label}</span>
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- roving tabindex: the radios take focus */}
      <div id={id} role="radiogroup" aria-labelledby={labelId} aria-label={hideLabel ? label : undefined} aria-describedby={joinIds(describedBy, descriptionId)} aria-disabled={disabled || undefined}
        className="ui-seg-field" data-size={size === "small" ? "small" : undefined} onKeyDown={key}>
        {options.map((o, i) => (
          <button key={o.value} ref={(n) => { refs.current[i] = n; }} type="button" role="radio" data-value={o.value} aria-checked={o.value === current}
            tabIndex={i === focusIndex ? 0 : -1} disabled={disabled || o.disabled} className="ui-seg-field__seg" onClick={() => set(o.value)}>{o.label}</button>
        ))}
      </div>
      {description && <p id={descriptionId} className="ui-text-field__description">{description}</p>}
    </div>
  );
}

function MenuSelect({ label, hideLabel = false, description, options, value, defaultValue, onChange, disabled, className, id, name, title, size = "regular", "aria-describedby": describedBy }: SelectProps) {
  const autoId = useId();
  const triggerId = id ?? `${autoId}-select`;
  const labelId = `${autoId}-label`;
  const listId = `${autoId}-list`;
  const descriptionId = description ? `${autoId}-description` : undefined;
  const [current, set] = useValue(value, defaultValue, options, onChange);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trigger = useRef<HTMLButtonElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const { layer, style } = useAnchoredLayer(trigger, open);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const selectedIndex = options.findIndex((o) => o.value === current);
  const selected = options[selectedIndex];
  const step = (from: number, dir: 1 | -1) => {
    for (let k = 1; k <= options.length; k += 1) { const i = (from + dir * k + options.length * 2) % options.length; if (!options[i].disabled) return i; }
    return from;
  };
  const show = (at?: number) => { if (disabled) return; setHost(layerHost(trigger.current)); setActive(at ?? (selectedIndex >= 0 ? selectedIndex : step(-1, 1))); setOpen(true); };
  const close = useCallback((refocus = true) => { setOpen(false); if (refocus) trigger.current?.focus(); }, []);
  const commit = (i: number) => { const o = options[i]; if (!o || o.disabled) return; set(o.value); close(); };
  useOutsidePress(open, [trigger, layer], () => close(false));
  useEffect(() => { if (open) layer.current?.focus(); }, [open, layer]);
  useEffect(() => { if (open && active >= 0) layer.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [open, active, layer]);
  const typeahead = (ch: string) => {
    const now = Date.now();
    typed.current = { text: now - typed.current.at < 700 ? typed.current.text + ch.toLowerCase() : ch.toLowerCase(), at: now };
    const from = open ? active : selectedIndex;
    const order = options.map((_, k) => (from + 1 + k) % options.length);
    const hit = order.find((i) => !options[i].disabled && options[i].label.toLowerCase().startsWith(typed.current.text));
    return hit;
  };
  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(e.key === "ArrowUp" && selectedIndex < 0 ? step(0, -1) : undefined); }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) { const hit = typeahead(e.key); if (hit != null) set(options[hit].value); }
  };
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => step(a, 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => step(a, -1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(step(-1, 1)); }
    else if (e.key === "End") { e.preventDefault(); setActive(step(options.length, -1)); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); commit(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") { close(false); }
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) { const hit = typeahead(e.key); if (hit != null) setActive(hit); }
  };
  return (
    <div className={cx("ui-text-field ui-select", className)} title={title}>
      <label id={labelId} className={cx("ui-text-field__label", hideLabel && "ui-visually-hidden")} htmlFor={triggerId}>{label}</label>
      <div className="ui-text-field__control">
        <button
          ref={trigger}
          id={triggerId}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-labelledby={labelId}
          aria-describedby={joinIds(describedBy, descriptionId)}
          disabled={disabled}
          value={current}
          data-value={current}
          name={name}
          className="ui-field ui-select__trigger"
          data-size={size === "small" ? "small" : undefined}
          data-open={open || undefined}
          onClick={() => (open ? close() : show())}
          onKeyDown={onTriggerKey}
        >
          <span className="ui-select__value" data-placeholder={selected && selected.value !== "" ? undefined : ""}>{selected?.label ?? ""}</span>
          <span className="ui-select__chevron" aria-hidden="true"><ChevronsUpDown /></span>
        </button>
      </div>
      {description && <p id={descriptionId} className="ui-text-field__description">{description}</p>}
      {open && host && createPortal(
        <div ref={layer} id={listId} role="listbox" tabIndex={-1} aria-labelledby={labelId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          className="ui-menu" style={style} onKeyDown={onListKey}>
          {options.map((o, i) => (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- listbox keeps focus (aria-activedescendant); its keys pick the option
            <div key={o.value} id={`${listId}-${i}`} data-index={i} data-value={o.value} role="option" aria-selected={o.value === current} aria-disabled={o.disabled || undefined}
              className="ui-menu__item" data-active={i === active || undefined}
              onPointerMove={() => { if (!o.disabled && active !== i) setActive(i); }}
              onClick={() => commit(i)}>
              <Check className="ui-menu__check" aria-hidden="true" />
              <span>{o.label}</span>
            </div>
          ))}
        </div>, host)}
    </div>
  );
}
