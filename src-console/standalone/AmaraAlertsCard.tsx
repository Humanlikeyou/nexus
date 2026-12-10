// Decision 0089 (Taisun 2026-12-10): every app notification and every buzz Amara starts on her own goes to his
// Telegram chat with Amara, from Amara's own bot. "Yes no quiet hours." One switch and a test, nothing else.
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { Button, InsetGroup, ListRow, Toggle } from "../ui";

export function AmaraAlertsCard() {
  const [on, setOn] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => bound.amaraAlertsGet()).then((s) => { if (live) setOn(s.telegram); }, () => { if (live) setOn(null); });
    return () => { live = false; };
  }, []);
  const flip = async (v: boolean) => {
    setNote(null);
    try { const s = await bound.amaraAlertsSet({ telegram: v }); setOn(s.telegram); setNote(s.telegram ? "On. Amara will message you about notices and buzzes." : "Off. Nothing is sent to Telegram."); }
    catch { setNote("Couldn't save that. Nothing changed."); }
  };
  const test = async () => {
    setTesting(true); setNote(null);
    try { await bound.amaraAlertsTest(); setNote("Sent. Check your chat with Amara."); }
    catch (e) { setNote(typeof e === "string" ? e : "The test didn't go through."); }
    finally { setTesting(false); }
  };
  return (
    <InsetGroup title="Amara on Telegram" footer="From Amara's own bot to your chat with her, any time of day. Buzzes you start yourself (Buzz strap, Done, a double-tap, breathing cues) aren't sent. Local-only mode stops it.">
      <ListRow title="Message me about notices and buzzes" subtitle="Every notice the app shows, and what each buzz Amara starts was for: smart wake, move nudges, Lucid cues, health alerts."
        accessory={<Toggle aria-label="Amara on Telegram" checked={!!on} disabled={on === null} disabledReason="This setting can't be read here." onCheckedChange={(v) => { void flip(v); }} />} />
      <ListRow title="Send a test" subtitle="One message to your chat with Amara, now."
        accessory={<Button size="small" variant="secondary" disabled={!on || testing} disabledReason="Turn it on first." onClick={() => { void test(); }}>{testing ? "Sending…" : "Send test"}</Button>} />
      {note && <p className="pk-note" role="status">{note}</p>}
    </InsetGroup>
  );
}
