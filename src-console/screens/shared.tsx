import { tone, humanize } from "../lib/format";

export function State({ value, label }: { value: string | boolean | null | undefined; label?: string }) {
  const display = label ?? (typeof value === "boolean" ? (value ? "Online" : "Offline") : humanize(String(value ?? "unknown")));
  return <span className={`field-state field-state--${tone(value)}`}><i />{display}</span>;
}
