import { useEffect, useState } from "react";
import { getSpankStatus, installSpankHelper, setSpankEnabled } from "../bridge";
import type { SpankStatus } from "../bindings.gen";
import { InsetGroup, ListRow, Toggle } from "../ui";

/** Taisun 2026-12-11: "every time I slap my laptop it makes a moaning sound … an on and off switch in the settings."
 *  taigrr/spank --sexy, run by a root helper while this is on and Amara OS is open (commands/spank.rs). */
export const SLAP_SOUND_COPY = {
  title: "Slap sound",
  subtitle: "Moans when you slap the laptop, any time Amara OS is open.",
  footer: "Uses spank's sexy mode. It stops within a couple of seconds when you turn this off or quit Amara OS.",
  setup: "The first time you turn this on, macOS asks for your password once so it can read the laptop's motion sensor.",
  notBundled: "Setup works from Amara OS in your Applications folder.",
  noSpank: "spank isn't installed at /usr/local/bin/spank, so there's nothing to play.",
  starting: "Turning on: slap the laptop in a couple of seconds.",
  on: "On. Slap the laptop.",
  error: "Couldn't change this setting. Try again.",
  readError: "Couldn't read the slap sound setting, so the switch stays greyed. Open Settings again to retry.",
};

/** Maps a backend rejection to short plain copy. Fixed codes only; raw text is never shown. A cancelled password
 *  prompt is his choice, so it says nothing. */
export function spankMessage(err: unknown): string | null {
  const raw = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  if (raw.startsWith("declined")) return null;
  if (raw.startsWith("refused: no_spank")) return SLAP_SOUND_COPY.noSpank;
  if (raw.startsWith("refused: not_bundled")) return SLAP_SOUND_COPY.notBundled;
  return SLAP_SOUND_COPY.error;
}

export function slapNote(s: SpankStatus | null, message: string | null): string {
  if (message) return message;
  if (!s) return SLAP_SOUND_COPY.footer;
  if (!s.spank_installed) return SLAP_SOUND_COPY.noSpank;
  if (!s.helper_installed) return SLAP_SOUND_COPY.setup;
  if (s.enabled) return s.running ? SLAP_SOUND_COPY.on : SLAP_SOUND_COPY.starting;
  return SLAP_SOUND_COPY.footer;
}

/** Settings › General. Off by default; reading never changes anything. */
export function SlapSoundGroup() {
  const [status, setStatus] = useState<SpankStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getSpankStatus().then((s) => { if (active) setStatus(s); }).catch(() => { if (active) setMessage(SLAP_SOUND_COPY.readError); });
    return () => { active = false; };
  }, []);
  // The helper picks the change up within ~2 s; read once more so "Turning on" becomes "On".
  useEffect(() => {
    if (!status?.enabled || status.running || !status.helper_installed) return;
    const t = setTimeout(() => { getSpankStatus().then(setStatus).catch(() => undefined); }, 3000);
    return () => clearTimeout(t);
  }, [status]);
  const change = async (next: boolean) => {
    setMessage(null);
    setBusy(true);
    try {
      // First time on: the one-time helper install behind macOS's password prompt (cancel = stays off).
      if (next && status && !status.helper_installed) setStatus(await installSpankHelper());
      setStatus(await setSpankEnabled(next));
    } catch (e) {
      setMessage(spankMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const noSpank = status != null && !status.spank_installed;
  return (
    <InsetGroup title="Slap sound" footer={slapNote(status, message)}>
      <ListRow title={SLAP_SOUND_COPY.title} subtitle={SLAP_SOUND_COPY.subtitle}
        accessory={<Toggle aria-label={SLAP_SOUND_COPY.title} checked={status?.enabled ?? false} disabled={status == null || noSpank || busy}
          disabledReason={status == null ? "The setting can't be read yet." : noSpank ? SLAP_SOUND_COPY.noSpank : undefined}
          onCheckedChange={(v) => { void change(v); }} />} />
    </InsetGroup>
  );
}
