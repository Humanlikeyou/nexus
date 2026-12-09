import { useEffect, useRef, useState } from "react";
import { invokeBound } from "../bridge";
import { Button, Card, Select } from "../ui";
import { CalibrationRun, CHANNELS, DEFAULT_SECS, FEATURE_LABEL, REJECT_LABEL, type CalibrationState, type ConditionResult, type RejectReason } from "./calibration";
import { useMuseTelemetry } from "./useMuseTelemetry";
import { speakLine } from "./amaraVoice";
import { StepStrip, StepTitle, StepsHero, type StepId } from "./NeuroSteps";
import "../ui/PanelKit.css";

/** Decision 0058: Neuro › Calibration (design boundary lifted for this view only). Optional; never blocks a session. */
type Stat = { median: number; robustSd: number; n: number };
type Comparison = { condition: string; feature: string; value: number; usualMedian: number; usualRobustSd: number; robustZ: number | null; position: string };
type CondBase = { condition: string; recordings: number; relBands: Record<string, Stat>; alphaPeakHz: Stat | null; confidence: string; uncertainty: string };
export type Baseline = { version: string; conditions: CondBase[]; alphaReactivity: Stat | null; note: string };
type PrePostChange = { condition: string; feature: string; pre: number; post: number; change: number; usualRobustSd: number | null; changeInUsualSpreads: number | null; beyondUsualVariation: boolean };
type PrePost = { preReportId: string; minutesBetween: number; changes: PrePostChange[]; note: string };
type Saved = { report: { id: string; createdAt: string }; baselineEligible: Record<string, boolean>; comparison: Comparison[]; baselineBefore: Baseline; prePost?: PrePost | null };
type Call = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

