import { IntelligenceOverlay } from "../design/SystemPrimitives";
import { Wordmark } from "../ui/Wordmark";
import { Clock } from "./Clock";
import { SyncAllButton, type StrapSyncOutcome } from "./SyncAllButton";
import "./CommandPalette.css";
import "./shell.css";

/** 52px unified toolbar under the overlay title bar. Both halves are window drag regions;
 *  their non-interactive children pass clicks through (shell.css) so dragging works anywhere but the buttons. */
export function Toolbar({ label, syncedAt, onRefresh, onSearch }: { label: string; /** When the app's data last finished loading. */ syncedAt: number | null; onRefresh: (strap: StrapSyncOutcome) => void; onSearch?: () => void }) {
  return (
    <IntelligenceOverlay>
      <header className="nexus-mark" data-tauri-drag-region><span className="wordmark-lockup" role="img" aria-label="Amara OS"><Wordmark size="sidebar" decorative /><span className="wordmark-os" aria-hidden="true">OS</span></span></header>
      <div className="field-clock" data-tauri-drag-region><span className="toolbar-location">{label}</span>{onSearch && <button type="button" className="toolbar-search" onClick={onSearch} aria-label="Search or ask Amara" aria-keyshortcuts="Meta+K"><span>Search or ask Amara…</span><kbd className="keycap">⌘K</kbd></button>}<Clock /><SyncAllButton syncedAt={syncedAt} onSync={onRefresh} /></div>
    </IntelligenceOverlay>
  );
}
