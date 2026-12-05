// Fitness › Body › Health monitor › HRV reading (NOOP "Take an HRV reading"). The newest stored five minutes
// scored with noop_session_hrv, and a 60-second seated reading scored with noop_spot_hrv. While NOOP owns the
// strap the reading scores whatever beats synced for that minute. Once Amara owns the strap (decision 0070) the
// same button holds the strap's live beat stream on for the minute, then scores the beats that arrived; a stream
// with heart rate but no R-R says so. Still one HRV card.
import { Timer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { commands as bound } from "../bindings.gen";
import type { SessionHrv_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, Card, Figure, Figures, Meter } from "../ui";
import { countdown, isReading, jstClock, LIVE_LEASE_SECONDS, LIVE_READING_NOTE, liveBeatsDuring, newestWindow, NO_LIVE_RR, READING_NOTE, READING_SECONDS, readingFigures } from "./hrvReadingModel";
import { strapConnected } from "./strapDevice";

type Newest = { state: "loading" } | { state: "none" } | { state: "error"; message: string } | { state: "ready"; endTs: number; hrv: SessionHrv_Serialize };
type Run = { state: "idle" } | { state: "starting" } | { state: "running"; startMs: number; live: boolean; beatsBefore: number } | { state: "scoring" } | { state: "done"; hrv: SessionHrv_Serialize } | { state: "noLiveRr" } | { state: "error"; message: string };

const stopLive = () => void bound.whoopStrap({ kind: "stopLiveStream" }).catch(() => undefined);

const realNow = () => Date.now();

export function HrvReadingCard({ now = realNow, children, className }: { now?: () => number; children?: ReactNode; className?: string }) {
  const [newest, setNewest] = useState<Newest>({ state: "loading" });
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [, setTick] = useState(0);
  const [strap, setStrap] = useState<WhoopSyncStatus_Serialize | null>(null);
  const live = strapConnected(strap);

  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => bound.whoopSyncStatus()).then((s) => { if (on) setStrap(s); }, () => undefined);
    return () => { on = false; };
  }, []);

  const start = async () => {
    if (!live) { setRun({ state: "running", startMs: now(), live: false, beatsBefore: 0 }); return; }
    setRun({ state: "starting" });
    try {
      const before = await bound.whoopSyncStatus();
      await bound.whoopStrap({ kind: "liveStream", seconds: LIVE_LEASE_SECONDS });
      setRun({ state: "running", startMs: now(), live: true, beatsBefore: before.liveRrBeats });
    } catch (e) {
      setRun({ state: "error", message: friendlyError(e, "The strap's live stream didn't start. Check it's on your wrist and nearby, then try again.", "hrv live") });
    }
  };
  const cancel = () => { if (run.state === "running" && run.live) stopLive(); setRun({ state: "idle" }); };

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
  const liveRun = run.state === "running" && run.live;
  const beatsBefore = run.state === "running" ? run.beatsBefore : 0;
  useEffect(() => {
    if (startMs == null) return undefined;
    let on = true;
    const t = window.setInterval(() => {
      if (!countdown(startMs, now()).done) { setTick((n) => n + 1); return; }
      window.clearInterval(t);
      setRun({ state: "scoring" });
      const start = new Date(startMs).toISOString(), end = new Date(startMs + READING_SECONDS * 1000).toISOString();
      void (async () => {
        try {
          if (liveRun) {
            stopLive();
            const after = await bound.whoopSyncStatus();
            if (liveBeatsDuring(beatsBefore, after.liveRrBeats) === 0) { if (on) setRun({ state: "noLiveRr" }); return; }
          }
          const hrv = await bound.noopSpotHrv(start, end);
          if (on) setRun({ state: "done", hrv });
        } catch (e) {
          if (on) setRun({ state: "error", message: friendlyError(e, "The reading couldn't be scored. Try again in a moment.", "hrv spot") });
        }
      })();
    }, 1000);
    return () => { on = false; window.clearInterval(t); };
  }, [startMs, now, liveRun, beatsBefore]);

  const c = startMs != null ? countdown(startMs, now()) : null;
  return (
    <Card title="HRV reading" className={className} accessory={<span className="hx-s">{live ? "Live from your strap" : "From stored beats"}</span>}>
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
          <Button size="small" variant="secondary" onClick={cancel}>Cancel</Button>
        </> : <Button size="small" variant="secondary" icon={Timer} loading={run.state === "scoring" || run.state === "starting"} onClick={() => { void start(); }}>Take a 60-second reading</Button>}
        {run.state === "done" && (isReading(run.hrv)
          ? <><p className="hx-d">Seated reading</p><Figures className="fx-figures">{readingFigures(run.hrv).map((f) => <Figure key={f.label} label={f.label} value={f.value} />)}</Figures></>
          : <p className="hx-k" role="status">{run.hrv.reason ?? "No reading was taken."}</p>)}
        {run.state === "noLiveRr" && <p className="hx-k" role="status">{NO_LIVE_RR}</p>}
        {run.state === "error" && <p className="hx-k" role="alert">{run.message}</p>}
      </section>
      <p className="hx-s">{live ? LIVE_READING_NOTE : READING_NOTE}</p>
      {children}
    </Card>
  );
}
