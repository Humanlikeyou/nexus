import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { ImportReport, ScoreStatus_Serialize, StoreSummary, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { Button, InsetGroup, ListRow } from "../ui";
import { scoreSummary, syncLabel } from "../fitness/noopMore";
import { plainKey } from "../fitness/noopPagesModel";
import { StrapDetailsGroup } from "./StrapDetailsGroup";
import { StrapAutomationsGroup } from "./StrapAutomationsGroup";
import { StrapControlsGroup } from "./StrapControlsGroup";

/** Plain labels for NOOP setting groups (keys are NOOP's UserDefaults names; secrets never reach this list). */
const GROUPS: { prefix: string; title: string }[] = [
  { prefix: "profile.", title: "Profile" },
  { prefix: "units.", title: "Units" },
  { prefix: "lucidDream.", title: "Lucid dreaming" },
  { prefix: "behavior.", title: "Strap behaviour and alerts" },
  { prefix: "inactivity.", title: "Inactivity buzz" },
  { prefix: "notif.", title: "Notifications" },
  { prefix: "sleep.", title: "Sleep page" },
  { prefix: "today.", title: "Today page" },
  { prefix: "windDown.", title: "Wind-down" },
];

/** Shown as live controls under Strap automations once Amara owns the strap, so not listed read-only too. */
const LIVE_PREFIXES = ["behavior.", "inactivity.", "notif."];

const human = (k: string) => plainKey(k.replace(/^[a-zA-Z]+\./, ""));
const show = (v: unknown) => (typeof v === "boolean" ? (v ? "On" : "Off") : typeof v === "number" ? String(Math.round(v * 100) / 100) : typeof v === "string" ? (v.length > 40 ? "Saved" : v) : "Saved");
const gb = (b: number) => `${(b / 1_000_000_000).toFixed(1)} GB`;

export function importSummary(r: ImportReport): string {
  const rows = r.tables.reduce((n, t) => n + t.amaraRows, 0);
  const missing = r.tables.reduce((n, t) => n + t.missing, 0);
  return r.ok ? `${rows.toLocaleString("en-US")} rows in ${r.tables.length} tables, every count matches NOOP.` : `${missing.toLocaleString("en-US")} rows didn't match. Run the import again.`;
}

/** How often Settings › Health data re-reads the strap link while it is open. */
export const STRAP_REFRESH_MS = 5000;

/** Settings › Health data (was Devices until design-1202 round 2): bring NOOP's history and settings into Amara, and who owns the strap. */
export function NoopTakeoverGroup() {
  const [report, setReport] = useState<ImportReport | null>(null);
  const [sync, setSync] = useState<WhoopSyncStatus_Serialize | null>(null);
  const [store, setStore] = useState<StoreSummary | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [score, setScore] = useState<ScoreStatus_Serialize | null>(null);
  const [busy, setBusy] = useState<"import" | "own" | "score" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = () => {
    void bound.noopImportLast().then(setReport, () => setReport(null));
    void bound.whoopSyncStatus().then(setSync, () => setSync(null));
    void bound.noopStoreSummary().then(setStore, () => setStore(null));
    void bound.noopSettings().then((s) => setSettings(s as Record<string, unknown>), () => setSettings({}));
    void bound.whoopScoreStatus().then(setScore, () => setScore(null));
  };
  useEffect(refresh, []);
  // Taisun 2026-12-10: the strap connects and drops on its own, but this page read its status once, so a
  // link that dropped while the page was open still showed Connected and Sync now said "not connected".
  useEffect(() => {
    const t = window.setInterval(() => { void bound.whoopSyncStatus().then(setSync, () => undefined); }, STRAP_REFRESH_MS);
    return () => window.clearInterval(t);
  }, []);

  const runImport = async () => {
    setBusy("import"); setMessage(null);
    try { const r = await bound.noopImportHistory(); setReport(r); setMessage(importSummary(r)); refresh(); }
    catch (e) { setMessage(typeof e === "string" && e.length < 160 ? e : "The import didn't finish. NOOP's data wasn't changed."); }
    finally { setBusy(null); }
  };
  const rescore = async () => {
    setBusy("score"); setMessage(null);
    try { const r = await bound.whoopScoreNow(null); setMessage(r.ok ? `Scores updated from raw data: ${r.days} days, ${r.recoveryRows} with recovery.` : (r.error ?? "Scoring didn't finish.")); refresh(); }
    catch { setMessage("Scoring didn't finish. Your data wasn't changed."); }
    finally { setBusy(null); }
  };
  const toggleOwner = async () => {
    setBusy("own"); setMessage(null);
    try { setSync(sync?.amaraOwns ? await bound.whoopGiveStrapBack() : await bound.whoopTakeStrap()); }
    catch (e) { setMessage(typeof e === "string" && e.length < 200 ? e : "That didn't work. Nothing changed."); }
    finally { setBusy(null); }
  };

  const keys = Object.keys(settings);
  return (
    <section aria-label="NOOP in Amara" id="noop-takeover">
      <InsetGroup title="Your WHOOP data in Amara" footer="Amara copies NOOP's store read-only, merges it into its own health folder and checks every table's row count. Running it again only adds what's new. Scores are worked out by NOOP's own engine, built into Amara, so they match NOOP.">
        <ListRow title="NOOP history" subtitle={report ? `${report.mode === "copy" ? "Imported" : "Updated"} ${new Date(report.finishedAt * 1000).toLocaleString("en-US")} · ${importSummary(report)}` : "Not imported yet"}
          accessory={<Button size="small" variant="primary" loading={busy === "import"} onClick={() => { void runImport(); }}>{report ? "Import again" : "Import all history"}</Button>} />
        {store && <ListRow title="Health store" subtitle={`${store.owner === "amara" ? "Amara's own" : "Still NOOP's"} · ${gb(store.bytes)} · about ${store.tables.reduce((n, t) => n + t.rows, 0).toLocaleString("en-US")} rows`} />}
        <ListRow title="Scores" subtitle={scoreSummary(score)}
          accessory={score?.available ? <Button size="small" loading={busy === "score" || score.running} onClick={() => { void rescore(); }}>Recompute scores</Button> : undefined} />
        <ListRow title="Strap" subtitle={sync ? `${syncLabel(sync)}${sync.reason ? ` · ${sync.reason}` : ""}` : "Unknown"}
          accessory={sync && (sync.enabled || sync.amaraOwns) ? <Button size="small" loading={busy === "own"} onClick={() => { void toggleOwner(); }}>{sync.amaraOwns ? "Give the strap back to NOOP" : "Let Amara own the strap"}</Button> : undefined} />
      </InsetGroup>
      {message && <p role="status" className="settings__save-state">{message}</p>}
      <StrapDetailsGroup settings={settings} sync={sync} onChanged={() => { void bound.whoopSyncStatus().then(setSync, () => undefined); }} />
      <StrapControlsGroup sync={sync} onChanged={() => { void bound.whoopSyncStatus().then(setSync, () => undefined); }} />
      <StrapAutomationsGroup sync={sync} />
      {keys.length > 0 && GROUPS.filter((g) => !(sync?.amaraOwns && LIVE_PREFIXES.includes(g.prefix))).map((g) => {
        const ks = keys.filter((k) => k.startsWith(g.prefix));
        if (!ks.length) return null;
        return (
          <InsetGroup key={g.prefix} title={`NOOP · ${g.title}`}>
            {ks.map((k) => <ListRow key={k} title={human(k)} value={show(settings[k])} />)}
          </InsetGroup>
        );
      })}
    </section>
  );
}
