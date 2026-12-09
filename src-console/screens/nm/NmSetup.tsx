/**
 * Prompt 33, mock-ups 01, 01-picker-open and 02-picker-closed: Neurofeedback's setup (Goal, Length, Protocol,
 * Calibrate › Train › Rest & compare, Try this and Start) and the protocol picker: one compact field per mode,
 * sound protocols first, experimental ones tagged, with the honest line for the one you chose.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { feedbackProtocol, protocolsFor, type Follow } from "../../neuro/feedbackProtocols";
import { GOALS, goalOf } from "../../neuro/goals";
import { SETTINGS_LIMITS } from "../../neuro/protocolConfig";
import type { useTraining } from "../../neuro/useTraining";
import { NmSeg, NmSteps, type NmStep } from "./NmParts";

type Training = ReturnType<typeof useTraining>;

/** What each brain protocol reads, and why an experimental one is experimental (mock-up 02-picker-closed). */
export const PROTOCOL_WHY: Record<string, { line: string; warn?: boolean }> = {
  alpha_theta: { line: "Reads the ear sensors. Eyes closed: theta rising past alpha is the drift you are after." },
  faa: { line: "Compares the two forehead sensors. Pauses on a blink, which lands on both." },
  beta_suppression: { line: "Reads the front two sensors. Pauses on a jaw clench, because forehead and jaw muscle raise beta." },
  frontal_theta: { line: "Reads the front two sensors. Blinks are removed before the theta is measured." },
  composite: { line: "Each part is scored against your own baseline, then averaged. Pauses on blinks, jaw and movement." },
  smr: { line: "On a headband this band sits close to muscle. Feedback pauses whenever the jaw flag is up.", warn: true },
  gamma_proxy: { line: "On a headband this band is mostly facial muscle. Feedback pauses hard whenever the jaw flag is up.", warn: true },
  stress_index: { line: "Needs several minutes of clean beats before it means anything; forehead beats are an estimate.", warn: true },
  recovery_score: { line: "Compares against your last few minutes only, so it drifts with posture and breathing.", warn: true },
};

const TITLE: Record<Follow, string> = { brain: "Brain", heart: "Heart", breath: "Heart" };
const ASIDE: Record<string, string> = { "brain-experimental": "Weaker signal on a headband", "heart-ready": "Muse PPG · estimate", "breath-ready": "Muse PPG · estimate" };

