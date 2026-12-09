// Fitness › Body › Live: the Live Body Console (NOOP sidebar Live). Live heart rate and its short trace (the same
// feed and 2-minute rule as Home), the newest beats and RMSSD, beats in the last 24 hours, and the strap's
// connection and battery. Once Amara owns the strap (decision 0070) a Live controls card adds Connect now, the
// live stream (a lease renewed while this section is open, stopped when you leave), signal trust while it streams,
// and a link to the seated HRV reading. Settings keeps battery, sync and takeover; there is one console.
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RrRecent_Serialize, RrStatus_Serialize } from "../bindings.gen";
import { useLiveHeartRate } from "../hooks/useLiveHeartRate";
import { friendlyError } from "../lib/friendlyError";
import { TRACE_HEIGHT, TRACE_WIDTH, traceShape } from "../lib/heartTrace";
import { Badge, Button, Card, Figure, Figures } from "../ui";
import { heartSource, LIVE_LEASE_S, LIVE_RENEW_MS, liveView, signalTrust } from "./liveConsoleModel";
import { strapConnected } from "./strapDevice";
import type { WhoopSyncStatus } from "./noopMore";
import "./health2.css";
import "./liveConsole.css";

/** Strap status and beat counts refresh this often while the section is open and the window is visible. */
const REFRESH_MS = 30_000;

export function usePoll<T>(read: () => Promise<T>): T | null {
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

const TRUST_TONE = { good: "success", fair: "warning", poor: "warning", none: "neutral" } as const;

/** The interactive half: only while Amara owns the strap. Everything here starts from a button. */
export function LiveControls({ initial, now, onHrv }: { initial: WhoopSyncStatus; now: () => number; onHrv?: () => void }) {
  const [sync, setSync] = useState<WhoopSyncStatus>(initial);
  const [busy, setBusy] = useState<"connect" | "stream" | "buzz" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const streaming = sync.liveUntil != null;
  const connected = strapConnected(sync);
  const streamingRef = useRef(false);
  useEffect(() => { streamingRef.current = streaming; }, [streaming]);

  // Fresh status every 2 s while streaming (signal trust), every 10 s otherwise.
  useEffect(() => {
    let on = true;
    const t = window.setInterval(() => { void bound.whoopSyncStatus().then((s) => { if (on) setSync(s); }, () => undefined); }, streaming ? 2000 : 10_000);
    return () => { on = false; window.clearInterval(t); };
  }, [streaming]);
  // Renew the lease while streaming; leaving the section stops the stream.
  useEffect(() => {
    if (!streaming) return undefined;
    const t = window.setInterval(() => { void bound.whoopStrap({ kind: "liveStream", seconds: LIVE_LEASE_S }).catch(() => undefined); }, LIVE_RENEW_MS);
    return () => window.clearInterval(t);
  }, [streaming]);
  useEffect(() => () => { if (streamingRef.current) void bound.whoopStrap({ kind: "stopLiveStream" }).catch(() => undefined); }, []);

  const connect = async () => {
    setBusy("connect"); setMsg(null);
    try { const s = await bound.whoopSyncStart(); if (s) setSync(s); } catch (e) { setMsg(friendlyError(e, "Amara couldn't start looking for the strap. Try again in a moment.", "strap connect")); } finally { setBusy(null); }
  };
  const toggle = async () => {
    setBusy("stream"); setMsg(null);
    try {
      await bound.whoopStrap(streaming ? { kind: "stopLiveStream" } : { kind: "liveStream", seconds: LIVE_LEASE_S });
      setSync(await bound.whoopSyncStatus());
    } catch (e) {
      setMsg(friendlyError(e, "The strap's live stream didn't respond. Check it's on your wrist and nearby, then try again.", "strap stream"));
    } finally { setBusy(null); }
  };
  const trust = signalTrust(sync, now());
  return (
    <Card title="Live controls" accessory={<Badge tone={TRUST_TONE[trust.level]}>{trust.label}</Badge>}>
      {!connected ? <>
        <p className="hx-k">{sync.reason ?? "Amara owns the strap but isn't connected right now."}</p>
        <Button size="small" variant="secondary" loading={busy === "connect"} onClick={() => { void connect(); }}>Connect now</Button>
      </> : <>
        <Figures className="fx-figures">
          <Figure label="Live heart rate" value={sync.liveBpm != null ? `${sync.liveBpm} bpm` : "—"} />
          <Figure label="Newest beat interval" value={sync.liveRrMs.length ? `${sync.liveRrMs[sync.liveRrMs.length - 1]} ms` : "—"} />
          <Figure label="Beats this connection" value={sync.liveRrBeats.toLocaleString("en-US")} />
        </Figures>
        <p className="hx-s" aria-live="polite">{trust.detail}</p>
        <div className="fx-form">
          <Button size="small" variant="secondary" loading={busy === "stream"} onClick={() => { void toggle(); }}>{streaming ? "Stop live stream" : "Start live stream"}</Button>
          {onHrv && <Button size="small" variant="secondary" onClick={onHrv}>Take a seated HRV reading</Button>}
          <Button size="small" variant="secondary" loading={busy === "buzz"} onClick={() => { setBusy("buzz"); setMsg(null); void bound.whoopStrap({ kind: "buzz" }).then((r) => setMsg(r.message), (e) => setMsg(friendlyError(e, "The strap didn't take the buzz. Check it's on your wrist and nearby, then try again.", "strap buzz"))).finally(() => setBusy(null)); }}>Buzz strap</Button>
        </div>
      </>}
      {msg && <p className="hx-k" role="status">{msg}</p>}
      <p className="hx-s">The live stream stays on while this section is open and stops when you leave it.</p>
    </Card>
  );
}

export function LiveConsole({ now, onHrv }: { now?: () => number; onHrv?: () => void }) {
  const heart = useLiveHeartRate();
  const sync = usePoll<WhoopSyncStatus>(() => bound.whoopSyncStatus());
  const rrStatus = usePoll<RrStatus_Serialize>(() => bound.noopRrStatus());
  const rrRecent = usePoll<RrRecent_Serialize>(() => bound.noopRrRecent(5));
  const v = liveView({ heart, sync, rrStatus, rrRecent, now: (now ?? (() => Date.now() / 1000))() });
  const shape = heart ? traceShape(heart.samples, heart.at) : null;
  return (
    <div className="hx-live" data-live={v.live || undefined}>
      {v.owner && <p className="hx-take" role="note">{v.owner}</p>}
      {sync?.amaraOwns && <LiveControls initial={sync} now={now ?? (() => Date.now() / 1000)} onHrv={onHrv} />}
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
            <p className="hx-s">{heartSource(sync)}</p>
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
