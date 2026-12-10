/**
 * N3 (mock-picker 01–03): Feedback mode's pieces. Follow (Brain / Heart / Breath), the protocol picker, the
 * live flow bar, the live header's sensor strip with the signal-quality chip and panel, the always-on motion
 * gate and the soundscape's sound controls.
 */
import { Heart } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FOLLOWS, feedbackProtocol, protocolsFor, type Follow } from "../neuro/feedbackProtocols";
import { qualityChip, QUALITY_WINDOW_S, type SignalQuality } from "../neuro/signalQuality";
import type { ChannelFit } from "../neuro/training";
import type { FeedbackView } from "../neuro/mindscape/viewPref";
import { Toggle } from "../ui";
import { Seg, SessionFlow, type FlowStep } from "./NeuroCards";
import "./FeedbackCards.css";

const FOLLOW_LINE: Record<Follow, string> = {
  brain: "Your brainwaves lead the sound. Rain eases as you settle; birds when you hold it.",
  heart: "Your heart rhythm leads the sound. Muse forehead PPG by default.",
  breath: "Your breathing leads the sound, paced at your resonance rate.",
};

/** Follow: Brain / Heart / Breath, inside the Feedback tile. */
export function FollowSeg({ value, onChange, disabled }: { value: Follow; onChange: (f: Follow) => void; disabled?: boolean }) {
  return (
    <div className="nx-pick__col fb-follow"><span className="mb-face__k">Follow</span>
      <Seg small label="Follow" disabled={disabled} value={value} options={FOLLOWS.map((f) => ({ value: f.id, label: f.title }))} onChange={onChange} />
      <p className="mb-face__note">{FOLLOW_LINE[value]}</p>
    </div>
  );
}

const GROUP_ASIDE: Partial<Record<string, string>> = { "brain-experimental": "Weaker signal on a headband", "heart-ready": "Muse PPG · estimate" };

