// design-1202 round 3 (Taisun approved from the images, Dec 2): the premium layer for the seven health pages.
// Each scene sits above the existing panels (which stay as they were) and reads only real commands. When a
// read has nothing, the scene says so in a sentence; nothing here is sample data.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { commands as bound } from "../bindings.gen";
import type { HealthMonitor, HrPoint, RrRecent_Serialize, SleepDebtReport_Serialize, StoreSummary, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { storageGroups, takeoverSteps } from "./HealthRound2";
import type { NoopWorkout } from "../bridge";
import { formatMinutes } from "../lib/format";
import type { NoopDailyMetric, NoopHealthSnapshot } from "../types";
import { Button } from "../ui";
import { useReducedMotion } from "../standalone/SystemMapView";
import { failureState, loadWorkouts, useLoad, type Load } from "./noopData";
import { BAND_WORD, hourLabel, intervalAt, monitorRows, stressModel, type IntervalPlan, type StressView } from "./noopPagesModel";
import { sportLabel, ZONE_NAMES } from "./workoutsModel";
import {
  bandHours, BREATHE_KEY, breathState, catmull, dialAngle, dialArc, dialPoint, LENGTHS, lastDays, mean, mmss, outcomeChange,
  PACES, paceBpm, rangeBar, readOutcome, STAGE_WORD, usualBand, weekday, ZONE_TOKENS, type BreatheOutcome, type Pace,
} from "./round3Model";
import { strapConnected } from "./strapDevice";
import { BREATH_LOOPS, buzzStrap, calmStep, CALM, paceTestMinutes, RESONANCE_PACES, resonanceStages, strapAct, strapPulse } from "./strapControl";
import { usePaceTest } from "./PaceTest";
import "./health3.css";
import "./round4.css";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const liveOnly = <T,>(l: Load<T>): T | null => (l.state === "live" ? l.value : null);
const hhmm = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const fin = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const css = (o: Record<string, string | number>) => o as CSSProperties;
const hm = (min: number) => <>{Math.floor(min / 60)}<small>h</small>{String(Math.round(min % 60)).padStart(2, "0")}<small>m</small></>;

/** The page wrapper: one domain tint for the scene and the cards under it. */
export function HpPage({ domain, children, label }: { domain: "charge" | "sleep" | "effort" | "stress"; children: ReactNode; label?: string }) {
  return <div className="hp hp-page" data-domain={domain} data-page={label}>{children}</div>;
}
export function Scene({ over, children, side, label }: { over: string; children: ReactNode; side?: ReactNode; label: string }) {
  return (
    <section className="hp-scene" aria-label={label}>
      <div className="hp-scene__grid">
        <div><div className="hp-over">{over}</div>{children}</div>
        {side && <div>{side}</div>}
      </div>
    </section>
  );
}
export function Chip({ tone, children }: { tone?: "up" | "down" | "warn" | "quiet"; children: ReactNode }) {
  return <span className="hp-chip" data-tone={tone}><i aria-hidden="true" />{children}</span>;
}
export function Tube({ v, color, thin, mark, label }: { v: number; color?: string; thin?: boolean; mark?: number; label?: string }) {
  return (
    <div className={`hp-tube${thin ? " hp-tube--thin" : ""}`} style={css({ "--v": Math.max(0, Math.min(1, v)), ...(color ? { "--c": color } : {}), ...(mark != null ? { "--m": Math.max(0, Math.min(1, mark)) } : {}) })}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <i />{mark != null && <b />}
    </div>
  );
}
export function Spark({ values, color, w = 110, h = 28 }: { values: number[]; color?: string; w?: number; h?: number }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values); const hi = Math.max(...values); const span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)] as [number, number]);
  return <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true" preserveAspectRatio="none"><path className="hp-line" style={color ? css({ "--lc": color }) : undefined} d={catmull(pts)} /></svg>;
}
export function HpCard({ title, note, children, domain, label, className }: { title: string; note?: ReactNode; children: ReactNode; domain?: string; label?: string; className?: string }) {
  return (
    <section className={`ui-card hp-wash${className ? ` ${className}` : ""}`} data-padding="md" data-elevation={1} data-domain={domain} aria-label={label ?? title}>
      <div className="hp-card-head"><h3>{title}</h3>{note && <span>{note}</span>}</div>
      {children}
    </section>
  );
}

// ─────────────────────────────── Breathe ───────────────────────────────
type Live = { status: WhoopSyncStatus_Serialize | null; rr: RrRecent_Serialize | null };
function useBreatheLive(): Live & { refresh: () => void } {
  const [live, setLive] = useState<Live>({ status: null, rr: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let off = false;
    const pull = () => {
      void Promise.allSettled([bound.whoopSyncStatus(), bound.noopRrRecent(5)]).then(([s, r]) => {
        if (!off) setLive({ status: s.status === "fulfilled" ? s.value : null, rr: r.status === "fulfilled" ? r.value : null });
      });
    };
    pull();
    const id = window.setInterval(pull, 15_000);
    return () => { off = true; window.clearInterval(id); };
  }, [n]);
  return { ...live, refresh: () => setN((x) => x + 1) };
}
function chime(ctx: AudioContext | null, kind: "in" | "hold" | "out") {
  if (!ctx) return;
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.frequency.value = kind === "in" ? 528 : kind === "out" ? 396 : 440;
  g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
  o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 1);
}

/** NOOP L2 "Calm me": one light strap pulse per beat a few bpm below your live heart rate, re-aimed every 15 s
 *  so it trails the heart down; stops when you settle at 60, after 3 minutes, or when you end it. Honest outcome. */
