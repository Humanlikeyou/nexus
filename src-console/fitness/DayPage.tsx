// Fitness › Body › Day (NOOP CoupledView): recovery, today's effort against the optimal strain band for that
// recovery, and last night's bed → wake with the habitual mid-sleep. One page, here only; Today's Recovery and
// Effort cards are unchanged. No rings: numbers and one 0–21 track.
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { SleepWindow } from "../bindings.gen";
import type { NoopDailyMetric } from "../types";
import { Card, Figure, Figures } from "../ui";
import { dayView } from "./dayModel";
import { jstDay } from "./noopPagesModel";
import "./health2.css";
import "./day.css";

export function DayPage({ today, sleepMin, now = new Date() }: { today: NoopDailyMetric | null; sleepMin: number | null; now?: Date }) {
  const [windows, setWindows] = useState<SleepWindow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => bound.noopSleepWindows(90)).then((v) => { if (live) setWindows(Array.isArray(v) ? v : []); }, () => { if (live) { setWindows([]); setFailed(true); } });
    return () => { live = false; };
  }, []);
  const todayKey = jstDay(now);
  const v = dayView({ today, todayKey, sleepMin, windows });
  const pct = (n: number) => `${(n / 21) * 100}%`;
  return (
    <div className="hx-dayc">
      <div className="hx-row hx-row--g2">
        <Card title="Recovery" accessory={<span className="hx-s">Today</span>}>
          {v.recovery ? <>
            <p className="hx-num">{v.recovery.value}<small>%</small></p>
            <p className="hx-d">{v.recovery.word}</p>
          </> : <p className="hx-num hx-dayc__none">—</p>}
          <p className="hx-k">{v.recoveryNote}</p>
        </Card>
        <Card title="Day strain" accessory={v.strain ? <span className="hx-s">{v.strain.word}</span> : undefined}>
          {v.strain ? <p className="hx-num">{v.strain.s21.toFixed(1)}<small>of 21</small></p> : <p className="hx-num hx-dayc__none">—</p>}
          <div className="hx-track hx-dayc__track" role="img" aria-label={v.bandLine}>
            {v.band && <i className="hx-dayc__band" style={{ left: pct(v.band[0]), width: pct(v.band[1] - v.band[0]) }} />}
            {v.strain && <span className="hx-now hx-now--label" style={{ left: pct(Math.min(21, v.strain.s21)) }} />}
          </div>
          <div className="hx-axis" aria-hidden="true"><span>0</span><span>7</span><span>14</span><span>21</span></div>
          <p className="hx-k">{v.bandLine}</p>
          <p className="hx-s">Optimal bands from recovery: 67% and up → 14–18; 34–66% → 10–14; under 34% → 4–10. Effort 0–100 is shown here on the 0–21 strain scale.</p>
        </Card>
      </div>
      <Card title="Last night" accessory={<span className="hx-s">Bed → wake</span>}>
        {v.sleep ? (
          <Figures className="fx-figures">
            <Figure label="Bed → wake" value={v.sleep.span} />
            <Figure label="Asleep" value={v.sleep.asleep ?? "—"} />
            <Figure label="Mid-sleep" value={v.sleep.mid} />
            <Figure label="Usual mid-sleep" value={v.sleep.habitual ?? "—"} />
          </Figures>
        ) : windows == null ? <p className="hx-k" role="status">Loading last night…</p> : null}
        {v.sleep?.shift && <p className="hx-k">Mid-sleep was {v.sleep.shift}.</p>}
        {failed ? <p className="hx-k">Sleep times couldn&apos;t be read right now. Try again in a moment.</p> : windows != null && v.sleepNote && <p className="hx-k">{v.sleepNote}</p>}
      </Card>
      <p className="hx-s">A one-glance read of the same scores, through NOOP&apos;s Day lens. Same data, different view.</p>
    </div>
  );
}
