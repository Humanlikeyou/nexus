// Life › Overview › What Amara changed (decision 0090, Taisun 2026-12-11: "I want her to be able to orchestrate my life
// on her own. If I have objections to a change I'll let her know."). Her latest changes, each with Undo. When she
// changes something, Life re-reads its stores so the page shows it.
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { inTauri } from "../lib/localStores";
import { Button, Card } from "../ui";
import { LIFE_EVENT } from "./lifeApi";

type Change = { at: string; summary: string; undone: boolean; canUndo: boolean };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
export const CHANGES_EVERY_MS = 30_000;

export function AmaraChanges() {
  const [rows, setRows] = useState<Change[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const newest = useRef<string | null>(null);
  const load = async () => {
    try {
      const r = (await bound.amaraChanges(5)) as unknown as Change[];
      const top = r[0]?.at ?? null;
      if (newest.current !== null && top !== newest.current) { try { window.dispatchEvent(new Event(LIFE_EVENT)); } catch { /* no window */ } }
      newest.current = top;
      setRows(r);
    } catch { setRows(null); }
  };
  useEffect(() => {
    if (!inTauri()) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads an external log on mount and every 30 s
    void load();
    const t = window.setInterval(() => { void load(); }, CHANGES_EVERY_MS);
    return () => window.clearInterval(t);
  }, []);
  if (!rows || rows.length === 0) return null;
  const undo = async (c: Change) => {
    setMsg(null);
    try { setMsg(await bound.amaraChangeUndo(c.at)); try { window.dispatchEvent(new Event(LIFE_EVENT)); } catch { /* no window */ } await load(); }
    catch (e) { setMsg(typeof e === "string" ? e : "That couldn't be undone."); }
  };
  return (
    <Card title="What Amara changed" className="lg-changes">
      <ul className="lg-todo" aria-label="What Amara changed">
        {rows.map((c) => (
          <li key={c.at} data-done={c.undone || undefined}>
            <span className="lg-todo__t">{c.summary}<small>{c.undone ? "Undone" : when(c.at)}</small></span>
            {c.canUndo && !c.undone && <Button size="small" variant="plain" aria-label={`Undo: ${c.summary}`} onClick={() => { void undo(c); }}>Undo</Button>}
          </li>
        ))}
      </ul>
      {msg && <p className="pk-note" role="status">{msg}</p>}
    </Card>
  );
}
