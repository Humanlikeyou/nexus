// Settings › Health data › Strap controls (Taisun 2026-12-09: "the buttons in settings don't work", "make sure all
// strap capabilities in NOOP are available in Amara"). NOOP's strap actions on Amara's own link: one-shot buzz,
// Sync now, Haptic Clock, stop a buzz, and the strap's own alarm (it buzzes at that time even if Amara is closed),
// with NOOP's smart wake window: Amara watches live heart rate inside the window and wakes you in light sleep.
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { buzzTimeNow, strapAct } from "../fitness/strapControl";
import { strapConnected } from "../fitness/strapDevice";
import { Button, InsetGroup, ListRow, TextField, Toggle } from "../ui";

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
/** The next time `hh:mm` comes round in JST, as unix seconds. */
export function nextAt(hhmm: string, now: Date = new Date()): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  const jstNow = new Date(now.getTime() + 9 * 3600_000);
  let t = Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate(), h, mi) - 9 * 3600_000;
  if (t <= now.getTime() + 60_000) t += 86_400_000;
  return Math.floor(t / 1000);
}

export const WAKE_WINDOW = { def: 30, min: 5, max: 60 } as const;
/** Smart wake window in minutes (NOOP SmartAlarmScheduler: 5-60), or null. */
export function wakeWindow(t: string): number | null {
  if (!/^\d{1,2}$/.test(t.trim())) return null;
  const n = Number(t);
  return n >= WAKE_WINDOW.min && n <= WAKE_WINDOW.max ? n : null;
}