/** The protocol field: closed it names the choice (and tags it Experimental); open it lists ready, then experimental. */
export function NmPicker({ follow, value, onChange, disabled, label = "Protocol", heartAndBreath = false }: { follow: Follow; value: string; onChange: (id: string) => void; disabled?: boolean; label?: string;
  /** Biofeedback's meter (mock-up 01-picker-open): every heart-rhythm protocol, Heart and Breath together. */ heartAndBreath?: boolean }) {
  const [open, setOpen] = useState(false);
  const list = heartAndBreath ? [...protocolsFor("heart"), ...protocolsFor("breath")].sort((a, b) => Number(a.experimental) - Number(b.experimental)) : protocolsFor(follow);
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
  const title = follow === "brain" ? "Brain" : heartAndBreath ? "Heart" : follow === "heart" ? "Heart" : "Breath";
  const groups = (["ready", "experimental"] as const).map((g) => ({ g, items: list.filter((p) => p.experimental === (g === "experimental")) })).filter((x) => x.items.length);
  const why = PROTOCOL_WHY[current.id];
  return (
    <div className="nm-picker" ref={root} data-open={open ? "" : undefined}>
      <span className="nm-picker__label" id={`${id}-k`}>{label}</span>
      <button type="button" className="nm-picker__field" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-k ${id}-v`} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span id={`${id}-v`}><b>{current.name}</b><small>{current.line}</small></span>
        {current.experimental && <span className="nm-tag">Experimental</span>}
        <i aria-hidden="true" className="nm-picker__chev" />
      </button>
      {open && (
        <div className="nm-picker__list" role="listbox" aria-label={`${title} protocols`}>
          {groups.map(({ g, items }) => (
            <div key={g} role="group" aria-label={`${title} · ${g}`}>
              <div className="nm-picker__group"><span>{TITLE[follow]} · {g}</span>{ASIDE[`${follow}-${g}`] && <span>{ASIDE[`${follow}-${g}`]}</span>}</div>
              {items.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={p.id === current.id} className="nm-picker__opt" onClick={() => { onChange(p.id); setOpen(false); }}>
                  <span><b>{p.name}</b><small>{p.line}</small></span>
                  {p.experimental ? <span className="nm-tag">Experimental</span> : p.id === current.id ? <i className="nm-picker__check" aria-hidden="true">✓</i> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {!open && why && (why.warn ? <p className="nm-warn">{why.line}</p> : <p className="nm-picker__why">{why.line}</p>)}
    </div>
  );
}

/** Four planned lengths (the mock-up's 10 / 15 / 20 / 30), inside the allowed range, plus the saved one. */
export function nmLengths(current: number | null): number[] {
  const [lo, hi] = SETTINGS_LIMITS.durationMin;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  return [...new Set([10, 15, 20, 30].map(clamp).concat(current != null ? [clamp(current)] : []))].sort((a, b) => a - b);
}

/** The plan as the Start card shows it: Calibrate and Rest & compare are switches. */
export function nmPlanSteps({ calibrate, rest, trainMin, trainLine, onCalibrate, onRest, busy }: { calibrate: boolean; rest: boolean; trainMin: number | null; trainLine: string; onCalibrate: () => void; onRest: () => void; busy: boolean }): NmStep[] {
  return [
    { title: "Calibrate", sub: calibrate ? "2 min · eyes open, closed" : "Off · skip this time", state: calibrate ? "next" : "off", tone: "copper", toggle: { pressed: calibrate, onToggle: onCalibrate, label: "Calibrate first", disabled: busy } },
    { title: "Train", sub: `${trainMin ? `${trainMin} min` : "Until you stop"} · ${trainLine}`, state: "next", tone: "mint" },
    { title: "Rest & compare", sub: rest ? "2 min · after the session" : "2 min · optional", state: rest ? "next" : "off", toggle: { pressed: rest, onToggle: onRest, label: "Rest and compare after", disabled: busy } },
  ].map((s, i) => (i === 0 && s.state === "next" ? { ...s, state: "next" as const } : s)) as NmStep[];
}

export function NfSetup({ training, busy, steps, action, tryText, tryFrom, picker, hint }: {
  training: Training; busy: boolean; steps: NmStep[]; action: ReactNode; tryText: string | null; tryFrom: boolean; picker: ReactNode; hint?: ReactNode;
}) {
  const protocol = training.protocols.find((p) => p.id === training.protocolId) ?? null;
  const goal = protocol ? goalOf(protocol.id) : null;
  const settings = protocol ? training.settingsFor?.(protocol.id) ?? null : null;
  const setLength = (m: number) => { if (protocol && settings) void training.saveSettings(protocol.id, { ...settings, durationMin: m }); };
  return (
    <>
      <div className="nm-picks">
        <div className="nm-pick"><span className="nm-k">Goal</span>
          <NmSeg size="s" label="Goal" disabled={busy} value={goal?.id ?? ""} options={GOALS.map((g) => ({ value: g.id, label: g.title }))} onChange={(id) => training.setProtocolId(GOALS.find((g) => g.id === id)!.protocolIds[0])} />
        </div>
        <div className="nm-pick"><span className="nm-k">Length</span>
          {protocol && settings
            ? <NmSeg size="s" label="Session length" disabled={busy} value={settings.durationMin} options={nmLengths(settings.durationMin).map((m) => ({ value: m, label: `${m} min` }))} onChange={setLength} />
            : <span className="nm-empty">Pick a goal</span>}
        </div>
      </div>
      {picker}
      <NmSteps steps={steps} label="How this session runs" />
      <div className="nm-go">
        <div className="nm-try">{tryText && <><small>{tryFrom ? "Try this · from your last note" : "Try this"}</small><span>{tryFrom ? `“${tryText}”` : tryText}</span></>}</div>
        {action}
      </div>
      {hint && <p className="nm-hint">{hint}</p>}
    </>
  );
}
