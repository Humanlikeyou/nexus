// Fitness › Body › Live: the Live Body Console, read-only first (NOOP sidebar Live). Live heart rate and its
// short trace (the same feed and 2-minute rule as Home), the newest beats and RMSSD, beats in the last 24 hours,
// and the strap's connection and battery. No connect, scan, takeover, session or workout controls: those wait
// for Taisun's written OK. Nothing here starts Bluetooth or writes anything.
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RrRecent_Serialize, RrStatus_Serialize } from "../bindings.gen";
import { useLiveHeartRate } from "../hooks/useLiveHeartRate";
import { TRACE_HEIGHT, TRACE_WIDTH, traceShape } from "../lib/heartTrace";
import { Card, Figure, Figures } from "../ui";
import { liveView } from "./liveConsoleModel";
import type { WhoopSyncStatus } from "./noopMore";
import "./health2.css";
import "./liveConsole.css";

/** Strap status and beat counts refresh this often while the section is open and the window is visible. */
const REFRESH_MS = 30_000;

function usePoll<T>(read: () => Promise<T>): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    const run = () => { if (!document.hidden) void Promise.resolve().then(read).then((v) => { if (live) setValue(v); }, () => { if (live) setValue(null); }); };
    run();
    const t = window.setInterval(run, REFRESH_MS);
    document.addEventListener("visibilitychange", run);
    return () => { live = false; window.clearInterval(t); document.removeEventListener("visibilitychange", run); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each caller passes a fixed reader
  }, []);
  return value;
}

export function LiveConsole({ now }: { now?: () => number }) {
  const heart = useLiveHeartRate();
  const sync = usePoll<WhoopSyncStatus>(() => bound.whoopSyncStatus());
  const rrStatus = usePoll<RrStatus_Serialize>(() => bound.noopRrStatus());
  const rrRecent = usePoll<RrRecent_Serialize>(() => bound.noopRrRecent(5));
  const v = liveView({ heart, sync, rrStatus, rrRecent, now: (now ?? (() => Date.now() / 1000))() });
  const shape = heart ? traceShape(heart.samples, heart.at) : null;
  return (
    <div className="hx-live" data-live={v.live || undefined}>
      {v.owner && <p className="hx-take" role="note">{v.owner}</p>}
      <div className="hx-row hx-row--g2">
        <Card title="Heart rate" accessory={<span className="hx-s">{v.heartLine}</span>}>
          {v.live ? <>
            <p className="hx-num hx-live__bpm" aria-label={`${v.bpm} beats per minute, live`}>{v.bpm}<small>bpm</small></p>
            {shape?.dot && (
              <svg className="hx-live__trace" viewBox={`0 0 ${TRACE_WIDTH} ${TRACE_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`Heart rate over the last ${heart?.samples.length ?? 0} seconds`}>
                {shape.paths.map((d) => <path key={d} d={d} className="hx-hr__line" />)}
                <circle cx={shape.dot.x} cy={shape.dot.y} r="2.5" className="hx-live__dot" />
              </svg>
            )}
            <p className="hx-s">The last 89 seconds, from the strap through NOOP.</p>
          </> : <>
            <p className="hx-num hx-live__bpm hx-live__bpm--none">—<small>bpm</small></p>
            <p className="hx-k">No live reading. Live heart rate shows here while the strap is streaming; a reading older than two minutes isn&apos;t shown as live.</p>
          </>}
        </Card>
        <Card title="Strap">
          <Figures className="fx-figures">
            <Figure label="Connection" value={v.connection} />
            <Figure label="Battery" value={v.battery} />
            <Figure label="Last sync" value={v.lastSync} />
          </Figures>
          <p className="hx-s">Pairing and sync settings live in Settings › Health data.</p>
        </Card>
      </div>
      <Card title="Beat to beat" accessory={<span className="hx-s">Newest beat {v.newestBeat}</span>}>
        <Figures className="fx-figures">
          <Figure label="RMSSD (newest 5 min)" value={v.rmssd} />
          <Figure label="Beats in the last 24 h" value={v.beats24h} />
        </Figures>
        {v.tacho ? (
          <figure className="hx-tacho">
            <svg viewBox="0 0 100 55" preserveAspectRatio="none" role="img" aria-label={`Beat-to-beat intervals, ${v.tacho.n} beats over ${v.tacho.minutes} minutes, ${v.tacho.lo} to ${v.tacho.hi} ms, about ${v.tacho.bpm} bpm`}>
              <polyline className="hx-tacho__line" points={v.tacho.points} />
            </svg>
            <figcaption className="fx-muted">Each point is one heartbeat interval, the newest five minutes the store holds. Beats arrive when the strap syncs, so this trails live heart rate.</figcaption>
          </figure>
        ) : <p className="fx-muted">No beats to draw yet: the newest five minutes hold fewer than two clean intervals.</p>}
      </Card>
    </div>
  );
}
