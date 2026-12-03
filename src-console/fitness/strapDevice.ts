/**
 * NOOP #19 #20, read-only half: the strap's model and firmware as NOOP last saved them in its settings
 * (`selectedWhoopModel`, `noop.lastFirmware`), copied into Amara by Import all history. Only values NOOP
 * saved are shown, and only when they look like a model name or version. Nothing is guessed. Renaming the
 * strap and live reads (wear location, feature flags) talk to the strap, so they are not built here.
 */
export type StrapFact = { label: "Model" | "Firmware"; value: string };

const MODEL = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,39}$/u;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,23}$/;

function pick(settings: Record<string, unknown>, key: string, shape: RegExp): string | null {
  const v = settings[key];
  if (typeof v !== "string") return null;
  const t = v.trim();
  return shape.test(t) ? t : null;
}

export function strapFacts(settings: Record<string, unknown> | null | undefined): StrapFact[] {
  if (!settings) return [];
  const out: StrapFact[] = [];
  const model = pick(settings, "selectedWhoopModel", MODEL);
  if (model) out.push({ label: "Model", value: model });
  const firmware = pick(settings, "noop.lastFirmware", VERSION);
  if (firmware) out.push({ label: "Firmware", value: firmware });
  return out;
}

export const STRAP_DETAILS_EMPTY = "Shown after Import all history copies NOOP's settings.";
export const STRAP_DETAILS_FOOTER = "From NOOP's saved settings, read-only. Renaming the strap and reading its live settings talk to the strap, so they stay off while NOOP owns it.";
