// Settings › Health data › Strap automations (NOOP AutomationsView), on Amara's own strap link: wrist alerts,
// the inactivity buzz, double-tap actions, and locking the Mac when the strap comes off or walks out of range.
// Same NOOP keys in noop-settings.json; the Rust link reads them within ~10 s. Only while Amara owns the strap.
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { AutomationStatus_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { InsetGroup, ListRow, Select, TextField, Toggle } from "../ui";
import { DOUBLE_TAP_OPTIONS, hhmm, KEYS, parseHHMM, parseMinutes, RANGES, readAutomation, statusLines, type TapAction } from "./strapAutomationsModel";

export function StrapAutomationsGroup({ sync }: { sync: WhoopSyncStatus_Serialize | null }) {
  const [stored, setStored] = useState<Record<string, unknown> | null>(null);
  const [status, setStatus] = useState<AutomationStatus_Serialize | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const owns = !!sync?.amaraOwns;
  useEffect(() => {
    if (!owns) return undefined;
    let live = true;
    void Promise.resolve().then(() => bound.noopSettings()).then((s) => { if (live) setStored(s as Record<string, unknown>); }, () => { if (live) setStored({}); });
    const poll = () => void Promise.resolve().then(() => bound.strapAutomationStatus()).then((s) => { if (live) setStatus(s); }, () => undefined);
    poll();
    const t = window.setInterval(poll, 15_000);
    return () => { live = false; window.clearInterval(t); };
  }, [owns]);
  if (!owns) return null;

  const a = readAutomation(stored);
  const ready = stored != null;
  const save = (key: string, v: boolean | number | string) => {
    setStored((cur) => ({ ...(cur ?? {}), [key]: v }));
    void bound.noopSettingsSet(key, v).then(() => setMsg("Saved."), (e) => setMsg(friendlyError(e, "Couldn't save that setting. Try again in a moment.", "strap automation")));
  };
  const field = (key: string, shown: string, parse: (t: string) => number | null) => ({
    value: text[key] ?? shown,
    disabled: !ready,
    error: text[key] != null && parse(text[key]) == null ? "Check this value." : undefined,
    onChange: (e: { target: { value: string } }) => { const t = e.target.value; setText((c) => ({ ...c, [key]: t })); const n = parse(t); if (n != null) save(key, n); },
  });
  const lines = statusLines(status);
  const lockNote = "Locks this Mac the way NOOP does. You unlock it as usual.";

  return (
    <>
      <InsetGroup title="Strap automations" footer="Run on the strap link while Amara owns it, even with this window closed. NOOP's own settings, carried over.">
        <ListRow title="Wrist alerts" subtitle="A buzz on the strap for Amara's health notices and inactivity nudges"
          accessory={<Toggle aria-label="Wrist alerts" checked={a.wristAlerts} disabled={!ready} onCheckedChange={(v) => save(KEYS.wristAlerts, v)} />} />
        <ListRow title="Inactivity buzz" subtitle={a.wristAlerts ? `After ${a.threshold} min still, then every ${a.reNudge} min` : "Needs wrist alerts on"}
          accessory={<Toggle aria-label="Inactivity buzz" checked={a.inactivity} disabled={!ready} onCheckedChange={(v) => save(KEYS.inactivity, v)} />} />
        {a.inactivity && (
          <div className="settings__ha-form">
            <TextField label="Buzz after (minutes still)" inputMode="numeric" suffix="min" {...field(KEYS.threshold, String(a.threshold), (t) => parseMinutes(t, ...RANGES.threshold))} />
            <TextField label="Buzz again every" inputMode="numeric" suffix="min" {...field(KEYS.reNudge, String(a.reNudge), (t) => parseMinutes(t, ...RANGES.reNudge))} />
            <Toggle checked={a.activeHours} disabled={!ready} onCheckedChange={(v) => save(KEYS.activeHours, v)}>Only during active hours</Toggle>
            {a.activeHours && <>
              <TextField label="Active from (24-hour)" inputMode="numeric" placeholder="09:00" {...field(KEYS.activeStart, hhmm(a.activeStart), parseHHMM)} />
              <TextField label="Active until (24-hour)" inputMode="numeric" placeholder="17:00" {...field(KEYS.activeEnd, hhmm(a.activeEnd), parseHHMM)} />
            </>}
          </div>
        )}
        <ListRow title="Double-tap the strap" subtitle="What a double-tap does"
          accessory={<Select label="Double-tap action" hideLabel variant="menu" options={DOUBLE_TAP_OPTIONS} value={a.doubleTap} disabled={!ready} onChange={(e) => save(KEYS.doubleTap, e.target.value as TapAction)} />} />
        <ListRow title="Lock the Mac when the strap comes off" subtitle={lockNote}
          accessory={<Toggle aria-label="Lock the Mac when the strap comes off" checked={a.lockOff} disabled={!ready} onCheckedChange={(v) => save(KEYS.lockOff, v)} />} />
        <ListRow title="Lock the Mac when you walk away" subtitle="When the strap you're wearing drops out of range for over a minute"
          accessory={<Toggle aria-label="Lock the Mac when you walk away" checked={a.lockAway} disabled={!ready} onCheckedChange={(v) => save(KEYS.lockAway, v)} />} />
        {lines.length > 0 && <ListRow title="Lately" subtitle={lines.join(" · ")} />}
      </InsetGroup>
      {msg && <p role="status" className="settings__save-state">{msg}</p>}
    </>
  );
}
