import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NeuroBrainRing } from "../design1118/three/NeuroBrainRing";
import { NeuroLiveRing } from "../design1118/three/NeuroLiveRing";
import { sessionShares, usualBandRanges, usualSummary } from "../design1118/three/neuroData";
import { glOk } from "../design1118/three/stage";
import { NeuroWave, UsualChip } from "../design1118/MuseJourney";
import "../design1118/design1118.css";
import { GOALS, NOTES_KEY, SENSORS, goalOf, parseNotes, suggestedStrategy, type NfNote } from "../neuro/goals";
import type { BandKey } from "../neuro/bandHistory";
import { FIT_LABEL, type ChannelFit } from "../neuro/training";
import { SETTINGS_LIMITS } from "../neuro/protocolConfig";
import { score, type SessionWithSamples } from "../neuro/sessionSamples";
import type { useTraining } from "../neuro/useTraining";
import { loadKv } from "../bridge";
import { parseBodyContext } from "../lib/noop";
import { TextField } from "../ui";
import "../neuro/Recordings.css";
import "./MindBodyScreen.css";
import "./NeuroCards.css";

/* Round 4 mock-ups 15 and 18 (decision 0081): the Neuro page with every feature on it. Every number is read from
   the headset, the protocol settings, saved sessions or NOOP; with no reading a card says so instead of showing one. */

type Training = ReturnType<typeof useTraining>;
const minutes = (secs: number) => Math.max(1, Math.round(secs / 60));

/** Three planned lengths around the protocol default, inside the allowed range, plus the saved one. */
export function lengthOptions(defaultMin: number, current: number | null): number[] {
  const [lo, hi] = SETTINGS_LIMITS.durationMin;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  return [...new Set([clamp(defaultMin - 5), clamp(defaultMin), clamp(defaultMin + 10), ...(current != null ? [clamp(current)] : [])])].sort((a, b) => a - b);
}

/** The newest "What helped?" note (the same list Neuro's summary step writes). */
export function useLastNote(): NfNote | null {
  const [note, setNote] = useState<NfNote | null>(null);
  useEffect(() => { let alive = true; loadKv(NOTES_KEY).then((raw) => { if (alive) setNote(parseNotes(raw)[0] ?? null); }, () => undefined); return () => { alive = false; }; }, []);
  return note;
}

/** A section title on the page, as in mock-up 15: eyebrow, 27 px title, one short line. */
export function NxSection({ id, eyebrow, title, line, tone, plain }: { id: string; eyebrow?: string; title: string; line?: ReactNode; tone?: "cal" | "nf" | "bf"; /** The section's first card already has this heading: show the title, skip the duplicate h2. */ plain?: boolean }) {
  return (
    <div className="nx-sec" data-tone={tone}>
      {eyebrow && <span className="nx-eyebrow nx-sec__eyebrow">{eyebrow}</span>}
      {plain ? <p id={id} className="nx-sec__title">{title}</p> : <h2 id={id} className="nx-sec__title">{title}</h2>}
      {line && <p className="nx-sec__line">{line}</p>}
    </div>
  );
}

