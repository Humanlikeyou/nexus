// The small notice at the bottom right ("Synced", "Muse connected", …). Taisun 2026-12-10: "it doesn't go away …
// it should go away with some type of animation after maybe a second or two." Every notice now leaves on its own
// (a quick fade and drop), except one that says something is still in progress, which waits to be replaced.
import { useEffect, useState } from "react";

/** How long a notice stays, in ms; null = until it is replaced (work still in progress). */
export function noticeLife(text: string, hasLink: boolean): number | null {
  if (/in progress$|…$/.test(text.trim())) return null;
  if (hasLink) return 5000; // time to click "Some sources unavailable ›"
  return text.startsWith("Synced") ? 2000 : 3500;
}
export const NOTICE_EXIT_MS = 280;

export function NoticeToast({ text, link, onDone }: { text: string; link?: { label: string; onClick: () => void } | null; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const life = noticeLife(text, !!link);
    if (life == null) return;
    const out = window.setTimeout(() => setLeaving(true), life);
    const done = window.setTimeout(onDone, life + NOTICE_EXIT_MS);
    return () => { window.clearTimeout(out); window.clearTimeout(done); };
  }, [text, link, onDone]);
  return (
    <div className="field-notice" aria-live="polite" data-leaving={leaving || undefined}>
      <i />{text}
      {link && <button type="button" className="take__ask" onClick={link.onClick}>{link.label}</button>}
    </div>
  );
}
