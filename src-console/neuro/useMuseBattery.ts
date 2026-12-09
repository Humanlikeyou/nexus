/**
 * N3 (F4): the headset's battery, from muse.rs's `muse-battery` event (Muse 2 telemetry characteristic
 * 273e000b, battery = raw / 512 %). Null until the first reading arrives.
 */
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";

export type MuseBatteryPacket = { battery_pct: number; fuel_gauge_mv?: number; temperature?: number };

export function useMuseBattery(): number | null {
  const [pct, setPct] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | null = null;
    try {
      void listen<MuseBatteryPacket>("muse-battery", ({ payload }) => {
        if (!cancelled && typeof payload?.battery_pct === "number" && Number.isFinite(payload.battery_pct)) setPct(Math.max(0, Math.min(100, payload.battery_pct)));
      }).then((un) => { if (cancelled) un(); else stop = un; }, () => undefined);
    } catch { /* no Tauri here (tests, the browser preview) */ }
    return () => { cancelled = true; stop?.(); };
  }, []);
  return pct;
}

/**
 * N3 (F1 fallback): true once muse.rs reports that AUX never streamed under p20 and it moved the session back
 * to p50 (EEG + PPG). Resets when `sessionKey` changes (a new session).
 */
export function useAuxFallback(sessionKey: unknown): boolean {
  const [hit, setHit] = useState<{ key: unknown } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | null = null;
    try {
      void listen("muse-aux-fallback", () => { if (!cancelled) setHit({ key: sessionKey }); })
        .then((un) => { if (cancelled) un(); else stop = un; }, () => undefined);
    } catch { /* no Tauri here */ }
    return () => { cancelled = true; stop?.(); };
  }, [sessionKey]);
  return hit != null && hit.key === sessionKey;
}