function useCalmMe(connected: boolean, liveBpm: number | null) {
  const [running, setRunning] = useState(false);
  const [line, setLine] = useState("Calm me buzzes the strap a little slower than your heart, so you can relax toward it. About 3 minutes.");
  const hr = useRef<number | null>(liveBpm);
  useEffect(() => { if (!running) hr.current = liveBpm; }, [liveBpm, running]);
  const t = useRef<{ start: number; startHr: number | null; timers: number[] } | null>(null);
  const clear = () => { t.current?.timers.forEach((x) => { window.clearTimeout(x); window.clearInterval(x); }); };
  const stop = (why: "you" | "settled" | "timeout" | "invalidHR") => {
    const s = t.current; clear(); t.current = null; setRunning(false);
    void strapAct({ kind: "stopLiveStream" }).catch(() => undefined);
    if (!s) return;
    const end = hr.current;
    const moved = s.startHr != null && end != null ? `Your heart went from ${Math.round(s.startHr)} to ${Math.round(end)} bpm.` : "";
    setLine(why === "settled" ? `Settled. ${moved}` : why === "timeout" ? `3 minutes done. ${moved}` : why === "invalidHR" ? "No live heart rate came from the strap, so Calm me stopped. Check the strap is snug, then try again." : `Stopped. ${moved}`);
  };
  const start = () => {
    if (!connected || t.current) return;
    clear();
    t.current = { start: Date.now(), startHr: hr.current, timers: [] };
    setRunning(true);
    setLine("Starting… waiting for your live heart rate.");
    const lease = () => void strapAct({ kind: "liveStream", seconds: 60 }).catch(() => undefined);
    lease();
    t.current.timers.push(window.setInterval(lease, 30_000));
    // Fresh live heart rate every 2 s while pacing (a reading older than 10 s doesn't count).
    hr.current = null;
    const poll = () => void bound.whoopSyncStatus().then((st) => {
      const fresh = st.liveBpm != null && st.liveAt != null && Date.now() / 1000 - st.liveAt < 10;
      hr.current = fresh ? st.liveBpm : null;
    }, () => undefined);
    poll();
    t.current.timers.push(window.setInterval(poll, 2_000));
    let next: CalmStepRun | null = null;
    type CalmStepRun = { interval: number; timer: number };
    const aim = () => {
      const s = t.current; if (!s) return;
      if (s.startHr == null) s.startHr = hr.current;
      const elapsed = (Date.now() - s.start) / 1000;
      // Give the live stream a few seconds before calling the heart rate missing.
      if (hr.current == null && elapsed < 12) return;
      const step = calmStep(hr.current, elapsed);
      if (step.stop) { stop(step.stopReason ?? "timeout"); return; }
      setLine(`Pacing at ${Math.round(step.targetBpm!)} · your heart ${Math.round(hr.current!)} bpm. Relax toward the buzz.`);
      if (next) window.clearInterval(next.timer);
      const timer = window.setInterval(() => strapPulse(1), step.intervalMs!);
      next = { interval: step.intervalMs!, timer };
      s.timers.push(timer);
    };
    t.current.timers.push(window.setInterval(aim, CALM.recomputeSeconds * 1000));
    t.current.timers.push(window.setTimeout(aim, 3_000), window.setTimeout(aim, 8_000), window.setTimeout(aim, 13_000));
  };
  useEffect(() => () => clear(), []);
  return { running, line, start, stop };
}

