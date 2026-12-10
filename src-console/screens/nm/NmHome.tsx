/**
 * Prompt 33, mock-up 01 (the idle Neuro page): the header with the headset strip, Start a session (four tiles),
 * Brainwave rings, Sessions (rail + the open session) and Progress. Every number comes from the headset, saved
 * sessions, calibrations or NOOP; where nothing is saved yet the card stays and says so.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, Circle, Headphones, Heart } from "lucide-react";
import { RING_BANDS, placeOf, sessionShares, usualBandRanges, type Range } from "../../design1118/three/neuroData";
import type { SessionWithSamples } from "../../neuro/sessionSamples";
import { score } from "../../neuro/sessionSamples";
import { BAND_GLYPH, BandDonut, LiveRings, NmCard } from "./NmParts";

export type TileMode = "nf" | "bio" | "hemi" | "raw";
export const TILES: Array<{ id: TileMode; title: string; line: string; icon: ReactNode }> = [
  { id: "nf", title: "Neurofeedback", line: "Brain → tone & light", icon: <Activity aria-hidden="true" /> },
  { id: "bio", title: "Biofeedback", line: "Heart · breath · stillness", icon: <Heart aria-hidden="true" /> },
  { id: "hemi", title: "Hemi-Sync", line: "Guided audio", icon: <Headphones aria-hidden="true" /> },
  { id: "raw", title: "Just record", line: "Raw EEG, no feedback", icon: <Circle aria-hidden="true" fill="currentColor" strokeWidth={0} style={{ transform: "scale(.55)" }} /> },
];

/** Page header: eyebrow, 44 px "Neuro", one line; the headset strip on the right. */
export function NmHeader({ line, right, live }: { line: ReactNode; right?: ReactNode; live?: boolean }) {
  return (
    <header className="nm-head r3-hero" data-live={live ? "" : undefined}>
      <div className="nm-head__text">
        <span className="nm-eyebrow">Mind–Body</span>
        <h1 className="nm-head__title">Neuro</h1>
        <p className="nm-head__line">{line}</p>
      </div>
      {right && <div className="nm-head__right">{right}</div>}
    </header>
  );
}

const HEART = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.7 1.2 5.3 3 1.6-1.8 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" /></svg>;
export type DotTone = "good" | "mid" | "off";
/** Mock-up 01: five sensor dots, pulse, motion and the headset, with a menu for Find Muse / Disconnect. */
export function IdleStrip({ dots, heart, heartSource, moving, device, status, statusTone, menu }: {
  dots: Array<{ name: string; tone: DotTone; title: string }>; heart: number | null; heartSource: string; moving: boolean | null;
  device: string; status: string; statusTone: "mint" | "none"; menu?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement | null>(null);
  // Taisun 2026-12-10 ("the drop-down menu to connect the headset gets stuck"): the menu stayed open after its action
  // and showed the old action while the headset state caught up. It now closes after a pick, on a click outside and
  // on Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // After the picked action's own click handler (React's root listener runs first), close the menu.
    const picked = (e: MouseEvent) => { const t = e.target as HTMLElement | null; if (t && wrap.current?.querySelector(".nm-strip__menu")?.contains(t) && t.closest("button")) setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    document.addEventListener("click", picked);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); document.removeEventListener("click", picked); };
  }, [open]);
  return (
    <div className="nm-strip" role="group" aria-label="Headset">
      <div className="nm-strip__dots" role="list" aria-label="Sensor contact">
        {dots.map((d) => <span key={d.name} className="nm-dot" data-tone={d.tone} role="listitem" title={d.title}><i aria-hidden="true" />{d.name}</span>)}
      </div>
      <span className="nm-strip__sep" aria-hidden="true" />
      <span className="nm-strip__v" title={heartSource}><b className="nm-num">{HEART}{heart == null ? "—" : Math.round(heart)}</b><small>pulse</small></span>
      <span className="nm-strip__v"><b>{moving == null ? "—" : moving ? "Moving" : "Still"}</b><small>motion</small></span>
      <span className="nm-strip__sep" aria-hidden="true" />
      <span className="nm-strip__v" data-tone={statusTone}><b>{device}</b><small>{status}</small></span>
      {menu && <span ref={wrap} style={{ position: "relative" }}>
        <button type="button" className="nm-strip__more" aria-label="Headset actions" aria-expanded={open} onClick={() => setOpen((o) => !o)}>▼</button>
        {open && <div className="nm-strip__menu">{menu}</div>}
      </span>}
    </div>
  );
}

