// The back electrode (the Muse's 5th, occipital sensor, "AUX"). Taisun 2026-12-10: "the back electrode should
// automatically be off unless I specifically turn it on". Off by default and off until he switches it on in
// Session settings; the choice is saved on this Mac (kv `neuro.back_electrode`, "1" = on).
import { useEffect, useState } from "react";
import { loadKv, saveKv } from "../bridge";

export const BACK_ELECTRODE_KEY = "neuro.back_electrode";
const EVENT = "amara:back-electrode";
let current: boolean | null = null;

/** "1" is on; anything else, or nothing saved, is off. */
export const backOnFrom = (raw: string | null | undefined): boolean => raw === "1";

export function setBackElectrode(on: boolean): void {
  current = on;
  void saveKv(BACK_ELECTRODE_KEY, on ? "1" : "0").catch(() => undefined);
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* no window */ }
}

export function useBackElectrode(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(current ?? false);
  useEffect(() => {
    let live = true;
    if (current === null) void loadKv(BACK_ELECTRODE_KEY).then((raw) => { current = backOnFrom(raw); if (live) setOn(current); }, () => undefined);
    const sync = () => setOn(current ?? false);
    window.addEventListener(EVENT, sync);
    return () => { live = false; window.removeEventListener(EVENT, sync); };
  }, []);
  return [on, setBackElectrode];
}

/** For tests: forget the in-memory choice. */
export function resetBackElectrode(): void { current = null; }