export function StrapControlsGroup({ sync, onChanged }: { sync: WhoopSyncStatus_Serialize | null; onChanged?: () => void }) {
  const connected = strapConnected(sync);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [alarm, setAlarm] = useState<number | null>(null);
  const [time, setTime] = useState("07:00");
  const [armedWindow, setArmedWindow] = useState<number | null>(null);
  const [smart, setSmart] = useState(false);
  const [windowText, setWindowText] = useState(String(WAKE_WINDOW.def));
  useEffect(() => {
    void bound.whoopStrapAlarm().then(setAlarm, () => setAlarm(null));
    void Promise.resolve().then(() => bound.whoopStrapAlarmWindow()).then((w) => setArmedWindow(w ?? null), () => setArmedWindow(null));
  }, [sync?.state]);
  useEffect(() => {
    // NOOP's own switch (behavior.smartAlarmEnabled) is the starting point.
    void Promise.resolve().then(() => bound.noopSettings()).then((s) => setSmart((s as Record<string, unknown> | null)?.["behavior.smartAlarmEnabled"] === true), () => undefined);
  }, []);
  if (!sync?.amaraOwns) return null;

  const run = async (key: string, f: () => Promise<string | null | undefined>) => {
    setBusy(key); setMsg(null);
    try { const m = await f(); if (m) setMsg(m); }
    catch (e) { setMsg(friendlyError(e, "The strap didn't respond. Check it's on your wrist and nearby, then try again.", `strap ${key}`)); }
    // After a failure too: "not connected" means the page's status is stale, so read it again now.
    finally { setBusy(null); onChanged?.(); }
  };
  const at = nextAt(time);
  const win = wakeWindow(windowText);
  const toggleSmart = (on: boolean) => { setSmart(on); void Promise.resolve().then(() => bound.noopSettingsSet("behavior.smartAlarmEnabled", on)).catch(() => undefined); };
  const off = !connected;
  const why = off ? "Comes back when the strap reconnects" : undefined;

  return (
    <>
      <InsetGroup title="Strap controls" footer={connected
        ? "These talk to the strap now. The alarm lives on the strap itself, so it buzzes even if Amara is closed."
        : `Amara has the strap but isn't connected right now${sync.reason ? ` (${sync.reason})` : ""}. Keep it on your wrist and nearby; these come back on their own.`}>
        <ListRow title="Buzz strap" subtitle="One buzz, to find it or check it's working" accessory={<Button size="small" disabled={off} title={why} loading={busy === "buzz"} onClick={() => { void run("buzz", async () => (await strapAct({ kind: "buzz" })).message); }}>Buzz</Button>} />
        <ListRow title="Sync now" subtitle="Pull the strap's newest readings instead of waiting" accessory={<Button size="small" disabled={off} title={why} loading={busy === "sync" || sync.state === "syncing"} onClick={() => { void run("sync", async () => (await strapAct({ kind: "syncNow" })).message); }}>Sync now</Button>} />
        <ListRow title="Buzz the time" subtitle="Long buzzes are tens, short are units: hours, a pause, then minutes" accessory={<Button size="small" disabled={off} title={why} onClick={() => { const r = buzzTimeNow(); setMsg(r.pulses ? `Buzzing ${clock(Date.now() / 1000)} on your wrist.` : "Nothing to buzz at this minute."); }}>Buzz the time</Button>} />
        <ListRow title="Stop a buzz" subtitle="Stops the strap's motor if a buzz runs on" accessory={<Button size="small" disabled={off} title={why} loading={busy === "stop"} onClick={() => { void run("stop", async () => (await strapAct({ kind: "stopHaptics" })).message); }}>Stop</Button>} />
      </InsetGroup>
      <InsetGroup title="Strap alarm" footer="Set on the strap, like NOOP's alarm: the strap buzzes at that time (JST) even with Amara closed. Up to a day ahead. With smart wake, Amara also watches your heart rate in the window before and wakes you earlier if you're in light sleep.">
        <ListRow title={alarm ? `Set for ${clock(alarm)}` : "Off"}
          subtitle={alarm ? (armedWindow ? `Smart wake from ${clock(alarm - armedWindow * 60)}, in light sleep` : "On the strap now") : "No alarm on the strap from Amara"}
          accessory={alarm ? <Button size="small" disabled={off} title={why} loading={busy === "alarmOff"} onClick={() => { void run("alarmOff", async () => { const r = await strapAct({ kind: "disableAlarm" }); setAlarm(null); setArmedWindow(null); return r.message; }); }}>Turn off</Button> : undefined} />
        <ListRow title="Smart wake" subtitle={smart ? "Wakes you in light sleep inside the window; the alarm time is the latest" : "Wakes you at the exact time"}
          accessory={<Toggle aria-label="Smart wake" checked={smart} onCheckedChange={toggleSmart} />} />
        <div className="settings__ha-form">
          <TextField label="Wake time (24-hour, JST)" value={time} inputMode="numeric" placeholder="07:00" error={time && at == null ? "Use HH:MM, like 06:45." : undefined} onChange={(e) => setTime(e.target.value)} />
          {smart && <TextField label="Wake window" value={windowText} inputMode="numeric" suffix="min" error={win == null ? `Use ${WAKE_WINDOW.min} to ${WAKE_WINDOW.max} minutes.` : undefined} onChange={(e) => setWindowText(e.target.value)} />}
          <div className="settings__ha-actions">
          <Button size="small" variant="primary" disabled={off || at == null || (smart && win == null)} title={why} loading={busy === "alarm"} onClick={() => { if (at) void run("alarm", async () => { const w = smart ? win : null; const r = await strapAct({ kind: "setAlarm", at, window: w }); setAlarm(at); setArmedWindow(w); return r.message; }); }}>Set alarm</Button>
          <Button size="small" variant="secondary" disabled={off} title={why} loading={busy === "readAlarm"} onClick={() => { void run("readAlarm", async () => { const r = await strapAct({ kind: "readAlarm" }); return `${r.message}${r.rawHex ? ` ${r.rawHex}` : ""}`; }); }}>Read the alarm</Button>
          </div>
        </div>
      </InsetGroup>
      {msg && <p role="status" className="settings__save-state">{msg}</p>}
    </>
  );
}
