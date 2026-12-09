/**
 * Prompt 33, mock-ups 03-live-neurofeedback and 03-live-header-sensors: the live screen. The header with the
 * sensor tiles and the signal chip, the live bar (what runs, the steps, the clock, Pause and End), the rings card
 * with band bars, your body this session, and the live signal. Values come from the headset as they arrive.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Wired } from "../../lib/sampleAdapters";
import type { AuxInfo, EegChannel } from "../../neuro/recordings";
import { EEG_CHANNELS, bucket } from "../../neuro/recordings";
import { SignalLanes, centered } from "../../neuro/SignalLanes";
import { laneFor } from "../../neuro/LiveSignal";
import { qualityChip, QUALITY_WINDOW_S, type SignalQuality } from "../../neuro/signalQuality";
import type { ChannelFit } from "../../neuro/training";
import { BandBars, LiveRings, NmCard, NmSeg, NmSteps, linePath, type NmStep } from "./NmParts";

const HEART = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.7 1.2 5.3 3 1.6-1.8 3.2-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z" /></svg>;
const FIT_WORD: Record<ChannelFit, string> = { good: "good", fair: "fair", poor: "poor", none: "no signal" };

/** Mock-up 03-live-header-sensors: four contact tiles, the AUX tile, heart, HRV estimate and motion, then the chip and its panel. */
export function NmSensorHeader({ fit, quality, auxOn, auxNote, heartBpm, heartNote, hrvMs, moving, device, battery }: {
  fit: Partial<Record<string, ChannelFit>>; quality: SignalQuality | null; auxOn: boolean; auxNote: string; heartBpm: number | null; heartNote: string; hrvMs: number | null; moving: boolean | null; device: string; battery: number | null;
}) {
  // The chip speaks up when feedback is paused (jaw, blink, motion): the panel opens then, and on a click.
  const [pinned, setOpen] = useState<boolean | null>(null);
  const chip = qualityChip(quality, moving);
  const jaw = !!quality?.jaw;
  const open = pinned ?? chip.tone !== "good";
  return (
    <>
      <div className="nm-sensors" role="group" aria-label="Headset sensors">
        {(["TP9", "AF7", "AF8", "TP10"] as const).map((c) => {
          const f = fit[c] ?? "none", muscle = jaw && (c === "TP9" || c === "TP10");
          return <div key={c} className="nm-sensor" data-tone={muscle ? "warn" : f === "good" ? "good" : f === "none" ? "none" : "mid"}><i aria-hidden="true" /><b>{c}</b>{muscle ? "muscle" : FIT_WORD[f]}</div>;
        })}
        <span className="nm-sensors__sep" aria-hidden="true" />
        <div className="nm-sensor nm-sensor--aux" data-on={auxOn ? "" : undefined}><i aria-hidden="true" /><b>AUX</b>{auxNote}</div>
        <span className="nm-sensors__sep" aria-hidden="true" />
        <div className="nm-sensors__body">
          <span data-testid="strip-heart"><b className="nm-num">{HEART}{heartBpm == null ? "—" : Math.round(heartBpm)}<small>bpm</small></b>{heartNote}</span>
          <span><b className="nm-num">{hrvMs == null ? "—" : Math.round(hrvMs)}<small>ms</small></b>HRV · estimate</span>
          <span><b>{moving == null ? "—" : moving ? "Moving" : "Still"}</b>motion</span>
        </div>
      </div>
      <div className="nm-sigrow">
        <span role="status" className="nm-sigwrap"><button type="button" className="nm-sigchip" data-tone={chip.tone} aria-expanded={open} onClick={() => setOpen(!open)}><i aria-hidden="true" />{chip.text}</button></span>
        <span className="nm-mute" style={{ fontSize: 14 }}>{device}{battery != null ? ` · ${Math.round(battery)}%` : ""}</span>
      </div>
      {open && (
        <div className="nm-quality" aria-label={`Signal quality, last ${QUALITY_WINDOW_S} seconds`} role="group">
          <span className="nm-k">Signal quality · last {QUALITY_WINDOW_S} s</span>
          <ul>
            <li><b>Blink</b> {quality ? `${quality.blinks} removed` : "—"}</li>
            <li data-tone={jaw ? "warn" : undefined}><b>Jaw clench</b> {quality ? `${jaw ? "1 now · " : ""}${quality.jawEvents} event${quality.jawEvents === 1 ? "" : "s"}${jaw ? ` · ${quality.jawTotal} today` : ""}` : "—"}</li>
            <li data-tone={moving ? "warn" : undefined}><b>Head motion</b> {moving == null ? "no motion sensor" : moving ? "moving" : "still"}</li>
          </ul>
          <p>{chip.detail}</p>
        </div>
      )}
    </>
  );
}

