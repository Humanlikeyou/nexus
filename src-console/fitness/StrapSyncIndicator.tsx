// The strap sync indicator in the Fitness tab bar (see strapSyncModel.ts). While NOOP owns the strap it also
// keeps Amara's store caught up: once a minute it brings NOOP's newest rows over (whoop_today_tail, read-only on
// NOOP's side) and spins while rows arrive, the way NOOP spins while the strap offloads history.
import { Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { pollMs, syncView, type StoreBattery, type SyncView } from "./strapSyncModel";

export const CATCH_UP_EVERY_MS = 60_000;
/** A catch-up that added rows keeps the spinner up this long, so it reads as a sync rather than a flicker. */
export const SPIN_HOLD_MS = 1_500;
const R = 10;
const C = 2 * Math.PI * R;

/** The strap's status, battery and NOOP catch-up loop. The toolbar's Sync button uses this (Taisun 2026-12-10), so
 *  Amara's store keeps catching up with NOOP on every page, not only while Fitness is open. */
export function useStrapSync(): { view: SyncView; amaraOwns: boolean | null } {
  const [status, setStatus] = useState<WhoopSyncStatus_Serialize | null>(null);
  const [battery, setBattery] = useState<StoreBattery>(null);
  const [catchingUp, setCatchingUp] = useState(false);
  const [caughtUpAt, setCaughtUpAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const ownsRef = useRef<boolean | null>(null);
  const view = syncView(status, battery, now, catchingUp, caughtUpAt);
  const delay = pollMs(view);

  // Strap status: fast while syncing or connecting, slow at rest.
  useEffect(() => {
    let alive = true;
    const read = async () => {
      try { const s = await bound.whoopSyncStatus(); if (alive) { setStatus(s); ownsRef.current = s.amaraOwns; } } catch { /* keep the last status */ }
      try {
        const rows = await bound.noopBatteryHistory(1);
        const last = rows.length ? rows[rows.length - 1] : null;
        if (alive) setBattery(last ? { soc: last.soc ?? null, charging: last.charging ?? null, ts: last.ts } : null);
      } catch { /* keep the last reading */ }
      if (alive) setNow(Math.floor(Date.now() / 1000));
    };
    void read();
    const t = window.setInterval(() => void read(), delay);
    return () => { alive = false; window.clearInterval(t); };
  }, [delay]);

  // NOOP owns the strap: catch Amara's store up once a minute (the call itself is gated and cheap).
  useEffect(() => {
    let alive = true;
    let hold: number | undefined;
    const catchUp = async () => {
      if (document.hidden || ownsRef.current !== false) return;
      try {
        const added = await bound.whoopTodayTail();
        if (!alive || added <= 0) return;
        setCatchingUp(true);
        setCaughtUpAt(Math.floor(Date.now() / 1000));
        window.clearTimeout(hold);
        hold = window.setTimeout(() => { if (alive) setCatchingUp(false); }, SPIN_HOLD_MS);
      } catch { /* the next minute tries again */ }
    };
    const first = window.setTimeout(() => void catchUp(), 1_000);
    const t = window.setInterval(() => void catchUp(), CATCH_UP_EVERY_MS);
    return () => { alive = false; window.clearTimeout(first); window.clearTimeout(hold); window.clearInterval(t); };
  }, []);

  return { view, amaraOwns: status ? status.amaraOwns : null };
}

export function StrapSyncIndicator({ onOpen }: { onOpen?: () => void }) {
  const { view } = useStrapSync();
  const ring = (
    <svg className="f7-sync__ring" viewBox="0 0 26 26" aria-hidden="true">
      <circle className="f7-sync__track" cx="13" cy="13" r={R} />
      {view.kind !== "offline" && view.kind !== "pending" && (
        <circle className="f7-sync__arc" cx="13" cy="13" r={R} strokeDasharray={`${(view.arc * C).toFixed(2)} ${C.toFixed(2)}`} transform="rotate(-90 13 13)" />
      )}
    </svg>
  );
  const body = (
    <>
      <span className="f7-sync__dial">
        {ring}
        {view.charging && view.kind === "battery" && <Zap className="f7-sync__bolt" size={8} strokeWidth={2.5} aria-hidden="true" />}
        <span className="f7-sync__num">{view.center}</span>
      </span>
      {view.label && <span className="f7-sync__label">{view.label}</span>}
    </>
  );
  const common = { className: "f7-sync", "data-kind": view.kind, "data-tone": view.tone, title: view.title, "aria-label": `Strap sync: ${view.title}` } as const;
  return (
    <span role="status" className="f7-sync__live">
      {onOpen ? <button type="button" {...common} onClick={onOpen}>{body}</button> : <span {...common}>{body}</span>}
    </span>
  );
}
