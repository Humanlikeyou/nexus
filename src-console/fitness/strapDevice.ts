/**
 * NOOP #19 #20: the strap's name, model and firmware. While Amara owns the strap (decision 0070) the name
 * and firmware come live from the strap; otherwise the model and firmware NOOP last saved in its settings
 * (`selectedWhoopModel`, `noop.lastFirmware`), copied in by Import all history. Only values that were
 * actually read or saved are shown, and only when they look like a name or version. Nothing is guessed.
 */
import type { WhoopSyncStatus_Serialize } from "../bindings.gen";

export type StrapFact = { label: "Name" | "Model" | "Firmware"; value: string; live: boolean };

const MODEL = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,39}$/u;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,23}$/;
const NAME = /^[\x20-\x7e]{1,24}$/;

function clean(v: unknown, shape: RegExp): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return shape.test(t) ? t : null;
}

type Live = Pick<WhoopSyncStatus_Serialize, "strapName" | "firmware"> | null | undefined;

export function strapFacts(settings: Record<string, unknown> | null | undefined, live?: Live): StrapFact[] {
  const out: StrapFact[] = [];
  const name = clean(live?.strapName, NAME);
  if (name) out.push({ label: "Name", value: name, live: true });
  const model = clean(settings?.selectedWhoopModel, MODEL);
  if (model) out.push({ label: "Model", value: model, live: false });
  const liveFw = clean(live?.firmware, VERSION);
  const savedFw = clean(settings?.["noop.lastFirmware"], VERSION);
  if (liveFw) out.push({ label: "Firmware", value: liveFw, live: true });
  else if (savedFw) out.push({ label: "Firmware", value: savedFw, live: false });
  return out;
}

/** Amara holds a live link to the strap: it owns it and the session is connected. */
export const strapConnected = (s: Pick<WhoopSyncStatus_Serialize, "amaraOwns" | "state"> | null | undefined) =>
  !!s && s.amaraOwns && (s.state === "live" || s.state === "syncing");

/** NOOP's advertising-name limit is 24 bytes; the strap advertises plain ASCII best. */
export function nameError(name: string): string | null {
  const t = name.trim();
  if (!t) return "Enter a name.";
  if (new TextEncoder().encode(t).length > 24) return "Use 24 characters or fewer.";
  if (!NAME.test(t)) return "Use letters, numbers, spaces and simple punctuation.";
  return null;
}

export const STRAP_DETAILS_EMPTY = "Shown after Import all history copies NOOP's settings.";
export const STRAP_DETAILS_FOOTER = "From NOOP's saved settings, read-only. Renaming the strap and reading its live settings talk to the strap, so they stay off while NOOP owns it.";
export const STRAP_DETAILS_RECONNECT_FOOTER = "Amara has the strap but isn't connected right now. Rename, Read again and the rest come back on their own once it reconnects; keep it on your wrist and nearby.";
export const STRAP_DETAILS_LIVE_FOOTER = "Name and firmware come from the strap on this connection; the model comes from NOOP's saved settings. Renaming restarts the strap. Feature flags are names only: Amara reads no values and changes none.";