export function BreatheStudio({ initialMode = "breathe" }: { initialMode?: "breathe" | "resonance" | "calm" } = {}) {
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<"breathe" | "resonance" | "calm">(initialMode);
  const [paceId, setPaceId] = useState(PACES[0].id);
  const [length, setLength] = useState<string>("5");
  const [cues, setCues] = useState(false);
  const [run, setRun] = useState<{ start: number; startIso: string; rmssdBefore: number | null } | null>(null);
  const [view, setView] = useState({ index: 0, left: PACES[0].stages[0].sec, breaths: 0, elapsed: 0 });
  const [last, setLast] = useState<BreatheOutcome | null>(() => { try { return readOutcome(localStorage.getItem(BREATHE_KEY)); } catch { return null; } });
  const [summary, setSummary] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const [resBpm, setResBpm] = useState<number>(5.5);
  // Strap buzz with each breath (NOOP BreathPacer: inhale 1 light loop, exhale 2, holds silent). On by default.
  const [strapCues, setStrapCues] = useState(true);
  const basePace: Pace = PACES.find((p) => p.id === paceId) ?? PACES[0];
  const pace: Pace = mode === "resonance"
    ? { id: "resonance", label: `Resonance ${resBpm}`, sub: "Equal breath at your pace", color: "var(--accent)", stages: resonanceStages(resBpm), edu: "Resonance breathing: an even in and out at about 4.5 to 7 breaths a minute, where your heart rate swings most with each breath. Feel the light buzz to breathe in and the double buzz to breathe out." }
    : basePace;
  const limit = LENGTHS.find((l) => l.value === length)?.sec ?? null;
  const live = useBreatheLive();
  const owns = live.status?.amaraOwns === true;
  const connected = strapConnected(live.status);
  const cueRef = useRef({ on: false });
  useEffect(() => { cueRef.current.on = strapCues && connected; }, [strapCues, connected]);
  const calm = useCalmMe(connected, live.status?.liveBpm ?? null);
  const [buzzMsg, setBuzzMsg] = useState<string | null>(null);
  // Find my pace: each candidate restarts the breath cleanly; the test ends the session itself.
  const paceTest = usePaceTest({
    onPace: (b) => { setResBpm(b); setRun((r) => (r ? { ...r, start: performance.now() } : r)); },
    onEnd: () => setRun(null),
  });

  // The orb: requestAnimationFrame sets --b on the stage; React only re-renders when a word or a second changes.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    if (!run) { el.style.setProperty("--b", "0.5"); return; }
    let raf = 0; let lastKey = "";
    const frame = () => {
      const t = (performance.now() - run.start) / 1000;
      const s = breathState(pace, t);
      el.style.setProperty("--b", reduced ? "0.5" : s.level.toFixed(4));
      const key = `${s.index}|${s.left}|${s.breaths}|${Math.floor(t)}`;
      if (key !== lastKey) {
        if (lastKey && lastKey.split("|")[0] !== String(s.index)) {
          if (cues) chime(audio.current, s.kind);
          if (cueRef.current.on) strapPulse(BREATH_LOOPS[s.kind]);
        }
        lastKey = key;
        setView({ index: s.index, left: s.left, breaths: s.breaths, elapsed: Math.floor(t) });
      }
      if (limit != null && t >= limit) { void stop(); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stop() reads the same run; restarting the loop per render would stutter
  }, [run, pace, reduced, cues, limit]);

  const start = () => {
    if (cues && !audio.current) { try { audio.current = new AudioContext(); } catch { audio.current = null; } }
    setSummary(null);
    setView({ index: 0, left: pace.stages[0].sec, breaths: 0, elapsed: 0 });
    setRun({ start: performance.now(), startIso: new Date().toISOString(), rmssdBefore: live.rr?.rmssdMs ?? null });
    if (cueRef.current.on) strapPulse(BREATH_LOOPS[pace.stages[0].kind]);
  };
  const testBuzz = () => { setBuzzMsg(null); void buzzStrap().then((r) => setBuzzMsg(r.message), () => setBuzzMsg("The strap didn't take the buzz. Check it's on your wrist and connected, then try again.")); };
  async function stop() {
    const r = run;
    setRun(null);
    if (paceTest.running) { paceTest.cancel(); return; }
    if (!r) return;
    const seconds = Math.round((performance.now() - r.start) / 1000);
    let rmssdEnd: number | null = null;
    try { const s = await bound.noopSessionHrv(r.startIso, new Date().toISOString()); rmssdEnd = s.state === "available" ? s.rmssdMs : null; } catch { rmssdEnd = null; }
    const out: BreatheOutcome = { at: Date.now(), paceId: pace.id, seconds, rmssdStart: r.rmssdBefore, rmssdEnd };
    setLast(out);
    try { localStorage.setItem(BREATHE_KEY, JSON.stringify(out)); } catch { /* private mode: keep it in memory */ }
    setSummary(`${mmss(seconds)} of ${pace.label}. ${rmssdEnd != null ? `HRV during the session ${Math.round(rmssdEnd)} ms.` : "The strap hasn't synced beats for this window yet."}`);
    live.refresh();
  }

  const stage = pace.stages[view.index] ?? pace.stages[0];
  const word = run ? STAGE_WORD[stage.kind] : "Ready";
  const beats = live.rr?.beats ?? [];
  const bpm = owns && fin(live.status?.liveBpm) ? live.status!.liveBpm! : fin(live.rr?.meanRrMs) ? 60000 / live.rr!.meanRrMs! : null;
  const newest = live.rr?.newestRrAt ? Date.parse(live.rr.newestRrAt) : null;
  const hrWord = owns && fin(live.status?.liveBpm) ? "Live from the strap" : newest ? `From beats up to ${hhmm(newest / 1000)} JST` : "No beats synced yet";
  const sparkRr = beats.slice(-60).map((b) => 60000 / b.rrMs);
  const [plan, setPlan] = useState<IntervalPlan>({ workSec: 40, restSec: 20, rounds: 8 });
  const [ivStart, setIvStart] = useState<number | null>(null);
  const [ivNow, setIvNow] = useState(0);
  useEffect(() => { if (ivStart == null) return; const id = window.setInterval(() => setIvNow(Date.now()), 250); return () => window.clearInterval(id); }, [ivStart]);
  const iv = ivStart == null ? null : intervalAt(plan, Math.max(0, (ivNow - ivStart) / 1000));
  const change = last ? outcomeChange(last) : null;
  const lastPace = last ? PACES.find((p) => p.id === last.paceId) : null;
  const step = (k: keyof IntervalPlan, d: number, min: number, max: number) => setPlan((p) => ({ ...p, [k]: Math.max(min, Math.min(max, p[k] + d)) }));

  return (
    <HpPage domain="charge" label="Breathe">
      <section className="hp-scene hp-breathe" aria-label="Breathing session" style={css({ "--hp-pace": pace.color, "--b": 0.5 })} ref={stageRef} data-running={run ? "true" : undefined}>
        <div className="hp-breathe__top">
          <div className="hp-pills" role="group" aria-label="Breathing mode">
            <button type="button" className="hp-pill" aria-pressed={mode === "breathe"} disabled={run != null || calm.running} onClick={() => setMode("breathe")}>Breathe</button>
            <button type="button" className="hp-pill" aria-pressed={mode === "resonance"} disabled={run != null || calm.running} onClick={() => setMode("resonance")}>Resonance</button>
            <button type="button" className="hp-pill" aria-pressed={mode === "calm"} disabled={!connected || run != null || calm.running} title={connected ? undefined : "Calm me paces just below your live heart rate, so it needs the strap connected to Amara"} onClick={() => setMode("calm")}>Calm me</button>
          </div>
          <span className="hp-grow" />
          <span className="hp-status" style={css({ "--sc": connected ? "var(--accent)" : "var(--copper)" })} data-live={connected ? "" : undefined}><i aria-hidden="true" />{connected ? "Strap connected" : owns ? "Strap reconnecting" : "Strap with NOOP"}</span>
          <span className="hp-breathe__clock" aria-label={`Elapsed ${mmss(view.elapsed)}${limit ? ` of ${mmss(limit)}` : ""}`}>{mmss(run ? view.elapsed : 0)}<span>{limit ? `of ${mmss(limit)}` : "open"} · {run ? view.breaths : 0} breaths</span></span>
        </div>
        <div className="hp-stage">
          <div className="hp-aura" aria-hidden="true" />
          <div className="hp-orb-ring" aria-hidden="true" />
          <div className="hp-orb" aria-hidden="true">
            <div className="hp-orb__liquid">
              <svg viewBox="0 0 400 18" preserveAspectRatio="none"><path d="M0 9 Q25 0 50 9 T100 9 T150 9 T200 9 T250 9 T300 9 T350 9 T400 9 V18 H0Z" /><path d="M0 11 Q25 4 50 11 T100 11 T150 11 T200 11 T250 11 T300 11 T350 11 T400 11 V18 H0Z" /></svg>
            </div>
            <div className="hp-orb__glass" />
            <div className="hp-orb__read"><b>{run ? view.left : paceBpm(pace).toFixed(1)}</b><span>{run ? "SECONDS" : "BREATHS / MIN"}</span></div>
          </div>
        </div>
        <div>
          <div className="hp-phase" aria-live="polite" aria-atomic="true">
            <span className="hp-phase__word">{word}</span>{run && <span className="hp-phase__count">{view.left}</span>}
          </div>
          <div className="hp-phase__seq" aria-hidden="true">
            {pace.stages.map((s, i) => (
              <div key={i} style={css({ "--f": s.sec })} data-on={run && i === view.index ? "" : undefined}>
                <Tube v={run && i === view.index ? 1 - view.left / s.sec + 1 / s.sec : run && i < view.index ? 1 : 0} color={s.kind === "hold" ? "var(--copper)" : pace.color} thin />
                <small>{STAGE_WORD[s.kind].replace("Breathe ", "")} {s.sec}</small>
              </div>
            ))}
          </div>
          <div className="hp-controls">
            {mode === "breathe" && <div className="hp-pills" role="group" aria-label="Pace">
              {PACES.map((p) => <button type="button" key={p.id} className="hp-pill" data-pace aria-pressed={p.id === pace.id} disabled={run != null} style={css({ "--hp-pace": p.color })} onClick={() => setPaceId(p.id)}>{p.label}</button>)}
            </div>}
            {mode === "resonance" && <div className="hp-pills" role="group" aria-label="Resonance pace, breaths a minute">
              {RESONANCE_PACES.map((b) => <button type="button" key={b} className="hp-pill" aria-pressed={b === resBpm} disabled={run != null} onClick={() => setResBpm(b)}>{b} / min</button>)}
            </div>}
            {mode === "resonance" && <div className="hp-controls__row">
              <span className="hp-k">Find my pace</span>
              <div className="hp-pills" role="group" aria-label="Find my pace">
                {(["quick", "full"] as const).map((k) => <button type="button" key={k} className="hp-pill" aria-pressed={paceTest.kind === k} disabled={!connected || run != null} title={connected ? "Breathe at each pace for 2 minutes; Amara scores which one your heart follows best" : "Needs the strap connected to Amara"} onClick={() => { paceTest.start(k); start(); }}>{k === "quick" ? "Quick" : "Full"} · {paceTestMinutes(k)} min</button>)}
              </div>
            </div>}
            {mode === "resonance" && (paceTest.running || paceTest.line || paceTest.locked) && <p className="hp-edu" role="status" aria-live="polite">
              {paceTest.running ? `Pace test: ${resBpm} a minute, ${paceTest.index + 1} of ${paceTest.total}, ${mmss(paceTest.left)} left. Breathe with the orb and keep still.`
                : paceTest.line ?? `Your pace: ${paceTest.locked!.bpm} a minute${paceTest.locked!.at ? `, found ${new Date(paceTest.locked!.at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" })}` : ""}.`}
            </p>}
            {mode === "calm" && <p className="hp-edu" role="status" aria-live="polite">{calm.line}</p>}
            <div className="hp-controls__row">
              <span className="hp-k">Length</span>
              <div className="hp-pills" role="group" aria-label="Session length">
                {LENGTHS.map((l) => <button type="button" key={l.value} className="hp-pill" aria-pressed={l.value === length} disabled={run != null} onClick={() => setLength(l.value)}>{l.label}</button>)}
              </div>
              <button type="button" className="hp-pill" aria-pressed={cues} onClick={() => setCues((c) => !c)}>Sound cues</button>
              <button type="button" className="hp-pill" aria-pressed={strapCues && connected} disabled={!connected} title={connected ? "A light buzz to breathe in, a double buzz to breathe out" : "Needs the strap connected to Amara"} onClick={() => setStrapCues((c) => !c)}>Strap buzz</button>
            </div>
            <div className="hp-controls__row">
              {mode === "calm"
                ? (calm.running ? <Button className="hp-start" variant="primary" onClick={() => calm.stop("you")}>End Calm me</Button>
                  : <Button className="hp-start" variant="primary" disabled={!connected} onClick={calm.start}>Start Calm me</Button>)
                : run ? <Button className="hp-start" variant="primary" onClick={() => void stop()}>End session</Button>
                : <Button className="hp-start" variant="primary" onClick={start}>Start {pace.label}</Button>}
              <Button variant="secondary" disabled={!connected} title={connected ? "Buzz the strap once" : "Needs the strap connected to Amara"} onClick={testBuzz}>Test buzz</Button>
            </div>
            <p className="hp-edu">{pace.edu}{reduced ? " The orb stays still while Reduce motion is on; the words and the count still guide you." : ""}</p>
            {summary && <p className="hp-edu" role="status">{summary}</p>}
            {buzzMsg && <p className="hp-edu" role="status">{buzzMsg}</p>}
          </div>
        </div>
      </section>

      <div className="hp-row hp-row--3">
        <HpCard title="Your heart now" note={hrWord}>
          <div className="hp-tiles" style={css({ "--n": 2 })}>
            <div className="hp-tile"><div className="hp-tile__k">Heart rate</div><div className="hp-tile__v">{bpm != null ? Math.round(bpm) : "—"}<small>bpm</small></div><div className="hp-tile__n">{owns ? "Live" : "Mean of the last 5 min"}</div></div>
            <div className="hp-tile"><div className="hp-tile__k">HRV</div><div className="hp-tile__v">{fin(live.rr?.rmssdMs) ? Math.round(live.rr!.rmssdMs!) : "—"}<small>ms</small></div><div className="hp-tile__n">RMSSD</div></div>
          </div>
          {sparkRr.length > 1 ? <div className="hp-chart" style={{ marginTop: 8 }}><Spark values={sparkRr} w={300} h={48} /><div className="hp-axis"><span>{beats.length} beats</span><span>bpm, beat by beat</span></div></div>
            : <p className="hp-empty">Beat-to-beat data appears here once the strap has synced recent beats.</p>}
        </HpCard>
        <HpCard title="Last session" note={last ? new Date(last.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Tokyo" }) : undefined}>
          {last ? <>
            <div className="hp-mid">{mmss(last.seconds)}<small>{lastPace?.label ?? ""}</small></div>
            <div className="hp-chips">
              {fin(last.rmssdStart) && <Chip tone="quiet">Before {Math.round(last.rmssdStart)} ms</Chip>}
              {fin(last.rmssdEnd) ? <Chip tone={change != null && change >= 0 ? "up" : "warn"}>During {Math.round(last.rmssdEnd)} ms{change != null ? ` · ${change >= 0 ? "+" : ""}${change}%` : ""}</Chip> : <Chip tone="quiet">No beats for that window yet</Chip>}
            </div>
            <p className="hp-empty">HRV from the strap&apos;s beats in the session window (RMSSD).</p>
          </> : <p className="hp-empty">Finish a session to see how your HRV moved during it.</p>}
        </HpCard>
        <HpCard title="Interval timer" note={iv ? (iv.done ? "Done" : `Round ${iv.round} of ${plan.rounds}`) : `${plan.rounds} rounds`}>
          <div className="hp-rounds" aria-hidden="true">
            {Array.from({ length: plan.rounds * 2 - 1 }, (_, j) => <i key={j} data-k={j % 2 ? "r" : "w"} style={iv && !iv.done && j / 2 + 1 < iv.round ? { opacity: 0.4 } : undefined} />)}
          </div>
          {iv && <p className="hp-mid" role="status" aria-live="polite">{iv.done ? "Done" : `${iv.phase} ${iv.left}`}{!iv.done && <small>s</small>}</p>}
          <div className="hp-steppers">
            {([["workSec", "Work", 5, 5, 600, "s"], ["restSec", "Rest", 5, 0, 600, "s"], ["rounds", "Rounds", 1, 1, 50, ""]] as const).map(([k, label, d, min, max, u]) => (
              <div className="hp-stepper" key={k}>
                <b>{plan[k]}{u}</b>
                <span>
                  <button type="button" className="hp-step" aria-label={`Less ${label.toLowerCase()}`} disabled={ivStart != null} onClick={() => step(k, -d, min, max)}>−</button>
                  {label}
                  <button type="button" className="hp-step" aria-label={`More ${label.toLowerCase()}`} disabled={ivStart != null} onClick={() => step(k, d, min, max)}>+</button>
                </span>
              </div>
            ))}
          </div>
          <div className="hp-controls__row" style={{ marginTop: 12 }}>
            {ivStart == null ? <Button variant="secondary" onClick={() => { setIvStart(Date.now()); setIvNow(Date.now()); }}>Start intervals</Button>
              : <Button variant="secondary" onClick={() => setIvStart(null)}>Reset</Button>}
          </div>
        </HpCard>
      </div>
    </HpPage>
  );
}

// ─────────────────────────────── Sleep ───────────────────────────────
type Clock = { bedtimeSec: number | null; wakeSec: number | null; midsleepSec: number | null; habitualMidsleepSec: number | null };
export function bodyClockSecs(v: unknown): Clock | null {
  if (!v || typeof v !== "object" || (v as { ok?: unknown }).ok === false) return null;
  const bc = (v as { bodyClock?: Record<string, unknown> }).bodyClock;
  if (!bc || typeof bc !== "object") return null;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const c = { bedtimeSec: n(bc.bedtimeSec), wakeSec: n(bc.wakeSec), midsleepSec: n(bc.midsleepSec), habitualMidsleepSec: n(bc.habitualMidsleepSec) };
  return c.bedtimeSec == null || c.wakeSec == null ? null : c;
}
const clock = (sec: number | null) => { if (sec == null) return "—"; const s = ((Math.round(sec) % 86400) + 86400) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`; };

export function SleepScene({ health, beside }: { health: NoopHealthSnapshot; beside?: ReactNode }) {
  const night = health.latestNight ?? health.latestSleep;
  const today = health.today;
  const [debt] = useLoad(() => read(() => bound.whoopSleepDebt(), (r: SleepDebtReport_Serialize) => !r.ok), "r3-debt");
  const [extras] = useLoad(() => read(() => bound.whoopSleepExtras(), (v) => bodyClockSecs(v) == null), "r3-extras");
  const d = liveOnly(debt);
  const bc = extras.state === "live" ? bodyClockSecs(extras.value) : null;
  const dur = night?.durationMin ?? today?.totalSleepMin ?? null;
  const stages = [
    { k: "Deep", v: night?.deepMin ?? today?.deepMin ?? null, c: "var(--data-sleep-deep)" },
    { k: "REM", v: night?.remMin ?? today?.remMin ?? null, c: "var(--data-sleep-rem)" },
    { k: "Light", v: night?.lightMin ?? today?.lightMin ?? null, c: "var(--data-sleep-light)" },
    { k: "Awake", v: night?.awakeMin ?? null, c: "var(--data-sleep-awake)" },
  ].filter((s): s is { k: string; v: number; c: string } => fin(s.v) && s.v > 0);
  const eff = night?.efficiency ?? today?.efficiency ?? null;
  const need = d?.needMin ?? null;
  return (
    <>
      <Scene over="Last night" label="Last night's sleep"
        side={need != null && dur != null ? (
          <div style={{ minWidth: 260 }}>
            <div className="hp-k">Slept vs need</div>
            <div className="hp-mid" style={{ margin: "6px 0 10px" }}>{Math.round((dur / need) * 100)}<small>%</small></div>
            <Tube v={dur / Math.max(need, dur)} mark={need / Math.max(need, dur)} color="var(--data-sleep)" label={`Slept ${formatMinutes(dur)} of a ${formatMinutes(need)} need`} />
            <div className="hp-axis"><span>Need {formatMinutes(need)}</span><span>{d?.debtMin ? `Debt ${formatMinutes(d.debtMin)}` : "No debt"}</span></div>
          </div>) : undefined}>
        {dur != null ? <p className="hp-big" aria-label={`Slept ${formatMinutes(dur)}`}>{hm(dur)}</p> : <p className="hp-big">—</p>}
        <p className="hp-sub">{night ? `${hhmm(Date.parse(night.startedAt) / 1000)} → ${hhmm(Date.parse(night.endedAt) / 1000)} JST` : "The latest night appears once the sleep record closes."}</p>
        <div className="hp-chips">
          {fin(eff) && <Chip tone={eff >= 85 ? "up" : "warn"}>Efficiency {Math.round(eff)}%</Chip>}
          {fin(d?.consistency) && <Chip tone={d!.consistency! >= 0.7 ? "up" : "warn"}>Consistency {Math.round(d!.consistency! * 100)}%</Chip>}
          {fin(night?.restingHr) && <Chip tone="quiet">Resting HR {Math.round(night!.restingHr!)} bpm</Chip>}
        </div>
        {stages.length > 0 && <>
          <div className="hp-stack" style={{ marginTop: 18, maxWidth: 560 }} role="img" aria-label={`Stages: ${stages.map((s) => `${s.k} ${formatMinutes(s.v)}`).join(", ")}`}>
            {stages.map((s) => <i key={s.k} style={css({ "--f": s.v, "--c": s.c })} />)}
          </div>
          <ul className="hp-legend" aria-hidden="true">{stages.map((s) => <li key={s.k}><i style={css({ "--c": s.c })} />{s.k} <b>{formatMinutes(s.v)}</b></li>)}</ul>
        </>}
      </Scene>
      {beside ? <div className="hp-row"><BodyClockDial clock={bc} load={extras} />{beside}</div> : <BodyClockDial clock={bc} load={extras} />}
    </>
  );
}

/** Taisun's pick: NOOP's round body-clock dial. Midnight at the top; the arc is last night's bed-to-wake. */
export function BodyClockDial({ clock: c, load }: { clock: Clock | null; load: Load<unknown> }) {
  const cx = 100; const cy = 100; const r = 78;
  return (
    <HpCard title="Body clock" note="Asia/Tokyo" domain="sleep">
      {!c ? <p className="hp-empty">{load.state === "loading" ? "Reading your sleep times…" : "Your body clock appears after a few nights with bed and wake times."}</p> : (
        <div className="hp-dial">
          <svg viewBox="0 0 200 200" role="img" aria-label={`Bedtime ${clock(c.bedtimeSec)}, wake ${clock(c.wakeSec)}${c.midsleepSec != null ? `, mid-sleep ${clock(c.midsleepSec)}` : ""}${c.habitualMidsleepSec != null ? `, usual mid-sleep ${clock(c.habitualMidsleepSec)}` : ""}`}>
            <circle className="hp-dial__face" cx={cx} cy={cy} r={96} />
            <circle className="hp-dial__track" cx={cx} cy={cy} r={r} />
            {Array.from({ length: 24 }, (_, h) => { const [x0, y0] = dialPoint(cx, cy, 90, h * 15); const [x1, y1] = dialPoint(cx, cy, h % 6 === 0 ? 84 : 87, h * 15); return <line key={h} className="hp-dial__tick" x1={x0} y1={y0} x2={x1} y2={y1} />; })}
            {[0, 6, 12, 18].map((h) => { const [x, y] = dialPoint(cx, cy, 64, h * 15); return <text key={h} x={x} y={y + 3.5} textAnchor="middle">{String(h).padStart(2, "0")}</text>; })}
            <path className="hp-dial__sleep" d={dialArc(cx, cy, r, dialAngle(c.bedtimeSec!), dialAngle(c.wakeSec!))} />
            {c.habitualMidsleepSec != null && (() => { const [x0, y0] = dialPoint(cx, cy, r - 12, dialAngle(c.habitualMidsleepSec)); const [x1, y1] = dialPoint(cx, cy, r + 12, dialAngle(c.habitualMidsleepSec)); return <line className="hp-dial__usual" x1={x0} y1={y0} x2={x1} y2={y1} />; })()}
            {c.midsleepSec != null && (() => { const [x, y] = dialPoint(cx, cy, r, dialAngle(c.midsleepSec)); return <circle className="hp-dial__mid" cx={x} cy={y} r={4} />; })()}
            <text className="hp-dial__read" x={cx} y={cy + 2} textAnchor="middle">{clock(c.midsleepSec)}</text>
            <text x={cx} y={cy + 18} textAnchor="middle">mid-sleep</text>
          </svg>
          <div className="hp-tiles" style={css({ "--n": 2 })}>
            <div className="hp-tile"><div className="hp-tile__k">Bedtime</div><div className="hp-tile__v">{clock(c.bedtimeSec)}</div></div>
            <div className="hp-tile"><div className="hp-tile__k">Wake</div><div className="hp-tile__v">{clock(c.wakeSec)}</div></div>
            <div className="hp-tile"><div className="hp-tile__k">Mid-sleep</div><div className="hp-tile__v">{clock(c.midsleepSec)}</div></div>
            <div className="hp-tile"><div className="hp-tile__k">Usual mid-sleep</div><div className="hp-tile__v" style={css({ "--tile-c": "var(--copper-text)" })}>{clock(c.habitualMidsleepSec)}</div></div>
          </div>
        </div>
      )}
    </HpCard>
  );
}

// ─────────────────────────────── Stress ───────────────────────────────
const loadStress = (): Promise<Load<StressView>> => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; });
export function StressScene({ onBreathe }: { onBreathe?: () => void }) {
  const [load] = useLoad(loadStress, "r3-stress");
  const s = liveOnly(load);
  const counts = s ? bandHours(s.hours) : null;
  const level = s?.dayMean ?? null;
  const word = level == null ? null : BAND_WORD[level >= 2 ? "high" : level >= 1 ? "some" : "calm"];
  return (
    <>
      <Scene over="Stress today" label="Stress at a glance"
        side={counts ? <div className="hp-zones" style={{ minWidth: 330 }}>
          <div style={css({ "--c": "var(--data-recovery-high)" })}><b>{counts.calm}h</b><span>Calm</span></div>
          <div style={css({ "--c": "var(--data-recovery-mid)" })}><b>{counts.some}h</b><span>Some</span></div>
          <div style={css({ "--c": "var(--data-recovery-low)" })}><b>{counts.high}h</b><span>High</span></div>
        </div> : undefined}>
        {level != null ? <p className="hp-big">{level.toFixed(1)}<small>/ 3</small></p> : <p className="hp-big">—</p>}
        <p className="hp-sub">{!s ? (load.state === "loading" ? "Reading today's stress…" : "Stress shows once today has a few hours of heart data.") : `${word ?? "No reading"} on average across ${s.covered} hour${s.covered === 1 ? "" : "s"}${s.peak?.level != null ? `; highest at ${hourLabel(s.peak.hour)}` : ""}.`}</p>
        {s && <div className="hp-chips">
          {s.highMin > 0 && <Chip tone="warn">{Math.round(s.highMin)} min high</Chip>}
          {s.sustained && <Chip tone="down">Stayed high</Chip>}
          {s.hrOnly && <Chip tone="quiet">Heart rate only</Chip>}
          {s.maskedHours > 0 && <Chip tone="quiet">{s.maskedHours}h of exercise left out</Chip>}
        </div>}
        {level != null && <div style={{ maxWidth: 520, marginTop: 18 }}><div className="hp-tube hp-tube--grad" style={css({ "--v": level / 3 })} role="img" aria-label={`Average ${level.toFixed(1)} on a 0 to 3 scale`}><i /></div><div className="hp-axis"><span>Calm</span><span>Some</span><span>High</span></div></div>}
      </Scene>
      <div className="hp-row hp-row--wide">
        <StressCurve s={s} />
        <HpCard title="Downshift" domain="charge">
          <div className="hp-cta hp-cta--stack">
            <div className="hp-cta__orb" aria-hidden="true" />
            <div><b>A few slow breaths</b><p className="hp-empty" style={{ marginTop: 4 }}>Relax 4·6 lengthens the exhale. Two minutes is enough to notice.</p></div>
            {onBreathe && <Button variant="primary" onClick={onBreathe}>Open Breathe</Button>}
          </div>
        </HpCard>
      </div>
    </>
  );
}
function StressCurve({ s }: { s: StressView | null }) {
  const W = 640; const H = 170;
  const pts = (s?.hours ?? []).filter((h) => h.level != null);
  if (!s || pts.length < 2) return <HpCard title="Through the day" domain="stress"><p className="hp-empty">The curve fills in as the day's hours are scored.</p></HpCard>;
  const x = (h: number) => (h / 23) * W; const y = (l: number) => H - 10 - (l / 3) * (H - 24);
  const hrs = s.hours.filter((h) => fin(h.meanHr)); const lo = Math.min(...hrs.map((h) => h.meanHr!)); const hi = Math.max(...hrs.map((h) => h.meanHr!));
  const yh = (v: number) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 24);
  const line = catmull(pts.map((h) => [x(h.hour), y(h.level!)]));
  const area = `${line} L${x(pts[pts.length - 1].hour).toFixed(1)},${H} L${x(pts[0].hour).toFixed(1)},${H} Z`;
  const peak = s.peak?.level != null ? s.peak : null;
  return (
    <HpCard title="Through the day" note="0 calm · 3 high" domain="stress">
      <div className="hp-chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Stress curve through the day: ${pts.map((h) => `${hourLabel(h.hour)} ${h.level!.toFixed(1)}`).join(", ")}`}>
          <defs><linearGradient id="hp-stress-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--data-recovery-low)" stopOpacity=".35" /><stop offset=".5" stopColor="var(--data-recovery-mid)" stopOpacity=".18" /><stop offset="1" stopColor="var(--data-recovery-high)" stopOpacity="0" /></linearGradient>
            <linearGradient id="hp-stress-line" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--data-recovery-low)" /><stop offset=".5" stopColor="var(--data-recovery-mid)" /><stop offset="1" stopColor="var(--data-recovery-high)" /></linearGradient></defs>
          <g className="hp-grid">{[1, 2].map((l) => <line key={l} x1={0} x2={W} y1={y(l)} y2={y(l)} />)}</g>
          <path d={area} fill="url(#hp-stress-fill)" />
          {hrs.length > 1 && <path className="hp-line hp-line--hr" strokeDasharray="3 4" d={catmull(hrs.map((h) => [x(h.hour), yh(h.meanHr!)]))} />}
          <path className="hp-line" style={{ stroke: "url(#hp-stress-line)" }} d={line} />
          {peak && <><circle className="hp-halo-ring" cx={x(peak.hour)} cy={y(peak.level!)} r={6} /><circle className="hp-halo" style={css({ "--lc": "var(--data-recovery-low)" })} cx={x(peak.hour)} cy={y(peak.level!)} r={4} /></>}
        </svg>
        <div className="hp-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
        <ul className="hp-legend"><li><i style={css({ "--c": "var(--data-recovery-mid)" })} />Stress</li>{hrs.length > 1 && <li><i style={css({ "--c": "var(--data-recovery-low)" })} />Heart rate, dashed <b>{Math.round(lo)}–{Math.round(hi)} bpm</b></li>}{peak && <li>Peak <b>{hourLabel(peak.hour)}</b></li>}</ul>
      </div>
    </HpCard>
  );
}

// ─────────────────────────────── Workouts ───────────────────────────────
const tsOf = (iso: string) => Math.floor(Date.parse(iso) / 1000);
export function WorkoutsScene({ days }: { days: NoopDailyMetric[] }) {
  const [load] = useLoad(() => loadWorkouts(14), "r3-workouts");
  const list = liveOnly(load) ?? [];
  const w: NoopWorkout | null = list.length ? [...list].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] : null;
  const zones = w?.zoneMinutes && w.zoneMinutes.some((z) => z > 0) ? w.zoneMinutes : null;
  const endDay = days.length ? days[days.length - 1].day : null;
  const week = endDay ? lastDays(endDay, 7).map((d) => ({ d, v: days.find((x) => x.day === d)?.strain ?? null })) : [];
  const peakV = Math.max(1, ...week.map((x) => x.v ?? 0));
  return (
    <>
      <Scene over={w ? `Latest · ${sportLabel(w.sport)}` : "Workouts"} label="Latest workout"
        side={w && fin(w.strain) ? <div style={{ minWidth: 220 }}><div className="hp-k">Effort</div><div className="hp-mid" style={{ margin: "6px 0 10px" }}>{w.strain.toFixed(1)}</div><Tube v={w.strain / 21} color="var(--copper)" label={`Effort ${w.strain.toFixed(1)} of 21`} /><div className="hp-axis"><span>0</span><span>21</span></div></div> : undefined}>
        {w && fin(w.durationMin) ? <p className="hp-big" aria-label={`${Math.round(w.durationMin)} minutes`}>{Math.round(w.durationMin)}<small>min</small></p> : <p className="hp-big">—</p>}
        <p className="hp-sub">{w ? `${new Date(w.startedAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" })} · ${hhmm(tsOf(w.startedAt))}–${hhmm(tsOf(w.endedAt))} JST` : load.state === "loading" ? "Reading your workouts…" : "Workouts from the last two weeks appear here."}</p>
        {w && <div className="hp-chips">
          {fin(w.avgHr) && <Chip tone="quiet">Avg {Math.round(w.avgHr)} bpm</Chip>}
          {fin(w.maxHr) && <Chip tone="quiet">Max {Math.round(w.maxHr)} bpm</Chip>}
          {fin(w.energyKcal) && <Chip tone="quiet">{Math.round(w.energyKcal)} kcal</Chip>}
        </div>}
        {zones && <>
          <div className="hp-stack" style={{ marginTop: 18, maxWidth: 560 }} role="img" aria-label={`Heart-rate zones: ${zones.map((z, i) => `${ZONE_NAMES[i]} ${Math.round(z)}m`).join(", ")}`}>
            {zones.map((z, i) => z > 0 && <i key={i} style={css({ "--f": z, "--c": ZONE_TOKENS[i] })} />)}
          </div>
          <ul className="hp-legend" aria-hidden="true">{zones.map((z, i) => <li key={i}><i style={css({ "--c": ZONE_TOKENS[i] })} />Z{i + 1} <b>{Math.round(z)}m</b></li>)}</ul>
        </>}
      </Scene>
      <div className="hp-row hp-row--wide">
        {w ? <WorkoutTrace w={w} /> : <HpCard title="Heart rate" domain="effort"><p className="hp-empty">The heart-rate trace appears with your next workout.</p></HpCard>}
        <HpCard title="This week" note="Daily effort" domain="effort">
          {week.length ? <div className="hp-bars" role="img" aria-label={`Effort by day: ${week.map((x) => `${weekday(x.d)} ${x.v != null ? x.v.toFixed(1) : "no data"}`).join(", ")}`}>
            {week.map((x) => <div key={x.d}><span className="hp-bar" style={css({ "--h": x.v != null ? Math.max(0.04, x.v / peakV) : 0.02, "--c": "var(--copper)" })} /><small>{weekday(x.d)}</small></div>)}
          </div> : <p className="hp-empty">Daily effort appears after the first scored day.</p>}
        </HpCard>
      </div>
    </>
  );
}
function WorkoutTrace({ w }: { w: NoopWorkout }) {
  const a = tsOf(w.startedAt); const b = tsOf(w.endedAt);
  const [load] = useLoad(() => read(() => bound.noopWorkoutHr(a, b), (v: HrPoint[]) => v.filter((p) => p.bpm != null).length < 2), `r3-hr-${a}`);
  const pts = (liveOnly(load) ?? []).filter((p): p is { ts: number; bpm: number } => p.bpm != null && p.ts >= a && p.ts <= b);
  const W = 640; const H = 160;
  if (pts.length < 2) return <HpCard title="Heart rate" domain="effort"><p className="hp-empty">{load.state === "loading" ? "Reading heart rate…" : "The strap had no heart rate for this window."}</p></HpCard>;
  const lo = Math.min(...pts.map((p) => p.bpm)); const hi = Math.max(...pts.map((p) => p.bpm));
  const step = Math.max(1, Math.floor(pts.length / 160));
  const thin = pts.filter((_, i) => i % step === 0);
  const line = catmull(thin.map((p) => [((p.ts - a) / Math.max(1, b - a)) * W, H - 8 - ((p.bpm - lo) / (hi - lo || 1)) * (H - 20)]));
  const avg = pts.reduce((s, p) => s + p.bpm, 0) / pts.length;
  return (
    <HpCard title="Heart rate" note="Colour rises with heart rate" domain="effort">
      <div className="hp-chart">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Heart rate ${hhmm(a)} to ${hhmm(b)} JST: average ${Math.round(avg)}, lowest ${Math.round(lo)}, highest ${Math.round(hi)} bpm`}>
          <defs><linearGradient id="hp-hr-grad" x1="0" y1="1" x2="0" y2="0">{ZONE_TOKENS.map((c, i) => <stop key={i} offset={i / 4} stopColor={c} />)}</linearGradient></defs>
          <path className="hp-line" style={{ stroke: "url(#hp-hr-grad)", filter: "none", strokeWidth: 2.5 }} d={line} />
        </svg>
        <div className="hp-axis"><span>{hhmm(a)}</span><span>{Math.round(lo)}–{Math.round(hi)} bpm · avg {Math.round(avg)}</span><span>{hhmm(b)}</span></div>
      </div>
    </HpCard>
  );
}

// ─────────────────────────────── Health monitor ───────────────────────────────
const VITALS: Array<{ k: string; label: string; unit: string; digits: number; pick: (d: NoopDailyMetric) => number | null; sub: string }> = [
  { k: "rhr", label: "Resting HR", unit: "bpm", digits: 0, pick: (d) => d.restingHr, sub: "Overnight" },
  { k: "hrv", label: "HRV", unit: "ms", digits: 0, pick: (d) => d.avgHrv, sub: "Overnight RMSSD" },
  { k: "resp", label: "Respiratory", unit: "br/min", digits: 1, pick: (d) => d.respRateBpm, sub: "Breaths a minute" },
  { k: "spo2", label: "Blood oxygen", unit: "%", digits: 1, pick: (d) => d.spo2Pct, sub: "SpO₂" },
  { k: "skin", label: "Skin temp", unit: "°C", digits: 1, pick: (d) => d.skinTempDevC, sub: "vs your baseline" },
];
export function MonitorScene({ days }: { days: NoopDailyMetric[] }) {
  const [load] = useLoad(() => read(() => bound.whoopHealthMonitor(), (m: HealthMonitor) => monitorRows(m).every((r) => r.latest == null)), "r3-monitor");
  const rows = monitorRows(liveOnly(load));
  const age = rows.find((r) => r.key === "fitnessAge");
  const vo2 = rows.find((r) => r.key === "vo2max");
  const vitals = VITALS.map((v) => {
    const series = days.map(v.pick).filter(fin);
    const latest = [...days].reverse().map(v.pick).find(fin) ?? null;
    const band = usualBand(series.slice(-30));
    return { ...v, series, latest, band };
  }).filter((v) => v.latest != null);
  const out = vitals.filter((v) => v.band && v.latest != null && (v.latest < v.band[0] || v.latest > v.band[1])).length;
  return (
    <>
      <Scene over="Health monitor" label="Fitness age and vitals"
        side={vo2?.latest != null ? <div style={{ minWidth: 200 }}><div className="hp-k">VO₂max</div><div className="hp-mid" style={{ marginTop: 6 }}>{vo2.latest.toFixed(1)}<small>ml/kg/min</small></div>{vo2.values.length > 1 && <Spark values={vo2.values.slice(-30)} w={200} h={36} />}</div> : undefined}>
        {age?.latest != null ? <p className="hp-big">{age.latest.toFixed(1)}<small>yrs</small></p> : <p className="hp-big">—</p>}
        <p className="hp-sub">{age?.latest != null ? `Fitness age${age.first != null && age.values.length > 1 ? `, ${age.latest <= age.first ? "down" : "up"} ${Math.abs(age.latest - age.first).toFixed(1)} over the last ${age.values.length} readings` : ""}.` : load.state === "loading" ? "Reading NOOP's health monitor…" : "Fitness age appears after NOOP's scoring has run over your history."}</p>
        <div className="hp-chips">
          {vitals.length > 0 && <Chip tone={out ? "warn" : "up"}>{out ? `${out} of ${vitals.length} outside your usual` : `All ${vitals.length} vitals in your usual range`}</Chip>}
        </div>
      </Scene>
      <HpCard title="Vitals" note="Today against your usual (middle half of 30 days)">
        {vitals.length === 0 ? <p className="hp-empty">Vitals appear after the first scored night.</p> : (
          <div className="hp-vitals">
            {vitals.map((v) => {
              const bar = v.band ? rangeBar(v.latest!, v.band, v.series.slice(-30)) : null;
              return (
                <div className="hp-vital" key={v.k}>
                  <div className="hp-vital__k">{v.label}<small>{v.sub}</small></div>
                  <div className="hp-vital__v">{v.k === "skin" && v.latest! > 0 ? "+" : ""}{v.latest!.toFixed(v.digits)}<small>{v.unit}</small></div>
                  {bar ? <div className="hp-range" style={css({ "--a": bar.a, "--b": bar.b, "--x": bar.x, "--dot": bar.above || bar.below ? "var(--data-recovery-mid)" : "var(--accent)" })} role="img"
                    aria-label={`${v.label} ${v.latest!.toFixed(v.digits)} ${v.unit}; usual ${v.band![0].toFixed(v.digits)} to ${v.band![1].toFixed(v.digits)}${bar.above ? ", above usual" : bar.below ? ", below usual" : ", within usual"}`}><span /><i /></div>
                    : <span className="hp-empty" style={{ margin: 0 }}>Usual range after 5 nights</span>}
                  <Spark values={v.series.slice(-30)} />
                </div>
              );
            })}
          </div>
        )}
      </HpCard>
    </>
  );
}

// ─────────────────────────────── Insights › Trends ───────────────────────────────
export function TrendsScene({ days }: { days: NoopDailyMetric[] }) {
  const recent = days.slice(-30);
  const vals = recent.map((d) => d.recovery);
  const pts = recent.map((d, i) => ({ i, v: d.recovery })).filter((p): p is { i: number; v: number } => fin(p.v));
  const avg7 = mean(recent.slice(-7).map((d) => d.recovery));
  const avgAll = mean(vals);
  const band = usualBand(vals);
  const W = 640; const H = 150;
  const x = (i: number) => (i / Math.max(1, recent.length - 1)) * W; const y = (v: number) => H - 8 - (v / 100) * (H - 16);
  const delta = avg7 != null && avgAll != null ? Math.round(avg7 - avgAll) : null;
  return (
    <Scene over="Recovery · last 30 days" label="Recovery trend"
      side={avg7 != null ? <div style={{ minWidth: 200 }}><div className="hp-k">7-day average</div><div className="hp-mid" style={{ marginTop: 6 }}>{Math.round(avg7)}<small>%</small></div>{delta != null && <Chip tone={delta >= 0 ? "up" : "warn"}>{delta >= 0 ? "+" : ""}{delta} vs 30-day</Chip>}</div> : undefined}>
      {pts.length < 2 ? <p className="hp-sub">Recovery trends appear after a few scored days.</p> : <>
        <p className="hp-big">{Math.round(pts[pts.length - 1].v)}<small>%</small></p>
        <p className="hp-sub">Latest recovery{band ? `; your usual is ${Math.round(band[0])}–${Math.round(band[1])}%` : ""}.</p>
        <div className="hp-chart" style={{ marginTop: 14 }}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Recovery over ${recent.length} days: latest ${Math.round(pts[pts.length - 1].v)}%${avg7 != null ? `, 7-day average ${Math.round(avg7)}%` : ""}`}>
            {band && <rect className="hp-band" x={0} width={W} y={y(band[1])} height={Math.max(1, y(band[0]) - y(band[1]))} rx={6} />}
            <path className="hp-line" d={catmull(pts.map((p) => [x(p.i), y(p.v)]))} />
            <circle className="hp-halo-ring" cx={x(pts[pts.length - 1].i)} cy={y(pts[pts.length - 1].v)} r={6} />
            <circle className="hp-halo" cx={x(pts[pts.length - 1].i)} cy={y(pts[pts.length - 1].v)} r={4} />
          </svg>
          <div className="hp-axis"><span>{recent[0]?.day.slice(5)}</span><span>{recent[recent.length - 1]?.day.slice(5)}</span></div>
        </div>
      </>}
    </Scene>
  );
}


