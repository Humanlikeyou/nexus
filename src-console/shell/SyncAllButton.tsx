// One Sync for the whole app (Taisun 2026-12-10: "the refresh icon at the top right … can you combine that with the
// sync icon that's on the Fitness page"). It replaces the toolbar's bare refresh arrow and the strap dial that sat in
// the Fitness tab bar. At rest it shows the strap's battery dial and when the app last synced; a click reloads the
// app's data, asks every page to re-read its stores, and pulls the strap's newest readings (the strap's own history
// when Amara holds it, NOOP's newest rows otherwise).
import { RefreshCw, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { useStrapSync } from "../fitness/StrapSyncIndicator";
import { strapAct } from "../fitness/strapControl";
import type { SyncView } from "../fitness/strapSyncModel";
import { ADDS_EVENT, STORES_EVENT } from "../lib/localStores";
import { LIFE_EVENT } from "../life/lifeApi";
import { TODOS_EVENT } from "../inbox/needsYou";
import { CHECKIN_EVENT } from "../personal/adapters";
import { DECISIONS_EVENT } from "../decisions/log";
import "./SyncAllButton.css";

/** Every page store that re-reads on its event. Fired once per Sync. */
export const RELOAD_EVENTS = [LIFE_EVENT, ADDS_EVENT, TODOS_EVENT, CHECKIN_EVENT, DECISIONS_EVENT, STORES_EVENT] as const;

/** What a Sync did with the strap, for the notice. */
export type StrapSyncOutcome = "strap" | "noop" | "none";

/** Ask the strap for its history (Amara holds it) or bring NOOP's newest rows over (NOOP holds it). Never throws. */
export async function syncStrap(amaraOwns: boolean | null): Promise<StrapSyncOutcome> {
  try {
    if (amaraOwns === true) { await strapAct({ kind: "syncNow" }); return "strap"; }
    if (amaraOwns === false) { await bound.whoopTodayTail(); return "noop"; }
  } catch { /* the strap is optional: the data reload still counts */ }
  return "none";
}

const agoText = (at: number | null, now: number) => {
  if (at == null) return "Sync";
  const m = Math.max(0, Math.round((now - at) / 60_000));
  return m < 1 ? "Synced now" : m < 60 ? `Synced ${m}m ago` : `Synced ${Math.floor(m / 60)}h ago`;
};

/** `syncedAt`: when the app's data last finished loading (the snapshot's refreshedAt; it reloads every 15 s). */
export function SyncAllButton({ syncedAt, onSync }: { syncedAt: number | null; onSync: (strap: StrapSyncOutcome) => void }) {
  const { view, amaraOwns } = useStrapSync();
  const [running, setRunning] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  const lastAt = syncedAt == null ? null : Math.min(syncedAt, Math.max(now, syncedAt));

  const spinning = running || view.kind === "syncing";
  const shown: SyncView = spinning ? { ...view, kind: "syncing", arc: 0.3 } : view;
  const click = async () => {
    if (running) return;
    setRunning(true);
    for (const e of RELOAD_EVENTS) { try { window.dispatchEvent(new Event(e)); } catch { /* no window */ } }
    const strap = await syncStrap(amaraOwns);
    onSync(strap);
    window.setTimeout(() => setRunning(false), 900);
  };
  const text = spinning ? "Syncing" : agoText(lastAt, Math.max(now, lastAt ?? now));
  const R = 10, C = 2 * Math.PI * R;
  return (
    <button type="button" className="tb-sync" data-kind={shown.kind} data-tone={shown.tone} onClick={() => { void click(); }}
      aria-label={`Sync everything. Strap: ${view.title}`} title={`Sync everything: reload the app's data and pull the strap's newest readings.\nStrap: ${view.title}`}>
      <span className="tb-sync__dial" aria-hidden="true">
        <svg className="tb-sync__ring" viewBox="0 0 26 26">
          <circle className="tb-sync__track" cx="13" cy="13" r={R} />
          {shown.kind !== "offline" && shown.kind !== "pending" && (
            <circle className="tb-sync__arc" cx="13" cy="13" r={R} strokeDasharray={`${(shown.arc * C).toFixed(2)} ${C.toFixed(2)}`} transform="rotate(-90 13 13)" />
          )}
        </svg>
        {shown.kind === "battery" ? <span className="tb-sync__num" data-long={shown.center.length > 2 ? "" : undefined}>{shown.center}</span> : <RefreshCw className="tb-sync__icon" size={11} strokeWidth={2.4} />}
        {shown.charging && shown.kind === "battery" && <Zap className="tb-sync__bolt" size={8} strokeWidth={2.5} />}
      </span>
      <span className="tb-sync__label" aria-live="polite">{text}</span>
    </button>
  );
}