/** One compact field per Follow: what is sound first, then what is experimental (tagged). */
export function ProtocolPicker({ follow, value, onChange, disabled }: { follow: Follow; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const list = protocolsFor(follow);
  const current = feedbackProtocol(value) ?? list[0];
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const title = follow === "brain" ? "Brain" : follow === "heart" ? "Heart" : "Breath";
  const groups = (["ready", "experimental"] as const).map((g) => ({ g, items: list.filter((p) => p.experimental === (g === "experimental")) })).filter((x) => x.items.length);
  return (
    <div className="fb-picker" ref={root} data-open={open ? "" : undefined}>
      <span className="mb-face__k" id={`${id}-k`}>Protocol</span>
      <button type="button" className="fb-picker__field" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-k ${id}-v`} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span id={`${id}-v`}><b>{current.name}</b>{current.experimental && <span className="fb-tag">Experimental</span>}<small>{current.line}</small></span>
        <i aria-hidden="true" className="fb-picker__chev" />
      </button>
      {open && (
        <div className="fb-picker__list" role="listbox" aria-label={`${title} protocols`}>
          {groups.map(({ g, items }) => (
            <div key={g} role="group" aria-label={`${title} · ${g}`}>
              <div className="fb-picker__group"><span>{title} · {g}</span>{GROUP_ASIDE[`${follow}-${g}`] && <span>{GROUP_ASIDE[`${follow}-${g}`]}</span>}</div>
              {items.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={p.id === current.id} data-on={p.id === current.id ? "" : undefined} className="fb-picker__opt" onClick={() => { onChange(p.id); setOpen(false); }}>
                  <span><b>{p.name}</b><small>{p.line}</small></span>
                  {p.experimental ? <span className="fb-tag">Experimental</span> : p.id === current.id ? <i className="fb-picker__check" aria-hidden="true">✓</i> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Mock-up 03's top bar: Live, what is running, the steps, the clock and End. */
export function LiveFlowBar({ title, sub, steps, elapsed, total, action, view }: { title: string; sub: string; steps: FlowStep[]; elapsed: string; total: string | null; action: ReactNode; /** N6: View: Classic / Mindscape. */ view?: ReactNode }) {
  return (
    <section className="mb-section nx-card fb-livebar" aria-label="Session in progress">
      <div className="fb-livebar__what"><span className="fb-livebar__live"><i aria-hidden="true" />Live</span><b className="fb-livebar__title">{title}</b><span className="mb-face__note">{sub}</span>{view && <div className="fb-livebar__view">{view}</div>}</div>
      <SessionFlow label="Session steps" steps={steps} />
      <div className="fb-livebar__clock"><b className="nx-num">{elapsed}</b>{total && <span className="mb-face__note">/ {total}</span>}</div>
      <div className="fb-livebar__act">{action}</div>
    </section>
  );
}

/** N6: the live screen's view. One control for Brain, Heart and Breath; Mindscape is not a mode of its own. */
export function ViewSeg({ value, onChange }: { value: FeedbackView; onChange: (v: FeedbackView) => void }) {
  return <Seg small label="View" value={value} options={[{ value: "classic", label: "Classic" }, { value: "mindscape", label: "Mindscape" }]} onChange={onChange} />;
}

const FIT_WORD: Record<ChannelFit, string> = { good: "good", fair: "fair", poor: "poor", none: "no signal" };
const SENSOR_CH = ["TP9", "AF7", "AF8", "TP10"] as const;

/**
 * Mock-picker 03: four contact dots, the AUX tile (always shown: on only when following Brain, dimmed
 * otherwise), heart from Muse PPG by default, HRV labelled an estimate, motion; the signal chip and its panel.
 */
export function SensorStrip({ fit, quality, follow, auxOn, auxFellBack = false, auxUnproven = false, heartBpm, hrvMs, moving, device, battery }: {
  fit: Partial<Record<string, ChannelFit>>; quality: SignalQuality | null; follow: Follow | null; auxOn: boolean; auxFellBack?: boolean;
  /** Following Brain while the 5th electrode isn't proven: it stays off and the heart sensor stays on. */ auxUnproven?: boolean;
  heartBpm: number | null; hrvMs: number | null; moving: boolean | null; device: string; battery: number | null;
}) {
  const chip = qualityChip(quality, moving);
  const jaw = !!quality?.jaw;
  const followTitle = follow === "brain" ? "Brain" : follow === "heart" ? "Heart" : follow === "breath" ? "Breath" : "Just record";
  return (
    <div className="fb-strip">
      <div className="fb-sensors" role="group" aria-label="Headset sensors">
        {SENSOR_CH.map((c) => {
          const f = fit[c] ?? "none", muscle = jaw && (c === "TP9" || c === "TP10");
          const tone = muscle ? "warn" : f === "good" ? "good" : f === "fair" ? "mid" : f === "poor" ? "warn" : "none";
          return <div key={c} className="fb-sensor" data-tone={tone}><i aria-hidden="true" /><b>{c}</b><small>{muscle ? "muscle" : FIT_WORD[f]}</small></div>;
        })}
        <div className="fb-sensor fb-sensor--aux" data-on={auxOn ? "" : undefined} title={auxOn ? "AUX streams while following Brain" : auxFellBack ? "AUX sent no signal, so the headset went back to EEG + heart sensor" : "AUX is off: the heart sensor (PPG) streams instead"}>
          <i aria-hidden="true" /><b>AUX</b><small>{auxOn ? "on · Brain" : auxFellBack ? "no signal · PPG on" : auxUnproven ? "off · not proven yet" : `off · ${followTitle}`}</small>
        </div>
        <div className="fb-body">
          {/* Following Brain streams preset p20: AUX on, the heart sensor (PPG) off, so heart and HRV read "—". */}
          <span data-testid="strip-heart"><b className="nx-num fb-body__heart"><Heart aria-hidden="true" />{heartBpm == null ? "—" : Math.round(heartBpm)}</b><small>bpm</small><em>{auxOn ? "PPG off while 5th electrode is on" : "Muse PPG · default"}</em></span>
          <span><b className="nx-num">{hrvMs == null ? "—" : Math.round(hrvMs)}</b><small>ms</small><em>HRV · estimate</em></span>
          <span><b>{moving == null ? "—" : moving ? "Moving" : "Still"}</b><em>motion</em></span>
        </div>
      </div>
      <div className="fb-chiprow">
        <span className="fb-chip" data-tone={chip.tone} role="status"><i aria-hidden="true" />{chip.text}</span>
        <span className="mb-face__note">{device}{battery != null ? ` · ${Math.round(battery)}%` : ""}</span>
      </div>
      <details className="fb-quality" open>
        <summary>Signal quality · last {QUALITY_WINDOW_S} s</summary>
        <ul>
          <li data-tone={quality?.blink ? "mid" : undefined}><b>Blink</b> {quality ? `${quality.blinks} removed` : "—"}</li>
          <li data-tone={jaw ? "warn" : undefined}><b>Jaw clench</b> {quality ? `${jaw ? "now · " : ""}${quality.jawEvents} event${quality.jawEvents === 1 ? "" : "s"} · ${quality.jawTotal} this session` : "—"}</li>
          <li data-tone={moving ? "warn" : undefined}><b>Head motion</b> {moving == null ? "no motion sensor" : moving ? "moving" : "still"}</li>
        </ul>
        <p className="mb-face__note">{chip.detail} Thresholds were tuned on one recording of your own blinks and jaw clenches.</p>
      </details>
    </div>
  );
}

/** Session settings: the motion gate (protocol 13), extended to blinks and jaw. Always on. */
export function MotionGateSetting() {
  return (
    <div className="fb-gate">
      <span className="mb-face__k">Always on</span>
      <Toggle checked disabled onCheckedChange={() => undefined} disabledReason="Feedback never rewards movement, blinks or a clenched jaw.">Pause feedback on movement, blinks and jaw clench</Toggle>
      <p className="mb-face__note">The motion gate, extended to blinks and jaw. It is not a protocol to pick: it holds every Feedback session.</p>
    </div>
  );
}

/** Session settings: the back electrode (the Muse's 5th, occipital sensor). Taisun 2026-12-10: off unless he turns it on. */
export function BackElectrodeSetting({ on, onChange, disabled }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="fb-gate">
      <span className="mb-face__k">{on ? "On" : "Off"}</span>
      <Toggle checked={on} disabled={disabled} disabledReason="Change it between sessions." onCheckedChange={onChange}>Back electrode (5th sensor)</Toggle>
      <p className="mb-face__note">{on
        ? "Neurofeedback that follows your brain also reads the back of your head. The forehead heart sensor pauses while it is on. It is still experimental and can read noisy."
        : "Off: sessions use the four head sensors and the forehead heart sensor. Turn it on to add the back of your head to Neurofeedback."}</p>
    </div>
  );
}
