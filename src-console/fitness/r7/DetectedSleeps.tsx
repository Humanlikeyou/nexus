// Fitness › Sleep › Detected sleep (Taisun 2026-12-11: "21:16–23:09 … I was most likely just in the bed watching
// YouTube"). Every sleep the strap detected for the night shown (and the evening before), each with Not sleep.
// Not sleep adds the span to NOOP's own suppression list and rescores, so it stays gone; Undo brings it back.
import { useEffect, useState } from "react";
import { commands as bound } from "../../bindings.gen";
import type { DaySleep } from "../../bindings.gen";
import { formatMinutes } from "../../lib/format";
import { Button } from "../../ui";
import { F7Card } from "./bits";

const hm = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const dayBefore = (day: string) => new Date(Date.parse(`${day}T12:00:00+09:00`) - 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Tokyo" });

export function DetectedSleeps({ day, onChanged }: { day: string; onChanged?: () => void }) {
  const [rows, setRows] = useState<DaySleep[] | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [undo, setUndo] = useState<DaySleep | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!day) return;
    let live = true;
    void Promise.all([bound.whoopSleepsOn(dayBefore(day)), bound.whoopSleepsOn(day)])
      .then(([a, b]) => { if (live) setRows([...a, ...b].filter((r) => r.endTs > Date.parse(`${dayBefore(day)}T18:00:00+09:00`) / 1000)); }, () => { if (live) setRows(null); });
    return () => { live = false; };
  }, [day, tick]);
  if (!rows || rows.length === 0) return null;
  const key = (r: DaySleep) => `${r.startTs}:${r.endTs}`;
  const act = async (r: DaySleep, back: boolean) => {
    setMsg(null);
    try {
      await bound.whoopNotSleep(r.startTs, r.endTs, back);
      setAsking(null);
      setUndo(back ? null : r);
      setMsg(back ? "Put back. Rescoring brings it in again in a minute." : `${hm(r.startTs)}–${hm(r.endTs)} marked as not sleep. Today's totals are being rescored.`);
      setTick((n) => n + 1);
      onChanged?.();
    } catch (e) { setMsg(typeof e === "string" ? e : "That didn't save. Nothing changed."); }
  };
  return (
    <F7Card title="Detected sleep" span={12} note="Lying still can look like sleep. Mark anything that wasn't.">
      <ul className="f7-list" aria-label="Sleep detected for this night">
        {rows.map((r) => (
          <li key={key(r)} className="f7-li">
            <span className="f7-li__main"><b>{hm(r.startTs)}–{hm(r.endTs)}</b><span className="f7-s">{formatMinutes((r.endTs - r.startTs) / 60)} in bed{r.edited ? " · added by you" : ""}</span></span>
            {asking === key(r)
              ? <span className="f7-row f7-row--tight"><Button size="small" variant="destructive" onClick={() => { void act(r, false); }}>Not sleep</Button><Button size="small" variant="plain" onClick={() => setAsking(null)}>Cancel</Button></span>
              : <Button size="small" variant="plain" aria-label={`Not sleep: ${hm(r.startTs)} to ${hm(r.endTs)}`} onClick={() => setAsking(key(r))}>Not sleep…</Button>}
          </li>
        ))}
      </ul>
      {msg && <p className="f7-k" role="status">{msg}{undo && <> <Button size="small" variant="plain" onClick={() => { void act(undo, true); }}>Undo</Button></>}</p>}
    </F7Card>
  );
}