/** The live bar: Live, what runs, the steps, the clock, and Pause / End. */
export function NmLiveBar({ title, sub, steps, elapsed, total, actions, view, tone = "mint" }: { title: string; sub: string; steps: NmStep[]; elapsed: string; total: string | null; actions: ReactNode; view?: ReactNode; tone?: "mint" | "blue" }) {
  return (
    <section className="nm-card nm-livebar" data-tint={tone} aria-label="Session in progress">
      <div className="nm-livebar__what">
        <span className="nm-livebar__live" data-tone={tone}><i aria-hidden="true" />Live</span>
        <b className="nm-livebar__title">{title}</b>
        <span className="nm-mute">{sub}</span>
        {view && <div className="nm-livebar__view">{view}</div>}
      </div>
      <NmSteps steps={steps} label="Session steps" bare />
      <div className="nm-livebar__clock"><b className="nm-num">{elapsed}</b>{total && <span className="nm-mute">/ {total}</span>}</div>
      <div className="nm-livebar__act">{actions}</div>
    </section>
  );
}

/** A small running history of one live value, sampled once a second while `on`. */
export function useHistory(value: number | null, on: boolean, keep = 120): number[] {
  const [list, setList] = useState<number[]>([]);
  const last = useRef(0);
  useEffect(() => {
    if (!on) return;
    const now = Date.now();
    if (value == null || !Number.isFinite(value) || now - last.current < 1000) return;
    last.current = now;
    setList((prev) => [...prev, value].slice(-keep));
  }, [value, on, keep]);
  return list;
}

function Spark({ values, color, label }: { values: number[]; color: string; label: string }) {
  if (values.length < 2) return <span className="nm-spark nm-spark--empty" aria-hidden="true" />;
  const lo = Math.min(...values), hi = Math.max(...values);
  return <svg className="nm-spark" viewBox="0 0 200 24" preserveAspectRatio="none" role="img" aria-label={label}><path d={linePath(values, 200, 24, lo - 1, hi + 1, 3)} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" /></svg>;
}

/** Your body this session: heart (Muse PPG), HRV estimate, breathing and stillness. */
export function NmBodyCard({ heart, hrv, breathing, moving, live }: { heart: number | null; hrv: number | null; breathing: number | null; moving: boolean | null; live: boolean }) {
  const hearts = useHistory(heart, live);
  const hrvs = useHistory(hrv, live);
  const hrvStart = hrvs.length ? hrvs[0] : null;
  // Stillness: the share of the last minute's seconds with the head still (gyroscope).
  const still = useHistory(moving == null ? null : moving ? 0 : 100, live, 60);
  const stillness = still.length ? still.reduce((a, b) => a + b, 0) / still.length : null;
  return (
    <NmCard title="Your body this session" tint="blue" aside="PPG · gyro" className="nm-bodycard">
      <div className="nm-bodygrid">
        <div className="nm-tile"><span>Heart</span><b className="nm-num">{heart == null ? "—" : Math.round(heart)}<small>bpm</small></b><Spark values={hearts} color="var(--nm-blue)" label="Heart rate this session" /></div>
        <div className="nm-tile"><span>HRV · estimate</span><b className="nm-num">{hrv == null ? "—" : Math.round(hrv)}<small>ms</small></b>
          <small className="nm-delta">{hrv != null && hrvStart != null ? `${hrv - hrvStart >= 0 ? "+" : "−"}${Math.abs(Math.round(hrv - hrvStart))} vs start` : "forehead PPG"}</small></div>
        <div className="nm-tile"><span>Breathing</span><b className="nm-num">{breathing == null ? "—" : breathing.toFixed(1)}<small>/min</small></b><small className="nm-mute">{breathing == null ? "not measured live yet" : ""}</small></div>
        <div className="nm-tile"><span>Stillness</span><b className="nm-num">{stillness == null ? "—" : `${Math.round(stillness)}%`}</b>
          <span className="nm-hbar" aria-hidden="true"><span data-tone="blue" style={{ width: `${stillness ?? 0}%` }} /></span></div>
      </div>
    </NmCard>
  );
}

