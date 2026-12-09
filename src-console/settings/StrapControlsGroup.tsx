// Settings › Health data › Strap controls (Taisun 2026-12-09: "the buttons in settings don't work", "make sure all
// strap capabilities in NOOP are available in Amara"). NOOP's strap actions on Amara's own link: one-shot buzz,
// Sync now, Haptic Clock, stop a buzz, and the strap's own alarm (it buzzes at that time even if Amara is closed).
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { buzzTimeNow, strapAct } from "../fitness/strapControl";
import { strapConnected } from "../fitness/strapDevice";
import { Button, InsetGroup, ListRow, TextField } from "../ui";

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

export function StrapControlsGroup({ sync, onChanged }: { sync: WhoopSyncStatus_Serialize | null; onChanged?: () => void }) {
  const connected = strapConnected(sync);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [alarm, setAlarm] = useState<number | null>(null);
  const [time, setTime] = useState("07:00");
  useEffect(() => { void bound.whoopStrapAlarm().then(setAlarm, () => setAlarm(null)); }, [sync?.state]);
  if (!sync?.amaraOwns) return null;

  const run = async (key: string, f: () => Promise<string | null | undefined>) => {
    setBusy(key); setMsg(null);
    try { const m = await f(); if (m) setMsg(m); onChanged?.(); }
    catch (e) { setMsg(friendlyError(e, "The strap didn't respond. Check it's on your wrist and nearby, then try again.", `strap ${key}`)); }
    finally { setBusy(null); }
  };
  const at = nextAt(time);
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
      <InsetGroup title="Strap alarm" footer="Set on the strap, like NOOP's alarm: the strap buzzes at that time (JST) even with Amara closed. Up to a day ahead.">
        <ListRow title={alarm ? `Set for ${clock(alarm)}` : "Off"} subtitle={alarm ? "On the strap now" : "No alarm on the strap from Amara"}
          accessory={alarm ? <Button size="small" disabled={off} title={why} loading={busy === "alarmOff"} onClick={() => { void run("alarmOff", async () => { const r = await strapAct({ kind: "disableAlarm" }); setAlarm(null); return r.message; }); }}>Turn off</Button> : undefined} />
        <div className="settings__ha-form">
          <TextField label="Wake time (24-hour, JST)" value={time} inputMode="numeric" placeholder="07:00" error={time && at == null ? "Use HH:MM, like 06:45." : undefined} onChange={(e) => setTime(e.target.value)} />
          <div className="settings__ha-actions">
          <Button size="small" variant="primary" disabled={off || at == null} title={why} loading={busy === "alarm"} onClick={() => { if (at) void run("alarm", async () => { const r = await strapAct({ kind: "setAlarm", at }); setAlarm(at); return r.message; }); }}>Set alarm</Button>
          <Button size="small" variant="secondary" disabled={off} title={why} loading={busy === "readAlarm"} onClick={() => { void run("readAlarm", async () => { const r = await strapAct({ kind: "readAlarm" }); return `${r.message}${r.rawHex ? ` ${r.rawHex}` : ""}`; }); }}>Read the alarm</Button>
          </div>
        </div>
      </InsetGroup>
      {msg && <p role="status" className="settings__save-state">{msg}</p>}
    </>
  );
}