export function Seg<T extends string | number>({ label, value, options, onChange, disabled, small }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; disabled?: boolean; small?: boolean }) {
  return (
    <div className="nx-seg" data-size={small ? "small" : undefined} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} data-on={o.value === value ? "" : undefined} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

type SensorRead = { text: string; tone: "good" | "mid" | "none" };
function sensorReads(fit: Record<string, ChannelFit> | undefined, last: SessionWithSamples | null): { reads: SensorRead[]; source: string | null } {
  if (fit && Object.keys(fit).length) {
    return { source: "Live", reads: SENSORS.map(({ channel }) => { const f = fit[channel] ?? "none"; return { text: FIT_LABEL[f].replace(" contact", ""), tone: f === "good" ? "good" : f === "none" ? "none" : "mid" }; }) };
  }
  const contact = last?.samples?.contact;
  if (contact && Object.keys(contact).length) {
    return { source: "From your last session", reads: SENSORS.map(({ channel }) => { const v = contact[channel as keyof typeof contact]; return typeof v === "number" ? { text: `${Math.round(v)}% good`, tone: v >= 80 ? "good" : "mid" } : { text: "No reading", tone: "none" }; }) };
  }
  return { source: null, reads: SENSORS.map(() => ({ text: "Read at start", tone: "none" })) };
}

/** Neuro redesign N2: one step of the 3-step session flow (Calibrate · Train · Rest & compare). */
export type FlowStep = {
  title: string; sub: string;
  state: "done" | "now" | "next" | "skipped" | "off";
  /** Optional steps can be switched on or off before the session (Calibrate, Rest & compare). */
  toggle?: { pressed: boolean; onToggle: () => void; label: string; disabled?: boolean };
};

/** Mock-ups 01, 03, 05: Calibrate · Train · Rest & compare, as one line. The Start card shows the plan (optional
 *  steps are switches); during a session the same line shows where it is. */
export function SessionFlow({ steps, label }: { steps: FlowStep[]; label: string }) {
  return (
    <ol className="nx-flow3" aria-label={label}>
      {steps.map((st, i) => {
        const mark = st.state === "done" ? "✓" : st.state === "skipped" || st.state === "off" ? "–" : String(i + 1);
        const body = <><b aria-hidden="true">{mark}</b><span><span className="nx-flow3__t">{st.title}</span><small>{st.sub}</small></span></>;
        return (
          <li key={st.title} data-state={st.state} aria-current={st.state === "now" ? "step" : undefined}>
            {st.toggle
              ? <button type="button" aria-pressed={st.toggle.pressed} aria-label={st.toggle.label} disabled={st.toggle.disabled} onClick={st.toggle.onToggle}>{body}</button>
              : <div>{body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** The session's plan, as the Start card shows it. Calibration is 1 minute eyes open + 1 closed; the rest 2 minutes. */
export function planSteps({ calibrate, rest, trainMin, trainLine, onCalibrate, onRest, busy }: {
  calibrate: boolean; rest: boolean; trainMin: number | null; trainLine: string; onCalibrate: () => void; onRest: () => void; busy: boolean;
}): FlowStep[] {
  return [
    { title: "Calibrate", sub: calibrate ? "2 min · eyes open, closed" : "Off · skip this time", state: calibrate ? "next" : "off", toggle: { pressed: calibrate, onToggle: onCalibrate, label: "Calibrate first", disabled: busy } },
    { title: "Train", sub: `${trainMin ? `${trainMin} min` : "Until you stop"} · ${trainLine}`, state: "next" },
    { title: "Rest & compare", sub: rest ? "2 min · after the session" : "2 min · optional", state: rest ? "next" : "off", toggle: { pressed: rest, onToggle: onRest, label: "Rest and compare after", disabled: busy } },
  ];
}

/** N3: three modes. Feedback merged Neurofeedback and Biofeedback (Follow: Brain / Heart / Breath inside it). */
export const START_MODES: Array<{ id: "feedback" | "hemi" | "raw"; title: string; line: string }> = [
  { id: "feedback", title: "Feedback", line: "Brain, heart or breath → sound" },
  { id: "hemi", title: "Hemi-Sync", line: "Guided audio" },
  { id: "raw", title: "Just record", line: "Raw EEG, no feedback" },
];

/** The Start card (mock-ups 01, 02; N3: three tiles): the mode tiles, then the chosen mode's own setup. */
export function StartCard({ mode, onMode, modeLines, modesDisabled, deviceName, connected, onSettings, children, devices }: {
  mode: (typeof START_MODES)[number]["id"]; onMode: (m: (typeof START_MODES)[number]["id"]) => void;
  /** Overrides a tile's second line (e.g. Hemi-Sync's current wave). */ modeLines?: Partial<Record<(typeof START_MODES)[number]["id"], string>>;
  modesDisabled: boolean; deviceName: string; connected: boolean;
  /** Opens Session settings (protocol settings) in a sheet. */ onSettings?: () => void;
  children: ReactNode;
  /** Nearby headsets / Find Muse note, under the setup while no headset is connected. */ devices?: ReactNode;
}) {
  return (
    <section className="mb-section nx-card nx-start" data-area="start" data-mode={mode} aria-labelledby="nx-start">
      <div className="mb-section__head">
        <h2 id="nx-start" className="mb-section__title nx-start__title">Start a session</h2>
        <span className="nx-start__aside">
          <span className="mb-face__aside">{connected ? deviceName : "No headset connected"}</span>
          {onSettings && <button type="button" className="nx-chipbtn" onClick={onSettings} disabled={modesDisabled}>Session settings</button>}
        </span>
      </div>
      <div className="nx-modes" role="group" aria-label="Kind of session">
        {START_MODES.map((m) => (
          <button key={m.id} type="button" aria-pressed={mode === m.id} data-on={mode === m.id ? "" : undefined} data-mode={m.id} disabled={modesDisabled} onClick={() => onMode(m.id)}>
            <i className="nx-modes__dot" aria-hidden="true" /><b>{m.title}</b><span className="mb-face__note">{modeLines?.[m.id] ?? m.line}</span>
          </button>
        ))}
      </div>
      {children}
      {devices}
    </section>
  );
}

/** Neurofeedback's setup: sensor contact, goal, session type, length, the 3-step plan, Try this and Start. */
export function NfSetup({ training, last, busy, steps, action, hint, picker }: {
  training: Training; last: SessionWithSamples | null; busy: boolean; steps: FlowStep[]; action: ReactNode; hint?: ReactNode;
  /** N3: Feedback · Brain's protocol picker. With it, the old per-goal "Session type" is not shown. */
  picker?: ReactNode;
}) {
  const protocol = training.protocols.find((p) => p.id === training.protocolId) ?? null;
  const goal = protocol ? goalOf(protocol.id) : null;
  const settings = protocol ? training.settingsFor?.(protocol.id) ?? null : null;
  const { reads, source } = sensorReads(training.state.fit, last);
  const lengths = protocol ? lengthOptions(protocol.defaultDurationMin, settings?.durationMin ?? null) : [];
  const setLength = (m: number) => { if (protocol && settings) void training.saveSettings(protocol.id, { ...settings, durationMin: m }); };
  const lastNote = useLastNote();
  const variants = !picker && goal && goal.protocolIds.length > 1 ? goal.protocolIds.map((id) => ({ value: id, label: training.protocols.find((p) => p.id === id)?.name ?? id })) : null;
  return (
    <div className="nx-setup">
      <div className="nx-sensors" role="group" aria-label={`Sensor contact${source ? `, ${source.toLowerCase()}` : ""}`}>
        {SENSORS.map((sn, i) => (
          <div key={sn.channel} className="nx-sensor"><span className="nx-eyebrow">{sn.name}</span><span className="nx-st" data-tone={reads[i].tone}><i aria-hidden="true" />{reads[i].text}</span></div>
        ))}
      </div>
      <div className="nx-pick">
        <div className="nx-pick__col"><span className="mb-face__k">Goal</span>
          <Seg small label="Goal" disabled={busy} value={goal?.id ?? ""} options={GOALS.map((g) => ({ value: g.id, label: g.title }))}
            onChange={(id) => training.setProtocolId(GOALS.find((g) => g.id === id)!.protocolIds[0])} />
        </div>
        <div className="nx-pick__col"><span className="mb-face__k">Length</span>
          {protocol && settings ? <Seg small label="Session length" disabled={busy} value={settings.durationMin} options={lengths.map((m) => ({ value: m, label: `${m} min` }))} onChange={setLength} />
            : <p className="mb-face__note nx-pick__none">Pick a goal</p>}
        </div>
      </div>
      {picker}
      {variants && protocol && (
        <div className="nx-pick__col"><span className="mb-face__k">Session type</span>
          <Seg small label="Session type" disabled={busy} value={protocol.id} options={variants} onChange={training.setProtocolId} />
        </div>
      )}
      <SessionFlow steps={steps} label="How this session runs" />
      <div className="nx-go nx-go--row">
        {protocol ? (
          <div className="nx-try"><span className="nx-eyebrow nx-try__k">{lastNote ? "Try this · from your last note" : "Try this"}</span>
            <span>{lastNote ? `“${lastNote.note}”` : suggestedStrategy(protocol)}</span>
          </div>
        ) : <span />}
        {action}
      </div>
      {hint && <p className="nx-go__hint">{hint}</p>}
      <p className="mb-face__note">For relaxation and attention training. It isn&apos;t a medical treatment. · Back-of-head electrode stays hidden until it&apos;s proven.</p>
    </div>
  );
}

/** Just record's setup (mock-up 02, Raw recording): length, a label, Record. No sound or feedback. */
export function RawSetup({ minutes, onMinutes, label, onLabel, busy, action, hint }: {
  minutes: number; onMinutes: (m: number) => void; label: string; onLabel: (v: string) => void; busy: boolean; action: ReactNode; hint?: string | null;
}) {
  return (
    <div className="nx-setup">
      <p className="mb-face__note">Records raw EEG, heart and motion with no sound or feedback: for a baseline day, a nap, or reading.</p>
      <div className="nx-pick__col"><span className="mb-face__k">Length</span>
        <Seg small label="Recording length" disabled={busy} value={minutes} options={[{ value: 5, label: "5 min" }, { value: 10, label: "10 min" }, { value: 0, label: "Open-ended" }]} onChange={onMinutes} />
      </div>
      <TextField label="Label" placeholder="Reading · eyes open" value={label} onChange={(e) => onLabel(e.target.value)} disabled={busy} maxLength={80}
        description="Saved as this session's note." />
      <p className="nx-save-note"><i aria-hidden="true" />Saved to Sessions on this Mac{minutes ? ` · stops by itself at ${minutes} min` : " · runs until you stop it"}</p>
      <div className="nx-go">{action}</div>
      {hint && <p className="nx-go__hint">{hint}</p>}
    </div>
  );
}


const ringWhen = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
const chipDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "Asia/Tokyo" });

/** The 0045 rings (the last session's 3D band ring and the live "Now" ring), the session visualizer and the journey. */
export function BrainRingsCard({ session, sessions, liveBands, onOpen }: { session: SessionWithSamples | null; sessions: SessionWithSamples[]; liveBands: Partial<Record<BandKey, number>> | null; onOpen?: (id: string) => void }) {
  const [gl, setGl] = useState(glOk);
  const shares = useMemo(() => sessionShares(session), [session]);
  const usual = useMemo(() => usualBandRanges(sessions, session?.id), [sessions, session]);
  if (!session) return null;
  const mins = minutes(session.duration_secs);
  const focus = score(session.summary.avg_focus, session.summary.score_scale);
  const calm = score(session.summary.avg_relaxation, session.summary.score_scale);
  return (
    <section className="mb-section nx-card nx-rings" data-area="rings" aria-labelledby="nx-rings">
      <div className="mb-section__head"><h2 id="nx-rings" className="mb-section__title nx-start__title">Brainwave rings</h2><span className="mb-face__aside">Last session against your usual · Now while Muse streams</span></div>
      <div className="nx-rings__body">
        {gl && shares
          ? <NeuroBrainRing shares={shares} ranges={usual.ranges} usualCount={usual.count} centre={{ date: ringWhen.format(new Date(session.start)), duration: `${mins} min` }} onFail={() => setGl(false)} />
          : <p className="mb-face__note nx-rings__none">{shares ? "The rings need 3D graphics, which this Mac isn't giving the app right now." : "No brainwave bands were saved for this session, so the last-session ring can't draw it. Focus and calm still show."}</p>}
        {gl ? <NeuroLiveRing bands={liveBands} ranges={usual.ranges} onFail={() => undefined} /> : <p className="mb-face__note nx-rings__none">The live ring needs 3D graphics, which this Mac isn't giving the app right now.</p>}
        <div className="nx-rings__wave">
          <span className="nx-eyebrow">Session visualizer</span>
          <NeuroWave session={session} focus={focus} calm={calm} />
          <div className="nx-rings__chips">
            <UsualChip label="Focus" value={focus} unit="/100" usual={usualSummary(sessions, (x) => score(x.summary.avg_focus, x.summary.score_scale), session.id)} />
            <UsualChip label="Calm" value={calm} unit="/100" usual={usualSummary(sessions, (x) => score(x.summary.avg_relaxation, x.summary.score_scale), session.id)} />
            <UsualChip label="Duration" value={mins} unit="min" usual={usualSummary(sessions, (x) => x.duration_secs / 60, session.id)} />
          </div>
        </div>
      </div>
      <ul className="nx-journey" aria-label="Session journey">
        {sessions.slice(0, 4).map((s) => { const b = parseBodyContext(s.body_context); return (
          <li key={s.id}><button type="button" className="nx-journey__chip" data-on={s.id === session.id ? "" : undefined} onClick={() => onOpen?.(s.id)} aria-label={`Open the ${chipDay.format(new Date(s.start))} recording`}>
            <b>{chipDay.format(new Date(s.start))}</b><small>{minutes(s.duration_secs)} min{b?.recovery != null ? ` · recovery ${Math.round(b.recovery)}%` : ""}</small></button></li>
        ); })}
        <li className="nx-journey__more"><span className="mb-face__note">Next sessions line up here.</span></li>
      </ul>
    </section>
  );
}

type Stage = "fit" | "baseline-open" | "baseline-closed" | "training" | "after" | null | undefined;
/** Mock-ups 03 and 05: where this session is, on the same 3-step line as the Start card. */
export function liveSteps({ stage, calibration, elapsed, trainMin, rest }: {
  stage: Stage; calibration: "done" | "skipped" | "now"; elapsed: string; trainMin: number | null;
  /** off: not planned; next: planned; now: recording; done: recorded. */ rest: "off" | "next" | "now" | "done";
}): FlowStep[] {
  const trainSub = calibration === "now" ? `${trainMin ? `${trainMin} min` : "Until you stop"}`
    : stage === "fit" ? "Checking the fit" : stage === "baseline-open" ? "Baseline · eyes open" : stage === "baseline-closed" ? "Baseline · eyes closed"
      : stage === "after" ? `${elapsed}${trainMin ? ` of ${trainMin} min` : ""} · done` : `${elapsed}${trainMin ? ` / ${trainMin}:00` : ""}`;
  return [
    { title: "Calibrate", sub: calibration === "done" ? "Eyes open + closed · saved" : calibration === "now" ? "Eyes open, then closed" : "Skipped this time", state: calibration === "done" ? "done" : calibration === "now" ? "now" : "skipped" },
    { title: "Train", sub: trainSub, state: calibration === "now" ? "next" : stage === "after" || rest === "now" || rest === "done" ? "done" : "now" },
    { title: "Rest & compare", sub: rest === "off" ? "Optional · from the saved bar" : rest === "now" ? "2 min · resting now" : rest === "done" ? "Recorded" : "2 min · after the session", state: rest === "off" ? "off" : rest },
  ];
}
