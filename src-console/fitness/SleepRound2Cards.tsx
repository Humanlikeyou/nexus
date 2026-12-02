import { useEffect, useMemo, useState } from "react";
import { commands as bound, type HrPoint, type SleepWindow } from "../bindings.gen";

import { failureState, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { AXIS_MIN, consistencyModel } from "./sleepRound2";
import { HpCard } from "./Round3";
import "./health2.css";

/** The night's heart rate (noop_workout_hr reads hrSample for any window under 24 h). Null until read or on failure. */
export function useHrOver(startSec: number | null, endSec: number | null): HrPoint[] | null {
  const [pts, setPts] = useState<{ key: string; v: HrPoint[] } | null>(null);
  const key = startSec != null && endSec != null ? `${startSec}-${endSec}` : "";
  useEffect(() => {
    if (!key || startSec == null || endSec == null || endSec - startSec >= 86_400 || endSec <= startSec) return;
    let live = true;
    void Promise.resolve().then(() => bound.noopWorkoutHr(startSec, endSec)).then((v) => { if (live && Array.isArray(v)) setPts({ key, v }); }, () => undefined);
    return () => { live = false; };
  }, [key, startSec, endSec]);
  return pts?.key === key ? pts.v : null;
}

const TICKS = [{ min: 0, label: "18:00" }, { min: 360, label: "00:00" }, { min: 720, label: "06:00" }, { min: 1080, label: "12:00" }];
const pct = (m: number) => `${(m / AXIS_MIN) * 100}%`;

/** design-1202 round 2: sleep consistency as one bedtime-to-wake bar per night (noop_sleep_windows). */
export function ConsistencyCard() {
  const [load, setLoad] = useState<Load<SleepWindow[]>>({ state: "loading" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => bound.noopSleepWindows(14)).then(
      (v) => { if (live) setLoad(Array.isArray(v) && v.length ? { state: "live", value: v } : { state: "empty" }); },
      (e) => { if (live) setLoad({ state: failureState(e) }); },
    );
    return () => { live = false; };
  }, [nonce]);
  const m = useMemo(() => (load.state === "live" ? consistencyModel(load.value) : null), [load]);
  return (
    <HpCard title="Bedtime to wake" note="Last 14 nights" domain="sleep" className="hx-consistency">
      {!m || !m.bars.length
        ? <PanelState load={m ? { state: "empty" } : load} what="bed and wake times" emptyHint="Bed and wake times can't be derived yet: the health store has no main sleep (3 hours or more) with a start and an end for the last 14 nights." onRetry={() => setNonce((n) => n + 1)} />
        : <>
          <p className="hx-k">{m.usualBed ? <>Usually in bed by <b>{m.usualBed}</b> and up at <b>{m.usualWake}</b> · bedtime varies about {m.bedSpreadMin} min, wake about {m.wakeSpreadMin} min</> : "Your usual bed and wake times appear after 3 nights."}</p>
          <div className="hx-cbars" role="img" aria-label={`Bed and wake times, last ${m.bars.length} nights: ${m.bars.map((b) => `${b.label} ${b.bed} to ${b.wake}`).join("; ")}.`}>
            {m.bars.map((b) => (
              <div key={b.day} className="hx-cbar">
                <span className="hx-cbar__day">{b.label}</span>
                <div className="hx-cbar__track">
                  {m.usualBedMin != null && <i className="hx-cbar__usual" style={{ left: pct(m.usualBedMin) }} />}
                  {m.usualWakeMin != null && <i className="hx-cbar__usual" style={{ left: pct(m.usualWakeMin) }} />}
                  <b className="hx-cbar__sleep" style={{ left: pct(b.bedMin), width: pct(b.wakeMin - b.bedMin) }} />
                </div>
                <span className="hx-cbar__time">{b.bed}–{b.wake}</span>
              </div>
            ))}
            <div className="hx-cbar hx-cbar--axis" aria-hidden="true"><span /><div className="hx-cbar__track">{TICKS.map((t) => <span key={t.min} style={{ left: pct(t.min) }}>{t.label}</span>)}</div><span /></div>
          </div>
          <ul className="hx-legend" aria-hidden="true"><li><i style={{ background: "var(--data-sleep, var(--accent))" }} />Asleep (you)</li><li><i style={{ background: "var(--copper)" }} />Your usual bed and wake</li></ul>
        </>}
    </HpCard>
  );
}
