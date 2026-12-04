// Settings › Health data › Checks and strap-only controls › Raw data collector (NOOP #21). Shows what Amara's
// store holds in `rawBatch` (the strap's raw history frames, kept on offload) and saves a bounded window of the
// newest of them as CSV. Once Amara owns the strap (decision 0070), a user-started, bounded motion recording
// (30 s to 5 min) adds to it; nothing records in the background.
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RawFrames_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Badge, Button, Card, Figure, Figures, SegmentedControl } from "../ui";
import { failureState, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { hasRaw, MOTION_LENGTHS, MOTION_NOTE, motionLine, RAW_EMPTY, RAW_LIVE_NOTE, RAW_WINDOWS, rawExportName, rawFigures, rawSavedMessage, type MotionLength, type RawWindow } from "./rawDataModel";
import { strapConnected } from "./strapDevice";

/** The recording half: shown only while Amara is connected to the strap it owns. */
function MotionRecorder({ onKept }: { onKept: () => void }) {
  const [sync, setSync] = useState<WhoopSyncStatus_Serialize | null>(null);
  const [len, setLen] = useState<MotionLength>("60");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [nowS, setNowS] = useState(() => Date.now() / 1000);
  const recording = sync?.motionUntil != null;

  const was = useRef(false);
  const kept = useRef(onKept);
  useEffect(() => { kept.current = onKept; }, [onKept]);
  useEffect(() => {
    let live = true;
    const read = () => void bound.whoopSyncStatus().then((s) => {
      if (!live || !s) return; // no status yet (or none in a test mock): nothing to show, nothing to crash on
      const now = s.motionUntil != null;
      if (was.current && !now) { setMsg("Recording kept. It's in the raw frames above."); kept.current(); }
      was.current = now;
      setSync(s); setNowS(Date.now() / 1000);
    }, () => undefined);
    read();
    const id = window.setInterval(read, recording ? 1000 : 5000);
    return () => { live = false; window.clearInterval(id); };
  }, [recording]);

  if (!strapConnected(sync)) return <p className="fx-muted">{RAW_LIVE_NOTE}</p>;
  const act = async (action: { kind: "recordMotion"; seconds: number } | { kind: "stopMotion" }) => {
    setBusy(true); setMsg(null);
    try {
      setMsg((await bound.whoopStrap(action)).message);
      const s = await bound.whoopSyncStatus();
      was.current = s.motionUntil != null || action.kind === "stopMotion";
      setSync(s);
    }
    catch (e) { setMsg(friendlyError(e, "The strap didn't start recording. Check it's nearby, then try again.", "motion recording")); }
    finally { setBusy(false); }
  };
  return (
    <>
      <div className="fx-form">
        <SegmentedControl label="Recording length" size="small" value={len} options={MOTION_LENGTHS.map(({ value, label }) => ({ value, label }))} onChange={(v) => setLen(v as MotionLength)} />
        {recording
          ? <Button variant="secondary" size="small" loading={busy} onClick={() => { void act({ kind: "stopMotion" }); }}>Stop now</Button>
          : <Button variant="secondary" size="small" loading={busy} onClick={() => { void act({ kind: "recordMotion", seconds: Number(len) }); }}>Record motion</Button>}
      </div>
      {recording && <p className="fx-muted" aria-live="polite">{motionLine(sync, nowS)}</p>}
      {msg && <p role="status" className="fx-muted">{msg}</p>}
      <p className="fx-muted">{MOTION_NOTE}</p>
    </>
  );
}

async function loadRaw(): Promise<Load<RawFrames_Serialize>> {
  try {
    return { state: "live", value: await bound.noopRawFrames(null) };
  } catch (e) {
    return { state: failureState(e) };
  }
}

export function RawDataCard() {
  const [load, retry] = useLoad(loadRaw, "raw-frames");
  const [win, setWin] = useState<RawWindow>("15");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const raw = load.state === "live" ? load.value : null;
  const ready = hasRaw(raw);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const ex = (await bound.noopRawFrames(Number(win))).export;
      if (!ex || ex.batches === 0) { setMsg("No raw frames in that window."); return; }
      const path = await bound.noopSaveCsv(rawExportName(ex, win), ex.csv);
      if (path) setMsg(rawSavedMessage(path, ex));
    } catch (e) {
      setMsg(friendlyError(e, "Couldn't save the raw data. Try a shorter window.", "raw csv"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Raw data collector" accessory={<Badge tone={ready ? "success" : "neutral"}>{ready ? "Has raw frames" : "No raw frames"}</Badge>}>
      {load.state !== "live" && <PanelState load={load} what="raw frames" emptyHint="" onRetry={retry} />}
      {raw && !ready && <p className="fx-muted">{RAW_EMPTY}</p>}
      {raw && ready && (
        <>
          <Figures className="fx-figures">{rawFigures(raw).map((f) => <Figure key={f.label} label={f.label} value={f.value} />)}</Figures>
          <div className="fx-form">
            <SegmentedControl label="Export window" size="small" value={win} options={RAW_WINDOWS.map(({ value, label }) => ({ value, label }))} onChange={(v) => setWin(v as RawWindow)} />
            <Button variant="secondary" size="small" icon={Download} loading={busy} onClick={() => { void save(); }}>Export CSV</Button>
          </div>
          <p className="fx-muted">The newest raw frames in the window, as they came off the strap (hex), one row per batch. Up to 6 MB per export.</p>
        </>
      )}
      {msg && <p role="status" className="fx-muted">{msg}</p>}
      <MotionRecorder onKept={retry} />
    </Card>
  );
}
