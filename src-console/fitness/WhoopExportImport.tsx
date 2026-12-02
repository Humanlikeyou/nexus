import { listen } from "@tauri-apps/api/event";
import { FileArchive, FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { ExportReport } from "../bindings.gen";
import { readableError } from "../lib/format";
import { Badge, Button, Meter, SegmentedControl, Sheet } from "../ui";
import { canImport, exportRows, lastText, rangeText, stageText, verdict } from "./whoopExportModel";
import "./whoopExport.css";

type Phase = "choose" | "reading" | "preview" | "importing" | "done" | "error";
type Pick = "zip" | "folder";
const PROGRESS_EVENT = "whoop-export://progress";

function Counts({ report, label }: { report: ExportReport; label: string }) {
  const rows = exportRows(report);
  return (
    <table className="wx-table" aria-label={label}>
      <thead><tr><th scope="col"><span className="wx-sr">Kind</span></th><th scope="col">In the export</th><th scope="col">{report.applied ? "Added" : "New"}</th><th scope="col">Already in Amara</th><th scope="col" title="The strap or NOOP already has that day, night or workout">Kept as is</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}><th scope="row">{r.label}</th><td>{r.found.toLocaleString("en-US")}</td><td className={r.added ? "wx-new" : undefined}>{r.added.toLocaleString("en-US")}</td><td>{r.before.toLocaleString("en-US")}</td><td>{r.kept.toLocaleString("en-US")}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function Notes({ report }: { report: ExportReport }) {
  const invalid = report.days.invalid + report.sleeps.invalid + report.workouts.invalid + report.journal.invalid;
  const notes = [
    ...(report.napsSkipped > 0 ? [`${report.napsSkipped.toLocaleString("en-US")} ${report.napsSkipped === 1 ? "nap is" : "naps are"} in the file. Naps aren't imported.`] : []),
    ...(invalid > 0 ? [`${invalid.toLocaleString("en-US")} ${invalid === 1 ? "row has" : "rows have"} no usable time and ${invalid === 1 ? "was" : "were"} skipped.`] : []),
    ...report.warnings,
  ];
  if (notes.length === 0) return null;
  return <ul className="wx-notes" aria-label="Notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>;
}

/**
 * Settings › Health data › Data sources: import WHOOP's official data export (zip or folder of CSVs). A sheet walks
 * choose → preview (counts and date range, nothing written) → import (progress) → result. The strap and NOOP always
 * win a day, a night or a workout they already have; nothing is deleted.
 */
export function WhoopExportImport() {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("choose");
  const [pick, setPick] = useState<Pick>("zip");
  const [report, setReport] = useState<ExportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ stage: string; done: number; total: number }>({ stage: "reading", done: 0, total: 0 });
  const [last, setLast] = useState<ExportReport | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void Promise.resolve().then(() => bound.whoopExportLast()).then((r) => { if (alive.current) setLast((r ?? null) as ExportReport | null); }, () => undefined);
    return () => { alive.current = false; };
  }, []);

  // Progress events only while an import runs.
  useEffect(() => {
    if (phase !== "importing") return;
    let off: (() => void) | undefined;
    let cancelled = false;
    void listen<{ stage: string; done: number; total: number }>(PROGRESS_EVENT, (e) => setProgress(e.payload)).then((u) => { if (cancelled) u(); else off = u; }, () => undefined);
    return () => { cancelled = true; off?.(); };
  }, [phase]);

  const close = () => { if (phase === "reading" || phase === "importing") return; setOpen(false); };
  const start = () => { setOpen(true); setPhase("choose"); setReport(null); setError(null); };

  const choose = () => {
    setPhase("reading");
    setError(null);
    void bound.whoopExportPreview(pick).then(
      (r) => { if (!alive.current) return; if (!r) { setPhase(report ? "preview" : "choose"); return; } setReport(r as ExportReport); setPhase("preview"); },
      (e) => { if (!alive.current) return; setError(readableError(e)); setPhase("error"); },
    );
  };

  const run = () => {
    setPhase("importing");
    setProgress({ stage: "reading", done: 0, total: 0 });
    void bound.whoopExportImport().then(
      (r) => { if (!alive.current) return; setReport(r as ExportReport); setLast(r as ExportReport); setPhase("done"); },
      (e) => { if (!alive.current) return; setError(readableError(e)); setPhase("error"); },
    );
  };

  const lastLine = lastText(last);
  return (
    <span className="fx-import wx-entry">
      <Button variant="secondary" size="small" icon={FileArchive} onClick={start}>WHOOP data export (zip or folder)</Button>
      {lastLine && <span className="fx-muted" role="status">{lastLine}</span>}
      <Sheet open={open} title="Import a WHOOP data export" onClose={close} className="wx-sheet">
        {phase === "choose" && (
          <>
            <p className="wx-lead">Bring your WHOOP history into Amara. The strap and NOOP always win: a day, a night or a workout they already have stays exactly as it is, and nothing is ever deleted. Nothing leaves this Mac.</p>
            <ol className="wx-steps" aria-label="How to get your export">
              <li>In the WHOOP app, open <b>More</b>, then <b>App Settings</b>, then <b>Data Export</b>, and tap <b>Create Export</b>.</li>
              <li>WHOOP emails you a download link, usually within a day. It expires after 7 days.</li>
              <li>Download the zip, then choose it here. You can choose the unzipped folder instead.</li>
            </ol>
            <div className="wx-choose">
              <SegmentedControl label="Export format" value={pick} onChange={setPick} options={[{ value: "zip", label: "Zip file", icon: FileArchive }, { value: "folder", label: "Unzipped folder", icon: FolderOpen }]} />
              <Button variant="primary" size="small" onClick={choose}>Choose…</Button>
            </div>
            <div className="ui-sheet__actions"><p>You see what would change before anything is saved.</p><Button variant="secondary" size="small" onClick={close}>Cancel</Button></div>
          </>
        )}
        {phase === "reading" && (
          <>
            <p className="wx-lead" role="status">Reading the export and checking it against your health data…</p>
            <Meter label="Reading the export" value={null} />
          </>
        )}
        {(phase === "preview" || phase === "done") && report && (
          <>
            <div className="wx-head">
              <div className="wx-head__main"><b className="wx-file">{report.fileName || "WHOOP export"}</b>{rangeText(report) && <span className="wx-range">{rangeText(report)}</span>}</div>
              <Badge tone={report.applied ? "success" : "neutral"}>{report.applied ? "Imported" : "Preview, nothing saved yet"}</Badge>
            </div>
            <p className="wx-verdict" role="status">{verdict(report)}</p>
            <Counts report={report} label={report.applied ? "What was imported" : "What importing would do"} />
            <Notes report={report} />
            <div className="ui-sheet__actions">
              <p>{report.applied ? "All of it is marked as whoop-export." : "Importing twice is safe: the second time adds nothing."}</p>
              {phase === "preview" ? (
                <>
                  <Button variant="secondary" size="small" onClick={() => setPhase("choose")}>Choose another</Button>
                  <Button variant="primary" size="small" disabled={!canImport(report)} onClick={run}>{canImport(report) ? "Import" : "Nothing new"}</Button>
                </>
              ) : <Button variant="primary" size="small" onClick={close}>Done</Button>}
            </div>
          </>
        )}
        {phase === "importing" && (
          <>
            <p className="wx-lead" role="status">{stageText(progress.stage, progress.done, progress.total)}</p>
            <Meter label="Import progress" value={progress.total > 0 ? progress.done / progress.total : null} min={0} max={1} valueText={progress.total > 0 ? `${Math.round((progress.done / progress.total) * 100)}%` : undefined} />
            <p className="wx-hint">Keep Amara open. It saves in one step, so quitting now leaves your data as it was.</p>
          </>
        )}
        {phase === "error" && (
          <>
            <p className="wx-lead wx-error" role="alert">{error ?? "The import didn't work."}</p>
            <p className="wx-hint">Nothing was changed.</p>
            <div className="ui-sheet__actions"><p /><Button variant="secondary" size="small" onClick={close}>Close</Button><Button variant="primary" size="small" onClick={() => setPhase("choose")}>Try again</Button></div>
          </>
        )}
      </Sheet>
    </span>
  );
}
