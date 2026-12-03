// Fitness › Body › Health monitor › HRV reading (NOOP "Take an HRV reading"), from stored beats only. The newest
// stored five minutes scored with noop_session_hrv, and a 60-second seated reading that scores whatever beats the
// store holds for that minute (noop_spot_hrv). No Bluetooth, no live stream: with no new beats it says no reading
// was taken. A later, gated change can feed the same button from the live stream.
import { Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { SessionHrv_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, Card, Figure, Figures, Meter } from "../ui";
import { countdown, isReading, jstClock, newestWindow, READING_NOTE, READING_SECONDS, readingFigures } from "./hrvReadingModel";

type Newest = { state: "loading" } | { state: "none" } | { state: "error"; message: string } | { state: "ready"; endTs: number; hrv: SessionHrv_Serialize };
type Run = { state: "idle" } | { state: "running"; startMs: number } | { state: "scoring" } | { state: "done"; hrv: SessionHrv_Serialize } | { state: "error"; message: string };

const realNow = () => Date.now();

export function HrvReadingCard({ now = realNow }: { now?: () => number }) {
  const [newest, setNewest] = useState<Newest>({ state: "loading" });
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const w = newestWindow(await bound.noopRrRecent(5));
        if (!w) { if (live) setNewest({ state: "none" }); return; }
        const hrv = await bound.noopSessionHrv(w.start, w.end);
        if (live) setNewest({ state: "ready", endTs: w.endTs, hrv });
      } catch (e) {
        if (live) setNewest({ state: "error", message: friendlyError(e, "The newest beats couldn't be read. Try again in a moment.", "hrv newest") });
      }
    })();
    return () => { live = false; };
  }, []);

  // The minute runs on a 1 s tick; when it ends, the stored beats for exactly that minute are scored. Cancel drops it.
  const startMs = run.state === "running" ? run.startMs : null;
  useEffect(() => {
    if (startMs == null) return undefined;
    let live = true;
    const t = window.setInterval(() => {
      if (!countdown(startMs, now()).done) { setTick((n) => n + 1); return; }
      window.clearInterval(t);
      setRun({ state: "scoring" });
      const start = new Date(startMs).toISOString(), end = new Date(startMs + READING_SECONDS * 1000).toISOString();
      void bound.noopSpotHrv(start, end).then(
        (hrv) => { if (live) setRun({ state: "done", hrv }); },
        (e) => { if (live) setRun({ state: "error", message: friendlyError(e, "The reading couldn't be scored. Try again in a moment.", "hrv spot") }); },
      );
    }, 1000);
    return () => { live = false; window.clearInterval(t); };
  }, [startMs, now]);

  const c = startMs != null ? countdown(startMs, now()) : null;
  return (
    <Card title="HRV reading" accessory={<span className="hx-s">From stored beats</span>}>
      <section aria-label="Newest stored beats">
        {newest.state === "loading" && <p className="hx-k" role="status">Reading the newest beats…</p>}
        {newest.state === "none" && <p className="hx-k">No stored beats yet. They arrive when the strap syncs.</p>}
        {newest.state === "error" && <p className="hx-k" role="alert">{newest.message}</p>}
        {newest.state === "ready" && <>
          <p className="hx-k">The newest five minutes the strap synced, ending {jstClock(newest.endTs)} JST{isReading(newest.hrv) ? "" : ": not scored"}.</p>
          {isReading(newest.hrv)
            ? <Figures className="fx-figures">{readingFigures(newest.hrv).map((f) => <Figure key={f.label} label={f.label} value={f.value} />)}</Figures>
            : <p className="hx-s">{newest.hrv.reason ?? "Not enough clean beats in that stretch."}</p>}
        </>}
      </section>
      <section aria-label="Seated reading" className="hx-hrvr">
        {run.state === "running" && c ? <>
          <p className="hx-d" role="status">Sit still and breathe normally · {c.left} s left</p>
          <Meter label="Reading progress" value={c.fraction * 100} min={0} max={100} valueText={`${c.left} seconds left`} />
          <Button size="small" variant="secondary" onClick={() => setRun({ state: "idle" })}>Cancel</Button>
        </> : <Button size="small" variant="secondary" icon={Timer} loading={run.state === "scoring"} onClick={() => setRun({ state: "running", startMs: now() })}>Take a 60-second reading</Button>}
        {run.state === "done" && (isReading(run.hrv)
          ? <><p className="hx-d">Seated reading</p><Figures className="fx-figures">{readingFigures(run.hrv).map((f) => <Figure key={f.label} label={f.label} value={f.value} />)}</Figures></>
          : <p className="hx-k" role="status">{run.hrv.reason ?? "No reading was taken."}</p>)}
        {run.state === "error" && <p className="hx-k" role="alert">{run.message}</p>}
      </section>
      <p className="hx-s">{READING_NOTE}</p>
    </Card>
  );
}