/** Start a session: four tiles, then the chosen mode's own setup. */
export function NmStartCard({ mode, onMode, disabled, onSettings, deviceLine, hemiLine, children, devices, plain }: {
  mode: TileMode; onMode: (m: TileMode) => void; disabled: boolean; onSettings?: () => void; /** Shown instead of Session settings (mock-up 01-picker-open: "Muse S · strap connected"). */ deviceLine?: string;
  hemiLine?: string; children: ReactNode; devices?: ReactNode; /** Tiles without icons (setups that show more). */ plain?: boolean;
}) {
  const tint = mode === "bio" ? "blue" : mode === "hemi" ? "violet" : mode === "raw" ? undefined : "mint";
  return (
    <NmCard id="nx-start" title="Start a session" tint={tint} className="nm-start" data-mode={mode}
      aside={onSettings ? <button type="button" className="nm-btn" data-size="s" onClick={onSettings} disabled={disabled}><span aria-hidden="true">⚙</span>Session settings</button> : deviceLine}>
      <div className="nm-modes" role="group" aria-label="Kind of session" data-plain={plain ? "" : undefined}>
        {TILES.map((t) => (
          <button key={t.id} type="button" className="nm-mode" data-mode={t.id} aria-pressed={mode === t.id} disabled={disabled} onClick={() => onMode(t.id)}>
            <span className="nm-mode__icon">{t.icon}</span><b>{t.title}</b><span>{t.id === "hemi" && hemiLine ? `Guided audio · ${hemiLine}` : t.line}</span>
          </button>
        ))}
      </div>
      {children}
      {devices}
    </NmCard>
  );
}

const DAY_MS = 86_400_000;
const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(d);
const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });
const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Tokyo" });
const md = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
/** "Today", "Yesterday", a weekday within the week, else "Oct 21". */
export function dayWord(iso: string, now: number): string {
  const t = new Date(iso);
  const diff = Math.round((Date.parse(dayKey(new Date(now))) - Date.parse(dayKey(t))) / DAY_MS);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : diff > 1 && diff < 7 ? wd.format(t) : md.format(t);
}
export const timeOf = (iso: string) => hm.format(new Date(iso));
export { dayKey };

/** Mock-up 01: the last session's band donut against your usual, the live rings, and the last session's shares. */
export function NmRingsCard({ session, sessions, liveBands, now }: { session: SessionWithSamples | null; sessions: SessionWithSamples[]; liveBands: Partial<Record<string, number>> | null; now: number }) {
  const shares = useMemo(() => sessionShares(session), [session]);
  const usual = useMemo(() => usualBandRanges(sessions, session?.id), [sessions, session]);
  const ranges = usual.ranges as Record<string, Range> | null;
  const live = liveBands ? normalise(liveBands) : null;
  const mins = session ? Math.max(1, Math.round(session.duration_secs / 60)) : null;
  return (
    <NmCard id="nx-rings" title="Brainwave rings" className="nm-ringscard" aside={<span className="nm-live" data-off={live ? undefined : ""}><i aria-hidden="true" />{live ? "Live" : "Not streaming"}</span>}>
      <div className="nm-rings">
        <figure>
          <BandDonut shares={shares} usual={ranges} line1={session ? dayWord(session.start, now) : "No session"} line2={mins != null ? `${mins} min` : "—"}
            label={shares ? `Last session's band power: ${RING_BANDS.map((b) => `${b.name} ${Math.round(shares[b.key])}%`).join(", ")}` : "No band power saved for the last session"} />
          <figcaption>{shares ? "Last session · dots = your usual" : session ? "No bands were saved for the last session" : "Your last session shows here"}</figcaption>
        </figure>
        <figure>
          <LiveRings bands={live} label={live ? "Live band power" : "Live band power: not streaming"} />
          <figcaption>{live ? "Now · live band power" : "Now · live while Muse streams"}</figcaption>
        </figure>
      </div>
      {shares && (
        <div className="nm-bandchips" role="list" aria-label="Last session against your usual">
          {RING_BANDS.map((b) => {
            const v = shares[b.key];
            const p = placeOf(v, ranges?.[b.key]);
            return <span key={b.key} role="listitem" className="nm-chip" data-tone={p === "above" ? "mint" : p === "below" ? "copper" : undefined}>{BAND_GLYPH[b.key]} {Math.round(v)}%{p === "above" ? " ▲" : p === "below" ? " ▼" : ""}</span>;
          })}
        </div>
      )}
    </NmCard>
  );
}
/** Band powers as shares of their total, 0–100. */
export function normalise(b: Partial<Record<string, number>>): Record<string, number> | null {
  const keys = ["delta", "theta", "alpha", "beta", "gamma"];
  const vals = keys.map((k) => b[k]);
  if (!vals.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return null;
  const total = (vals as number[]).reduce((a, c) => a + c, 0);
  if (!(total > 0)) return null;
  return Object.fromEntries(keys.map((k, i) => [k, ((vals[i] as number) / total) * 100]));
}

export const focusCalm = (s: { summary: { avg_focus?: number | null; avg_relaxation?: number | null; score_scale?: number | null } }) => ({
  focus: score(s.summary.avg_focus, s.summary.score_scale), calm: score(s.summary.avg_relaxation, s.summary.score_scale),
});