const DURATIONS = [20, 30, 60, 90, 120, 180, 300].map((s) => ({ value: String(s), label: s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? "" : "s"}` }));
const COND_LABEL: Record<string, string> = { eyes_open: "Eyes open", eyes_closed: "Eyes closed" };
const FIT_TEXT: Record<string, string> = { good: "Good contact", fair: "Fair contact", poor: "Poor contact", none: "No signal" };
const SENSOR_NAME: Record<string, string> = { TP9: "left ear", AF7: "left forehead", AF8: "right forehead", TP10: "right ear" };
const POSITION: Record<string, string> = { within: "within your usual range", above: "above your usual range", below: "below your usual range" };
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fmt = (feature: string, v: number) => (feature === "alpha_peak_hz" ? `${v.toFixed(1)} Hz` : feature === "variability" ? v.toFixed(3) : `${v.toFixed(1)}%`);

export const NOT_A_STATE = "These are measurements of the EEG signal. They are not measures of emotion, attention, stress or relaxation.";

function ConditionReport({ r, comparison, eligible }: { r: ConditionResult; comparison: Comparison[]; eligible: boolean | undefined }) {
  const rejected = Object.entries(r.rejected).filter(([, n]) => (n ?? 0) > 0);
  const f = r.features;
  const rows: Array<[string, number | null]> = f ? [...(["delta", "theta", "alpha", "beta", "gamma"] as const).map((k) => [k, f.relBands[k] ?? null] as [string, number | null]), ["alpha_peak_hz", f.alphaPeakHz], ["variability", f.variability]] : [];
  return (
    <Card className="nx-vcard nx-cond" title={COND_LABEL[r.condition]} headingLevel={3}>
      <p className="pk-note">{r.epochsAccepted} of {r.epochsTotal} one-second epochs kept ({Math.round(r.recordedSecs)} of {r.plannedSecs} s recorded).
        {rejected.length > 0 && ` Rejected: ${rejected.map(([k, n]) => `${n} ${REJECT_LABEL[k as RejectReason]}`).join(", ")}.`}
        {eligible === true ? " Good enough to count toward your baseline." : eligible === false ? " Not good enough to count toward your baseline (it is still saved)." : ""}</p>
      <p className="pk-note">Contact over the recording: {CHANNELS.map((c) => `${c} ${pct(r.channelQuality[c] ?? 0)}`).join(" · ")}</p>
      {!f ? <p className="pk-note">No epoch was clean enough to measure.</p> : (
        <table className="pk-table" aria-label={`${COND_LABEL[r.condition]} measurements`}>
          <thead><tr><th scope="col">Measure</th><th scope="col">This time</th><th scope="col">Compared with your history</th></tr></thead>
          <tbody>{rows.map(([k, v]) => {
            const c = comparison.find((x) => x.condition === r.condition && x.feature === k);
            return <tr key={k}><td>{FEATURE_LABEL[k]}</td><td>{v == null ? (k === "alpha_peak_hz" ? "Not estimable" : "Not measured") : fmt(k, v)}</td>
              <td>{c ? `${POSITION[c.position]} (usual ${fmt(k, c.usualMedian - c.usualRobustSd)}–${fmt(k, c.usualMedian + c.usualRobustSd)})` : "No baseline yet"}</td></tr>;
          })}</tbody>
        </table>
      )}
    </Card>
  );
}

/** Decision 0059: before and after a session, feature by feature. A measured change, never a verdict. */
export function PrePostCard({ prePost }: { prePost: PrePost | null | undefined }) {
  if (!prePost) return <Card title="Before and after"><p className="pk-note">There is no resting recording from before this session (from the last six hours), so there is nothing to compare with. The recording is still saved.</p></Card>;
  const signed = (feature: string, v: number) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${fmt(feature, Math.abs(v))}`;
  return (
    <Card title="Before and after">
      <p className="pk-note">Compared with your resting recording from {prePost.minutesBetween} minutes earlier.</p>
      {(["eyes_open", "eyes_closed"] as const).map((cond) => {
        const rows = prePost.changes.filter((c) => c.condition === cond);
        if (!rows.length) return null;
        return (
          <table key={cond} className="pk-table" aria-label={`${COND_LABEL[cond]} before and after`}>
            <thead><tr><th scope="col">{COND_LABEL[cond]}</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">Change</th></tr></thead>
            <tbody>{rows.map((c) => <tr key={c.feature}><td>{FEATURE_LABEL[c.feature]}</td><td>{fmt(c.feature, c.pre)}</td><td>{fmt(c.feature, c.post)}</td>
              <td>{signed(c.feature, c.change)} · {c.changeInUsualSpreads == null ? "no baseline to judge by" : c.beyondUsualVariation ? "larger than your usual variation" : "within your usual variation"}</td></tr>)}</tbody>
          </table>
        );
      })}
      <p className="pk-note">{prePost.note}</p>
    </Card>
  );
}

/** The saved resting baseline (neuro_baseline_get), for the Neuro page's Training and calibration section. */
export function useBaseline(call: Call = invokeBound as Call): Baseline | null {
  const [base, setBase] = useState<Baseline | null>(null);
  useEffect(() => { let alive = true; call<Baseline>("neuro_baseline_get").then((b) => { if (alive) setBase(b ?? null); }, () => { if (alive) setBase(null); }); return () => { alive = false; }; }, [call]);
  return base;
}

export function BaselineCard({ base }: { base: Baseline | null }) {
  if (!base) return null;
  return (
    <Card className="nx-vcard" title="Your resting baseline" accessory={<span className="pk-acc"><span className="v-note">{base.version}</span></span>}>
      {/* Mock-up 18: the baseline as big numbers first, the full sentences under them. */}
      <div className="nx-tiles" aria-hidden="true">
        {base.conditions.map((c) => c.relBands.alpha && (
          <div key={c.condition} className="nx-tile"><span className="mb-face__note">{COND_LABEL[c.condition]} · alpha</span><b className="nx-num nx-num--mid">{c.relBands.alpha.median.toFixed(1)}%</b><span className="mb-face__note">usual {(c.relBands.alpha.median - c.relBands.alpha.robustSd).toFixed(1)}–{(c.relBands.alpha.median + c.relBands.alpha.robustSd).toFixed(1)}%</span></div>
        ))}
        {base.conditions.find((c) => c.alphaPeakHz) && (() => { const c = base.conditions.find((x) => x.condition === "eyes_closed" && x.alphaPeakHz) ?? base.conditions.find((x) => x.alphaPeakHz)!; return <div className="nx-tile"><span className="mb-face__note">Alpha peak</span><b className="nx-num nx-num--mid">{c.alphaPeakHz!.median.toFixed(1)} Hz</b><span className="mb-face__note">{COND_LABEL[c.condition].toLowerCase()}</span></div>; })()}
        {base.alphaReactivity && <div className="nx-tile"><span className="mb-face__note">Alpha reactivity</span><b className="nx-num nx-num--mid">{base.alphaReactivity.median.toFixed(2)}×</b><span className="mb-face__note">closed vs open (n={base.alphaReactivity.n})</span></div>}
      </div>
      {base.conditions.map((c) => (
        <p key={c.condition} className="pk-note"><b>{COND_LABEL[c.condition]}</b>: {c.relBands.alpha ? `alpha ${c.relBands.alpha.median.toFixed(1)}% (usual ${(c.relBands.alpha.median - c.relBands.alpha.robustSd).toFixed(1)}–${(c.relBands.alpha.median + c.relBands.alpha.robustSd).toFixed(1)}%)` : "no baseline yet"}
          {c.alphaPeakHz ? ` · alpha peak ${c.alphaPeakHz.median.toFixed(1)} Hz` : ""} · confidence {c.confidence}. {c.uncertainty}</p>
      ))}
      {base.alphaReactivity && <p className="pk-note">Eyes-closed alpha is usually {base.alphaReactivity.median.toFixed(2)}× eyes-open (n={base.alphaReactivity.n}).</p>}
      <p className="pk-note">{base.note}</p>
    </Card>
  );
}

/** Pre-meditation calibration: check, eyes open, eyes closed, report. Separate from a protocol's own calibration. */
export function CalibrationView({ onDone, call = invokeBound as Call, now = Date.now, after = false, onStep }: { /** true when a calibration was recorded and saved, false when skipped. */ onDone?: (calibrated: boolean) => void; call?: Call; now?: () => number; /** Decision 0059: the optional rest recording after a session. */ after?: boolean; /** Mock-up 18: the step strip opens each step's view. */ onStep?: (id: StepId) => void }) {
  const telemetry = useMuseTelemetry();
  const [secs, setSecs] = useState(DEFAULT_SECS);
  const run = useRef<CalibrationRun | null>(null);
  const [state, setState] = useState<CalibrationState | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [base, setBase] = useState<Baseline | null>(null);
  useEffect(() => { call<Baseline>("neuro_baseline_get").then(setBase, () => setBase(null)); }, [call]);
  // A stream this view started (no session, no recording) is stopped when the view closes.
  const ownStream = useRef(false);
  const [streamErr, setStreamErr] = useState<string | null>(null);
  useEffect(() => () => { if (ownStream.current) void call("stop_eeg_stream").catch(() => {}); }, [call]);
  // Only a stream this view really started is its to stop: never one a session (or anything else) already runs.
  const startStream = () => {
    setStreamErr(null);
    call<{ streaming?: boolean } | null>("get_muse_state").then(async (st) => {
      if (st?.streaming) return;
      await call("start_eeg_stream");
      ownStream.current = true;
    }).catch(() => setStreamErr("The headset stream didn't start. Connect the Muse on the Neuro page first."));
  };
  useEffect(() => {
    if (!run.current) return;
    const s = run.current.tick(telemetry, now());
    setState(s);
    if (s.stage === "done" && !saved && !err) {
      const report = run.current.report(after ? "post_session" : "pre_meditation");
      run.current = null;
      if (!report.conditions.length) return;
      call<Saved>("neuro_calibration_save", { report }).then((r) => { setSaved(r); return call<Baseline>("neuro_baseline_get").then(setBase); }, () => setErr("The calibration couldn't be saved. Nothing was changed."));
    }
    // Each new telemetry snapshot is one tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telemetry]);
  const startCheck = () => { run.current = new CalibrationRun(secs); setSaved(null); setErr(null); setState(run.current.tick(telemetry, now())); };
  const stage = state?.stage;
  // Amara says each step, like the Muse app's narration (amaraVoice.ts).
  const spoken = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (spoken.current === stage) return;
    const from = spoken.current; spoken.current = stage;
    if (stage === "eyes_open") void speakLine("calibration_open");
    else if (stage === "eyes_closed") void speakLine("calibration_closed");
    else if (stage === "done" && from === "eyes_closed") void speakLine("calibration_done");
  }, [stage]);
  const recording = stage === "eyes_open" || stage === "eyes_closed";
  const idle = !state || (stage === "done" && (saved || err));
  const fit = (c: string) => (stage === "check" || recording ? state?.channelFit[c] ?? "none" : null);
  const condCard = (cond: "eyes_open" | "eyes_closed") => {
    const done = state?.results.find((r) => r.condition === cond) ?? null;
    const live = stage === cond;
    const planned = state?.plannedSecs ?? secs;
    const secsNow = live ? state!.secs : done ? done.recordedSecs : 0;
    const left = done ? Object.values(done.rejected).reduce((a, b) => a + (b ?? 0), 0) : 0;
    return (
      <Card className="nx-vcard nx-cond-live" data-live={live ? "" : undefined} title={COND_LABEL[cond]} headingLevel={3}
        accessory={<span className="nx-st" data-tone={live ? "mid" : done ? "good" : "none"}><i aria-hidden="true" />{live ? "Recording" : done ? "Done" : cond === "eyes_open" ? "First" : "Second"}</span>}>
        <p className="pk-note">{cond === "eyes_open" ? "Rest your gaze on one point." : "Close your eyes and rest. No tone is played."}</p>
        <div className="nx-cond__bar" role="meter" aria-label={`${COND_LABEL[cond]} recorded`} aria-valuemin={0} aria-valuemax={planned} aria-valuenow={Math.round(secsNow)}><span style={{ width: `${Math.min(100, (secsNow / Math.max(1, planned)) * 100)}%` }} /></div>
        <p className="mb-face__note" role={live ? "status" : undefined}>{live ? `${Math.round(state!.secs)} of ${state!.plannedSecs} s · ${state!.accepted} kept · ${state!.rejected} left out` : done ? `${Math.round(done.recordedSecs)} of ${done.plannedSecs} s · ${done.epochsAccepted} kept · ${left} left out` : `${planned < 60 ? `${planned} seconds` : `${planned / 60} minute${planned === 60 ? "" : "s"}`}, after the headset check`}</p>
        {live && <div className="pk-actions"><Button variant="secondary" onClick={() => { run.current?.stop(); if (run.current) setState({ ...run.current.state }); }}>Stop and keep what was recorded</Button></div>}
      </Card>
    );
  };
  return (
    <div className="v-page nx-v" id="calibration">
      {/* Round 4 mock-up 18 (decision 0081, fix pass): the five steps, then step 1 (or 4, after a session). */}
      <StepsHero eyebrow={after ? "Mind–Body › Neuro · after a session" : "Mind–Body › Neuro · every session"} />
      <StepStrip lit={after ? ["after"] : ["calibration"]} onStep={onStep} />
      <StepTitle id="cal-title" tone={after ? "none" : "cal"} eyebrow={after ? "Step 4 · after" : "Step 1 · before every session"} title={after ? "After-session rest" : "Calibration"}
        line={after
          ? "Optional. The same eyes-open and eyes-closed recording, compared with the one from before your session. It is kept apart from your baseline."
          : "A resting recording before you meditate: eyes open, then eyes closed. It measures your resting EEG and builds your personal baseline over time. It runs first by default; you can still skip it."} />
      <div className="mb-grid nx-grid nx-v__grid nx-cal">
        <div data-area="cal-step" className="nx-v__step">
          <Card title="Before you start" className="nx-cal__start">
            <p className="pk-note">Sit comfortably with the Muse on and streaming. Eyes open for the first part, closed for the second. Stay still; blinks and movement are left out automatically.</p>
            <Select label="Length of each part" options={DURATIONS} value={String(secs)} disabled={!idle} onChange={(e) => setSecs(Number(e.target.value))} />
            <p className="nx-cal__k">Checking the headset</p>
            <ul className="nx-cal__fit" aria-label="Channel contact">{CHANNELS.map((c) => { const f = fit(c); return (
              <li key={c}><span>{c} · {SENSOR_NAME[c] ?? c}</span><span className="nx-st" data-tone={f === "good" ? "good" : f === "fair" ? "mid" : f ? "bad" : "none"}><i aria-hidden="true" />{f ? FIT_TEXT[f] : "Read when you check"}</span></li>
            ); })}</ul>
            {stage === "check" && <p className="pk-note" role="status">{state!.blocker ?? "Every sensor has contact. Keep your eyes open and look at one point."}</p>}
            {stage === "check" && telemetry.packetCount === 0 && <div className="pk-actions"><Button variant="secondary" onClick={startStream}>Start the headset stream</Button></div>}
            {streamErr && <p className="pk-note" role="alert">{streamErr}</p>}
            {idle ? (
              <div className="pk-actions"><Button variant="primary" onClick={startCheck}>{saved ? "Calibrate again" : "Check the headset"}</Button>{onDone && <Button variant="plain" onClick={() => onDone(!!saved)}>{after ? "Skip" : "Skip calibration"}</Button>}</div>
            ) : stage === "check" ? (
              <div className="pk-actions"><Button variant="primary" disabled={!!state!.blocker} onClick={() => { if (run.current?.begin()) setState(run.current.state); }}>Start eyes-open recording</Button>
                <Button variant="plain" onClick={() => { run.current = null; setState(null); }}>Cancel</Button></div>
            ) : null}
            {idle && !state && <p className="mb-face__note">No packets yet? A &quot;Start the headset stream&quot; button appears once you check the headset.</p>}
          </Card>
        </div>
        <div data-area="cal-open">{condCard("eyes_open")}</div>
        <div data-area="cal-closed">{condCard("eyes_closed")}</div>
        <div data-area="cal-base"><BaselineCard base={base} />{!base && <Card className="nx-vcard" title="Your resting baseline"><p className="pk-note">No baseline yet. It builds from your calibrations, one recording at a time.</p></Card>}</div>
      </div>
      {err && <p className="pk-note" role="alert">{err}</p>}
      {saved && state && (
        <section aria-labelledby="cal-report" className="nx-v__report nx-cal__report">
          <div className="nx-cal__report-head">
            <h2 id="cal-report" className="nx-cal__report-title">Calibration report · {new Date(saved.report.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</h2>
            {onDone && <Button variant="primary" onClick={() => onDone(true)}>{after ? "Done" : "Continue to a session"}</Button>}
          </div>
          {after && <PrePostCard prePost={saved.prePost} />}
          <div className="nx-cal__conds">{state.results.map((r) => <ConditionReport key={r.condition} r={r} comparison={saved.comparison} eligible={after ? undefined : saved.baselineEligible[r.condition]} />)}</div>
          {after && <p className="pk-note">After-session recordings are kept apart from your baseline.</p>}
          <p className="pk-note">{NOT_A_STATE}</p>
        </section>
      )}
    </div>
  );
}