// ─────────────────────────────── Settings › Health data ───────────────────────────────
export function HealthDataScene() {
  const [store] = useLoad(() => read(() => bound.noopStoreSummary(), (s: StoreSummary) => s.tables.length === 0), "r3-store");
  const [sync] = useLoad(() => read(() => bound.whoopSyncStatus()), "r3-sync");
  const s = liveOnly(store); const st = liveOnly(sync);
  const total = s ? storageGroups(s).reduce((n, g) => n + g.rows, 0) : 0;
  const owns = st?.amaraOwns === true;
  const steps = takeoverSteps(s?.owner === "amara", st);
  const done = steps.filter((x) => x.done).length;
  const next = steps.find((x) => !x.done);
  return (
    <Scene over="All on this Mac" label="Health data on this Mac"
      side={<div style={{ minWidth: 280 }}>
        <div className="hp-k">Strap takeover</div>
        <div className="hp-mid" style={{ margin: "5px 0 8px" }}>{done}<small>of {steps.length} steps</small></div>
        <Tube v={done / steps.length} color="var(--copper)" label={`Takeover ${done} of ${steps.length} steps done`} />
        <div className="hp-axis"><span>{next ? `Next: ${next.label}` : "Amara owns the strap"}</span></div>
      </div>}>
      {total > 0 ? <p className="hp-big">{total >= 1e6 ? (total / 1e6).toFixed(1) : total.toLocaleString("en-US")}<small>{total >= 1e6 ? "M records" : "records"}</small></p> : <p className="hp-big">—</p>}
      <p className="hp-sub">{s ? (s.owner === "amara" ? "In Amara's own health store. Nothing leaves this Mac." : "Read from the copy of NOOP's store. Nothing leaves this Mac.") : store.state === "loading" ? "Reading the health store…" : "The store fills in after Import."}</p>
      <div className="hp-chips">
        <Chip tone={owns ? "up" : "warn"}>{owns ? "Amara owns the strap" : "NOOP owns the strap"}</Chip>
        {fin(st?.lastSyncAt) && <Chip tone="quiet">Last sync {new Date(st!.lastSyncAt! * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" })} JST</Chip>}
        {fin(st?.batteryPct) && <Chip tone="quiet">Strap battery {Math.round(st!.batteryPct!)}%</Chip>}
      </div>
    </Scene>
  );
}
/** Taisun's pick: strap-only controls show, greyed out, until the takeover (instead of being hidden). */
export function StrapOnlyPreview({ children }: { children: ReactNode }) {
  return (
    <div className="hp-locked" aria-label="Strap-only controls, off until Amara owns the strap">
      <p className="hp-empty">Off until Amara owns the strap. They talk to the strap directly, so NOOP keeps them for now.</p>
      {children}
    </div>
  );
}
