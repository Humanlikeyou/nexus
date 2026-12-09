// Settings › Health data › WHOOP strap › Strap details (NOOP #19 #20). Read-only from NOOP's saved settings
// until Amara owns the strap; then name and firmware come live, and rename, body location and feature flags
// talk to the strap through Amara's own link (decision 0070). Every strap action is started by a button.
import { useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { StrapAction, StrapReply_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, InsetGroup, ListRow, Sheet, TextField } from "../ui";
import { nameError, STRAP_DETAILS_EMPTY, STRAP_DETAILS_FOOTER, STRAP_DETAILS_LIVE_FOOTER, STRAP_DETAILS_RECONNECT_FOOTER, strapConnected, strapFacts } from "../fitness/strapDevice";

type Busy = StrapAction["kind"] | null;

export function StrapDetailsGroup({ settings, sync, onChanged }: { settings: Record<string, unknown>; sync: WhoopSyncStatus_Serialize | null; onChanged?: () => void }) {
  const connected = strapConnected(sync);
  const facts = strapFacts(settings, connected ? sync : null);
  const [busy, setBusy] = useState<Busy>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [reply, setReply] = useState<StrapReply_Serialize | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const err = touched ? nameError(name) : null;

  const run = async (action: StrapAction) => {
    setBusy(action.kind); setMsg(null);
    try {
      const r = await bound.whoopStrap(action);
      setReply(r); setMsg(r.message); onChanged?.();
      return true;
    } catch (e) {
      setMsg(friendlyError(e, "The strap didn't respond. Check it's on your wrist and nearby, then try again.", `strap ${action.kind}`));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const rename = async () => {
    setTouched(true);
    if (nameError(name)) return;
    if (await run({ kind: "rename", name: name.trim() })) { setRenaming(false); setName(""); setTouched(false); }
  };

  return (
    <>
      <InsetGroup title="Strap details" footer={connected ? STRAP_DETAILS_LIVE_FOOTER : sync?.amaraOwns ? STRAP_DETAILS_RECONNECT_FOOTER : STRAP_DETAILS_FOOTER}>
        {facts.length > 0 ? facts.map((f) => <ListRow key={f.label} title={f.label} subtitle={f.live ? "From the strap" : "From NOOP's settings"} value={f.value} />)
          : <ListRow title="Model and firmware" subtitle={connected ? "The strap hasn't sent them yet. Use Read again." : STRAP_DETAILS_EMPTY} />}
        {connected && (
          <>
            <ListRow title="Name and firmware" subtitle="Ask the strap again" accessory={<Button size="small" loading={busy === "readInfo"} onClick={() => { void run({ kind: "readInfo" }); }}>Read again</Button>} />
            <ListRow title="Strap name" subtitle="What the strap advertises over Bluetooth" accessory={<Button size="small" onClick={() => { setRenaming(true); setMsg(null); }}>Rename strap</Button>} />
            <ListRow title="Body location" subtitle="The strap's own reply, shown raw" accessory={<Button size="small" loading={busy === "bodyLocation"} onClick={() => { void run({ kind: "bodyLocation" }); }}>Ask the strap</Button>} />
            <ListRow title="Feature flags" subtitle="The flag names this firmware knows" accessory={<Button size="small" loading={busy === "featureFlags"} onClick={() => { void run({ kind: "featureFlags" }); }}>List flags</Button>} />
          </>
        )}
      </InsetGroup>
      {msg && <p role="status" className="settings__save-state">{msg}</p>}
      {reply?.rawHex && <p className="settings__save-state"><code>{reply.rawHex}</code></p>}
      {reply && reply.flags.length > 0 && (
        <InsetGroup title={`Flags the strap listed${reply.flagsComplete ? "" : " (may be incomplete)"}`}>
          {reply.flags.map((f) => <ListRow key={f} title={f} />)}
        </InsetGroup>
      )}
      <Sheet open={renaming} title="Rename strap" onClose={() => { setRenaming(false); setTouched(false); }}>
        <form onSubmit={(e) => { e.preventDefault(); void rename(); }}>
          <TextField label="New name" value={name} maxLength={24} description="Up to 24 characters. The strap restarts to apply it, and macOS asks you to approve first." error={err ?? undefined} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} />
          <Button type="submit" variant="primary" loading={busy === "rename"}>Rename</Button>
        </form>
      </Sheet>
    </>
  );
}
