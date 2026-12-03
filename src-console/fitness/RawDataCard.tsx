// Settings › Health data › Checks and strap-only controls › Raw data collector (NOOP #21). Shows what Amara's
// store holds in `rawBatch` (the strap's raw history frames, kept on offload) and saves a bounded window of the
// newest of them as CSV. Read-only. Live 100 Hz motion capture talks to the strap and is not built here.
import { Download } from "lucide-react";
import { useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RawFrames_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Badge, Button, Card, Figure, Figures, SegmentedControl } from "../ui";
import { failureState, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { hasRaw, RAW_EMPTY, RAW_LIVE_NOTE, RAW_WINDOWS, rawExportName, rawFigures, rawSavedMessage, type RawWindow } from "./rawDataModel";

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
      <p className="fx-muted">{RAW_LIVE_NOTE}</p>
    </Card>
  );
}
