import type { LucideIcon } from "lucide-react";
import { Minus, Plus } from "lucide-react";
import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { cx, joinIds } from "./shared";
import "./Field.css";
import "./TextField.css";

type FrameProps = {
  label: string;
  /** Keeps the label for assistive tech but hides it visually. */
  hideLabel?: boolean;
  description?: ReactNode;
  /** Error message. When set, the field is aria-invalid and described by it. */
  error?: ReactNode;
};

export type TextFieldProps = Omit<ComponentPropsWithRef<"input">, "children" | "size"> & FrameProps & {
  leadingIcon?: LucideIcon;
  /** A unit shown inside the field on the right ("min", "kg"). */
  suffix?: string;
  size?: "regular" | "small";
  /** Sits in a row beside buttons or chips: grows to fill the row instead of stacking, same field look. */
  inline?: boolean;
  /** Controls inside the field on the right (NumberField's steppers). */
  trailing?: ReactNode;
};

function useFrameIds(id: string | undefined, description: ReactNode, error: ReactNode, kind: string) {
  const autoId = useId();
  return { controlId: id ?? `${autoId}-${kind}`, descriptionId: description ? `${autoId}-description` : undefined, errorId: error ? `${autoId}-error` : undefined };
}
function Help({ description, error, descriptionId, errorId }: { description: ReactNode; error: ReactNode; descriptionId?: string; errorId?: string }) {
  return <>{description && <p id={descriptionId} className="ui-text-field__description">{description}</p>}{error && <p id={errorId} className="ui-text-field__error">{error}</p>}</>;
}

/** A soft-filled macOS text field (Field.css). type="date" / "time" get the same frame and the native picker. */
export function TextField({ label, hideLabel = false, description, error, leadingIcon: Icon, suffix, trailing, size = "regular", inline = false, className, id, type = "text", "aria-describedby": describedBy, ...rest }: TextFieldProps) {
  const { controlId, descriptionId, errorId } = useFrameIds(id, description, error, "input");
  return (
    <div className={cx("ui-text-field", inline && "ui-text-field--inline", className)} data-invalid={error ? true : undefined} data-has-icon={Icon ? true : undefined} data-has-suffix={suffix ? true : undefined} data-number={trailing ? "" : undefined}>
      <label className={cx("ui-text-field__label", hideLabel && "ui-visually-hidden")} htmlFor={controlId}>{label}</label>
      <div className="ui-text-field__control">
        {Icon && <Icon className="ui-text-field__icon" aria-hidden="true" />}
        <input
          {...rest}
          id={controlId}
          type={type}
          className="ui-field ui-text-field__input"
          data-size={size === "small" ? "small" : undefined}
          aria-invalid={error ? true : rest["aria-invalid"]}
          aria-describedby={joinIds(describedBy, descriptionId, errorId)}
        />
        {suffix && <span className="ui-text-field__suffix" aria-hidden="true">{suffix}</span>}
        {trailing}
      </div>
      <Help description={description} error={error} descriptionId={descriptionId} errorId={errorId} />
    </div>
  );
}

export type TextAreaProps = Omit<ComponentPropsWithRef<"textarea">, "children"> & FrameProps;

/** A multi-line field in the same frame as TextField. */
export function TextArea({ label, hideLabel = false, description, error, className, id, rows = 3, "aria-describedby": describedBy, ...rest }: TextAreaProps) {
  const { controlId, descriptionId, errorId } = useFrameIds(id, description, error, "textarea");
  return (
    <div className={cx("ui-text-field", className)} data-invalid={error ? true : undefined}>
      <label className={cx("ui-text-field__label", hideLabel && "ui-visually-hidden")} htmlFor={controlId}>{label}</label>
      <textarea {...rest} id={controlId} rows={rows} className="ui-field ui-text-field__input" aria-invalid={error ? true : undefined} aria-describedby={joinIds(describedBy, descriptionId, errorId)} />
      <Help description={description} error={error} descriptionId={descriptionId} errorId={errorId} />
    </div>
  );
}

export type NumberFieldProps = Omit<TextFieldProps, "type" | "value" | "onChange" | "inputMode" | "min" | "max" | "step"> & {
  /** The text in the field (kept as text so a half-typed value isn't lost). */
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimal input (weights, volume); whole numbers otherwise. */
  decimal?: boolean;
};

/** A number field with − and + steppers inside it (the native spin buttons are hidden app-wide). */
export function NumberField({ value, onChange, min, max, step = 1, decimal = false, disabled, label, ...rest }: NumberFieldProps) {
  const n = Number(value);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const bump = (dir: 1 | -1) => {
    const base = value.trim() === "" || !Number.isFinite(n) ? (min ?? 0) : n;
    const next = clamp(Math.round((base + dir * step) * 1000) / 1000);
    onChange(String(next));
  };
  const atMin = min != null && Number.isFinite(n) && value.trim() !== "" && n <= min;
  const atMax = max != null && Number.isFinite(n) && n >= max;
  return (
    <TextField
      {...rest}
      label={label}
      disabled={disabled}
      inputMode={decimal ? "decimal" : "numeric"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === "ArrowUp") { e.preventDefault(); bump(1); } else if (e.key === "ArrowDown") { e.preventDefault(); bump(-1); } }}
      trailing={
        <span className="ui-number">
          <button type="button" tabIndex={-1} className="ui-number__step" aria-label={`Decrease ${label}`} disabled={disabled || atMin} onClick={() => bump(-1)}><Minus aria-hidden="true" /></button>
          <button type="button" tabIndex={-1} className="ui-number__step" aria-label={`Increase ${label}`} disabled={disabled || atMax} onClick={() => bump(1)}><Plus aria-hidden="true" /></button>
        </span>
      }
    />
  );
}