/** Live rings card (mock-up 03): the rings and the five band bars. */
export function NmLiveRingsCard({ bands }: { bands: Record<string, number> | null }) {
  return (
    <NmCard id="nx-rings" title="Brainwave rings" aside={<span className="nm-live" data-off={bands ? undefined : ""}><i aria-hidden="true" />{bands ? "Live" : "Waiting"}</span>} className="nm-liverings">
      <div className="nm-liverings__ring"><LiveRings bands={bands} label={bands ? "Live band power" : "Live band power: waiting for a clean second"} /></div>
      <BandBars bands={bands} />
    </NmCard>
  );
}

const LIVE_WINDOWS = [4, 10] as const;
/** Live signal · µV (mock-up 03): contact, mains filter, blinks removed, motion, 4 s / 10 s, then one lane per sensor. */
export function NmLiveSignal({ trace, aux, streaming, contact, blinks, moving, children }: {
  trace: Partial<Record<string, number[]>>; aux: Wired<AuxInfo>; streaming: boolean; contact: { good: number; of: number }; blinks: number | null; moving: boolean | null; children?: ReactNode;
}) {
  const [win, setWin] = useState<(typeof LIVE_WINDOWS)[number]>(4);
  const auxOn = aux.state !== "unwired" && aux.value.detected && (trace.AUX?.length ?? 0) > 1;
  const channels: EegChannel[] = auxOn ? [...EEG_CHANNELS, "AUX"] : [...EEG_CHANNELS];
  const n = win * 256;
  const lanes = channels.map((c) => { const all = trace[c] ?? []; const lane = laneFor(c, bucket(centered(all.slice(-n)), 900), undefined); return c === "AUX" ? { ...lane, name: "Back · occipital", color: "var(--nm-violet)" } : { ...lane, color: "var(--nm-mint)" }; });
  const any = lanes.some((l) => l.values.length > 1);
  const ticks = Array.from({ length: 5 }, (_, i) => (i === 4 ? "now" : `−${((4 - i) * win) / 4} s`));
  return (
    <section className="nm-card nm-signal rec-live" aria-labelledby="nm-signal-t">
      <div className="nm-card__head">
        <h2 id="nm-signal-t" className="nm-card__title nm-signal__title">Live signal · µV</h2>
        <div className="nm-chips nm-signal__chips">
          <span className="nm-chip" data-tone={contact.good === contact.of ? "mint" : "copper"}>Contact {contact.good}/{contact.of}</span>
          <span className="nm-chip" data-tone="mint">Mains 50 Hz filtered</span>
          {blinks != null && <span className="nm-chip" data-tone={blinks > 0 ? "copper" : "mint"}>{blinks} blink{blinks === 1 ? "" : "s"} · removed</span>}
          <span className="nm-chip" data-tone={moving ? "copper" : "mint"}>{moving == null ? "Motion —" : moving ? "Moving" : "Motion still"}</span>
          <NmSeg size="s" label="Live window" value={win} onChange={setWin} options={LIVE_WINDOWS.map((w) => ({ value: w, label: `${w} s` }))} />
        </div>
      </div>
      {any
        ? <SignalLanes lanes={lanes} ticks={ticks} height={auxOn ? 52 : 56} scaleLabel={null} caption={`last ${win} seconds`} />
        : <p className="nm-empty">{streaming ? "Acquiring…" : "The live signal appears when a session starts."}</p>}
      {children}
    </section>
  );
}
