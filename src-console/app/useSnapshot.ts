import { useCallback, useEffect, useRef, useState } from "react";
import { INITIAL_SNAPSHOT, loadSystemSnapshot, migrateLegacyTerrenceContext } from "../bridge";
import type { SystemSnapshot } from "../types";
import { SNAPSHOT_EVENT } from "../lib/localStores";

/** System snapshot with a 15 s refresh and the one-time legacy context migration. */
export function useSnapshot() {
  const [data, setData] = useState<SystemSnapshot>(INITIAL_SNAPSHOT);
  const [busy, setBusy] = useState(true);
  const dataRef = useRef<SystemSnapshot>(INITIAL_SNAPSHOT);
  const inFlight = useRef<Promise<void> | null>(null);
  const queued = useRef<Promise<void> | null>(null);
  // One load at a time. A refresh asked for while one runs queues exactly one more, which starts when the running one
  // ends: callers that just changed something (Disconnect, a save) always get a read taken after their change, and the
  // 15 s poll, Sync and Chat never stack loads behind a slow source.
  const refresh = useCallback((): Promise<void> => {
    const start = (): Promise<void> => {
      setBusy(true);
      const run = loadSystemSnapshot(dataRef.current).then((next) => { dataRef.current = next; setData(next); })
        .finally(() => { inFlight.current = null; if (!queued.current) setBusy(false); });
      inFlight.current = run;
      return run;
    };
    if (inFlight.current) {
      queued.current ??= inFlight.current.then(() => { queued.current = null; return inFlight.current ?? start(); });
      return queued.current;
    }
    return start();
  }, []);
  /** Apply a change the app already knows about (e.g. the headset just disconnected) without waiting for a reload. */
  const patch = useCallback((fn: (d: SystemSnapshot) => SystemSnapshot) => { dataRef.current = fn(dataRef.current); setData(dataRef.current); }, []);
  useEffect(() => { refresh(); const refreshTimer = window.setInterval(refresh, 15_000); return () => { window.clearInterval(refreshTimer); }; }, [refresh]);
  useEffect(() => { const on = () => { void refresh(); }; window.addEventListener(SNAPSHOT_EVENT, on); return () => { window.removeEventListener(SNAPSHOT_EVENT, on); }; }, [refresh]);
  useEffect(() => {
    let activeRequest = true;
    migrateLegacyTerrenceContext()
      .then(() => {
        if (activeRequest) return refresh();
      })
      .catch((error) => console.warn("[console] legacy context migration unavailable", error));
    return () => { activeRequest = false; };
  }, [refresh]);
  return { data, busy, setBusy, refresh, patch };
}
