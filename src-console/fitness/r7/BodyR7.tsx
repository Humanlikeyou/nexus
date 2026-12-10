// Round 7 · mock-up 25: Fitness › Body with four sub-tabs: Stress · Health · Heart · Breathe. Day moved to Today
// (the effort target band) and Sleep; Live, beat to beat, the HRV reading and Rhythm are one Heart tab. Same reads.
import { useEffect, useState, type ReactNode } from "react";
import { commands as bound } from "../../bindings.gen";
import type { HealthMonitor, RhythmNight_Serialize, RrRecent_Serialize, RrStatus_Serialize } from "../../bindings.gen";
import { useLiveHeartRate } from "../../hooks/useLiveHeartRate";
import { TRACE_HEIGHT, TRACE_WIDTH, traceShape } from "../../lib/heartTrace";
import type { NoopDailyMetric } from "../../types";
import { Button, More } from "../../ui";
import { HrvReadingCard } from "../HrvReading";
import { LiveControls, usePoll } from "../LiveConsole";
import { heartSource, liveView } from "../liveConsoleModel";
import type { WhoopSyncStatus } from "../noopMore";
import { LOADING, failureState, useLoad, type Load } from "../noopData";
import { BAND_WORD, hourLabel, illnessModel, monitorRows, stressModel, type IllnessView, type StressHour, type StressView } from "../noopPagesModel";
import { PanelState } from "../PanelState";
import { BreatheStudio } from "../Round3";
import { LastNight } from "../RhythmCard";
import { bandHours, catmull, rangeBar, usualBand } from "../round3Model";
import { F7Card, Grid, Legend, Line, Pill, Tile, css, fin } from "./bits";
import { StressDeep } from "./StressDeep";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const loadStress = (): Promise<Load<StressView>> => read(async () => { const m = stressModel(await bound.whoopStress(null)); if (!m) throw new Error("unreadable stress"); return m; });
const loadIllness = (): Promise<Load<IllnessView>> => read(async () => { const m = illnessModel(await bound.whoopIllness()); if (!m) throw new Error("unreadable illness"); return m; });

export type BodySection = "stress" | "health" | "heart" | "breathe";
const BAND_COLOR = { calm: "var(--accent)", some: "var(--copper)", high: "var(--tone-danger)" } as const;

// ─────────────────────────── Stress ───────────────────────────
/** Taisun 2026-12-09: "change by the minutes if data says". Every minute while the page is open: bring today's
 *  heart rate / R-R / motion over from NOOP (read-only), then re-score. The last reading stays on screen. */
export const STRESS_EVERY_MS = 60_000;
export function useLiveStress(): { load: Load<StressView>; at: number | null; retry: () => void } {
  const [state, setState] = useState<{ load: Load<StressView>; at: number | null }>({ load: LOADING, at: null });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    let busy = false;
    const run = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        await bound.whoopTodayTail().catch(() => 0);
        const l = await loadStress();
        if (alive) setState((cur) => (l.state === "live" || cur.load.state !== "live" ? { load: l, at: Date.now() } : cur));
      } finally { busy = false; }
    };
    void run();
    const t = window.setInterval(() => void run(), STRESS_EVERY_MS);
    const onVis = () => void run();
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [nonce]);
  return { ...state, retry: () => setNonce((n) => n + 1) };
}
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

export function StressR7({ onBreathe }: { onBreathe: () => void }) {
  const { load, at, retry } = useLiveStress();
  const s = live(load);
  const now = s ? [...s.timeline].reverse().find((p) => p.level != null && p.startTs != null) ?? null : null;
  const counts = s ? bandHours(s.hours) : null;
  const level = s?.dayMean ?? null;
  const word = level == null ? null : BAND_WORD[level >= 2 ? "high" : level >= 1 ? "some" : "calm"];
  const hours = s ? s.hours.filter((h) => h.level != null) : [];
  return (
    <>
      <F7Card tone="copper" hero label="Stress today">
        <div className="f7-split">
          <div className="f7-col">
            <span className="f7-eyebrow" data-tone="copper">Stress today</span>
            <p className="f7-hug">{level != null ? <>{level.toFixed(1)}<small>/ 3</small></> : "—"}</p>
            <p className="f7-k">{!s ? (load.state === "loading" ? "Reading today's stress…" : "Stress shows once today has a few hours of heart data.") : `${word ?? "No reading"} on average across ${s.covered} hour${s.covered === 1 ? "" : "s"}${s.peak?.level != null ? `; highest at ${hourLabel(s.peak.hour)}` : ""}.`}</p>
            {s && <div className="f7-row f7-row--tight">
              {s.highMin > 0 && <Pill tone="copper">{Math.round(s.highMin)} min high</Pill>}
              {s.maskedHours > 0 && <Pill tone="off">{s.maskedHours}h of exercise left out</Pill>}
              <span className="f7-pill">{s.sustained ? "Stayed high" : "Not sustained"}</span>
              {s.hrOnly && <span className="f7-pill">Heart rate only</span>}
              {at != null && <span className="f7-pill" aria-live="polite">Updated {clock(at)} · every minute</span>}
            </div>}
            {counts && <div className="f7-tiles">
              {now && <Tile k={`Latest · ${clock(now.startTs! * 1000)}`} v={now.level!.toFixed(1)} note={`${BAND_WORD[now.band!]}${now.meanHr != null ? ` · ${Math.round(now.meanHr)} bpm` : ""}`} />}
              <Tile k="Calm" v={`${counts.calm}h`} /><Tile k="Some" v={`${counts.some}h`} /><Tile k="High" v={`${counts.high}h`} />
            </div>}
          </div>
          <StressCurve s={s} />
        </div>
      </F7Card>
      <Grid>
        <F7Card title="Hour by hour" span={8} note={s ? "Level · hour · heart rate" : undefined}>
          {!s ? <PanelState load={load} what="stress readings" emptyHint="Stress fills in from your daytime heart rate." onRetry={retry} /> : hours.length === 0 ? <p className="f7-k">No scored hours yet today.</p> : (
            <ol className="f7-heat" aria-label="Stress by hour">
              {hours.map((h) => (
                <li key={h.hour}>
                  <div role="img" aria-label={`${hourLabel(h.hour)}: ${BAND_WORD[h.band!]}, ${h.level!.toFixed(1)} of 3${h.meanHr != null ? `, ${Math.round(h.meanHr)} bpm` : ""}`}>
                    <i style={css({ "--c": BAND_COLOR[h.band!], "--o": (0.35 + (h.level! / 3) * 0.65).toFixed(2) })} />
                    <b>{h.level!.toFixed(1)}</b><span className="f7-s">{hourLabel(h.hour)}</span><span className="f7-s">{h.meanHr != null ? Math.round(h.meanHr) : "—"}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </F7Card>
        <F7Card title="Downshift" span={4} tone="glow">
          <div className="f7-row" style={{ flexWrap: "nowrap" }}><span className="f7-orb-cta" aria-hidden="true" /><span className="f7-col" style={{ gap: 3 }}><b className="f7-h3">A few slow breaths</b><span className="f7-s">Relax 4-6 lengthens the exhale. Two minutes is enough to notice.</span></span></div>
          <Button variant="primary" onClick={onBreathe} className="f7-btn">Open Breathe</Button>
        </F7Card>
      </Grid>
      {s && <StressDeep s={s} />}
    </>
  );
}

function StressCurve({ s }: { s: StressView | null }) {
  const W = 420; const H = 160;
  // Half-hour steps when the helper sends them (finer, moves within the hour); else whole hours. `at` is hours.
  const fine = (s?.timeline ?? []).filter((h) => h.startTs != null);
  const src = fine.length >= 2 ? fine : (s?.hours ?? []);
  const atH = (h: StressHour) => (h.startTs != null && fine.length >= 2 ? h.hour + (new Date(h.startTs * 1000).getUTCMinutes() / 60) : h.hour);
  const pts = src.filter((h) => h.level != null);
  if (!s || pts.length < 2) return <p className="f7-k">The curve fills in as the day&apos;s hours are scored.</p>;
  const a = atH(pts[0]); const b = atH(pts[pts.length - 1]);
  const x = (h: number) => ((h - a) / Math.max(0.5, b - a)) * W; const y = (l: number) => H - 10 - (l / 3) * (H - 24);
  const hrs = src.filter((h) => fin(h.meanHr) && atH(h) >= a && atH(h) <= b);
  const lo = hrs.length ? Math.min(...hrs.map((h) => h.meanHr!)) : 0; const hi = hrs.length ? Math.max(...hrs.map((h) => h.meanHr!)) : 1;
  const yh = (v: number) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 24);
  const line = catmull(pts.map((h) => [x(atH(h)), y(h.level!)]));
  const area = `${line} L${x(b).toFixed(1)},${H} L${x(a).toFixed(1)},${H} Z`;
  const peakPt = pts.reduce((m, h) => (h.level! > m.level! ? h : m), pts[0]);
  const peak = s.peak?.level != null ? { at: atH(peakPt), level: peakPt.level! } : null;
  const lab = (h: number) => { const m = Math.round(h * 60); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
  const ticks = [a, a + (b - a) / 4, a + (b - a) / 2, a + (3 * (b - a)) / 4, b];
  return (
    <div className="f7-col f7-curve">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Stress curve through the day: ${pts.map((h) => `${lab(atH(h))} ${h.level!.toFixed(1)}`).join(", ")}`}>
        <defs>
          <linearGradient id="f7-stress-fill" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="var(--accent)" /><stop offset=".5" stopColor="var(--copper)" /><stop offset="1" stopColor="var(--tone-danger)" /></linearGradient>
        </defs>
        {[1, 2].map((l) => <line key={l} x1={0} x2={W} y1={y(l)} y2={y(l)} stroke="currentColor" strokeOpacity={0.08} />)}
        <path d={area} fill="url(#f7-stress-fill)" fillOpacity={0.16} />
        {hrs.length > 1 && <path d={catmull(hrs.map((h) => [x(atH(h)), yh(h.meanHr!)]))} fill="none" stroke="var(--tone-danger)" strokeOpacity={0.7} strokeDasharray="5 6" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
        <path d={line} fill="none" stroke="url(#f7-stress-fill)" strokeWidth={3} vectorEffect="non-scaling-stroke" />
        {peak && <circle cx={x(peak.at)} cy={y(peak.level)} r={5} fill="var(--tone-danger)" />}
      </svg>
      <div className="f7-axis" aria-hidden="true">{ticks.map((h, i) => <span key={i}>{lab(h)}</span>)}</div>
      <Legend items={[{ label: "Stress 0–3", color: "var(--copper)" }, ...(hrs.length > 1 ? [{ label: `Heart rate, dashed · ${Math.round(lo)}–${Math.round(hi)} bpm`, color: "var(--tone-danger)" }] : [])]} />
    </div>
  );
}

// ─────────────────────────── Health ───────────────────────────
const VITALS: Array<{ k: string; label: string; unit: string; digits: number; pick: (d: NoopDailyMetric) => number | null; sub: string }> = [
  { k: "rhr", label: "Resting HR", unit: "bpm", digits: 0, pick: (d) => d.restingHr, sub: "Overnight" },
  { k: "hrv", label: "HRV", unit: "ms", digits: 0, pick: (d) => d.avgHrv, sub: "Overnight RMSSD" },
  { k: "resp", label: "Respiratory", unit: "br/min", digits: 1, pick: (d) => d.respRateBpm, sub: "Breaths a minute" },
  { k: "spo2", label: "Blood oxygen", unit: "%", digits: 1, pick: (d) => d.spo2Pct, sub: "SpO₂" },
  { k: "skin", label: "Skin temp", unit: "°C", digits: 1, pick: (d) => d.skinTempDevC, sub: "vs your baseline" },
];

export function HealthR7({ days }: { days: readonly NoopDailyMetric[] }) {
  const [load, retry] = useLoad(() => read(() => bound.whoopHealthMonitor(), (m: HealthMonitor) => monitorRows(m).every((r) => r.latest == null)), "r3-monitor");
  const [ill, retryIll] = useLoad(loadIllness, "illness");
  const rows = monitorRows(live(load));
  const row = (k: string) => rows.find((r) => r.key === k);
  const age = row("fitnessAge");
  const vitals = VITALS.map((v) => {
    const series = days.map(v.pick).filter(fin);
    const latest = [...days].reverse().map(v.pick).find(fin) ?? null;
    // Skin temp is a change vs baseline; show the wrist reading itself (°C) big, the change under it.
    const abs = v.k === "skin" ? [...days].reverse().map((d) => d.skinTempC).find(fin) ?? null : null;
    return { ...v, series, latest, abs, band: usualBand(series.slice(-30)) };
  }).filter((v) => v.latest != null);
  const out = vitals.filter((v) => v.band && v.latest != null && (v.latest < v.band[0] || v.latest > v.band[1])).length;
  const i = live(ill);
  const small = (k: string) => {
    const r = row(k);
    if (!r) return null;
    const delta = r.latest != null && r.first != null && r.values.length > 1 ? r.latest - r.first : null;
    const spark = k === "vo2max" || k === "bodyAge";
    return (
      <Tile key={k} k={r.key === "vo2max" ? "VO₂max" : r.label} v={r.latest == null ? "—" : r.latest.toFixed(r.digits)} unit={r.latest != null ? r.unit : undefined}
        note={spark ? undefined : r.latest == null ? "Not enough data yet" : delta == null ? r.day ?? "" : `${delta > 0 ? "▲" : delta < 0 ? "▼" : "≈"} ${Math.abs(delta).toFixed(r.digits)} since ${r.values.length} readings ago`}
        noteTone={delta != null && delta > 0 ? "up" : undefined}>
        {spark && r.values.length > 1 && <Line values={r.values.slice(-30)} color="var(--accent)" h={26} fill={false} label={`${r.label}, last ${Math.min(30, r.values.length)} readings`} />}
      </Tile>
    );
  };
  return (
    <Grid>
      <F7Card tone="glow" hero span={5} label="Fitness age">
        <span className="f7-eyebrow" data-tone="mint">Fitness age</span>
        <p className="f7-hug">{age?.latest != null ? <>{age.latest.toFixed(1)}<small>yrs</small></> : "—"}</p>
        <p className="f7-k">{age?.latest != null ? (age.first != null && age.values.length > 1 ? `${age.latest <= age.first ? "Down" : "Up"} ${Math.abs(age.latest - age.first).toFixed(1)} over the last ${age.values.length} readings.` : "Fitness age from NOOP's engine.") : load.state === "loading" ? "Reading NOOP's health monitor…" : "Fitness age appears after NOOP's scoring has run over your history."}</p>
        {vitals.length > 0 && <div className="f7-row"><Pill tone={out ? "copper" : "mint"}>{out ? `${out} of ${vitals.length} vitals outside your usual` : `All ${vitals.length} vitals in your usual range`}</Pill></div>}
        {rows.length > 0 ? <div className="f7-tiles" style={css({ "--n": 2 })}>{["vo2max", "bodyAge", "vitality", "sleepPerformance"].map(small)}</div>
          : <PanelState load={load} what="long-term scores" emptyHint="These appear after NOOP's scoring has run over your history." onRetry={retry} />}
      </F7Card>
      <F7Card title="Vitals" span={7} note="Today against your usual (middle half of 30 days)">
        {vitals.length === 0 ? <p className="f7-k">Vitals appear after the first scored night.</p> : vitals.map((v) => {
          const bar = v.band ? rangeBar(v.latest!, v.band, v.series.slice(-30)) : null;
          const shown = `${v.k === "skin" && v.latest! > 0 ? "+" : ""}${v.latest!.toFixed(v.digits)}`;
          return (
            <div className="f7-vrow" key={v.k}>
              <span className="f7-col" style={{ gap: 0 }}><b className="f7-h3" style={{ fontSize: "var(--text-title2)" }}>{v.label}</b><span className="f7-s">{v.abs != null ? `${shown} ${v.unit} ${v.sub}` : v.sub}</span></span>
              <b>{v.abs != null ? v.abs.toFixed(1) : shown} <small>{v.unit}</small></b>
              {bar ? <div className="f7-range" role="img" style={css({ "--a": bar.a, "--b": bar.b, "--x": bar.x })} data-off={bar.above || bar.below || undefined}
                aria-label={`${v.label} ${shown} ${v.unit}; usual ${v.band![0].toFixed(v.digits)} to ${v.band![1].toFixed(v.digits)}${bar.above ? ", above usual" : bar.below ? ", below usual" : ", within usual"}`}><span /><i /></div>
                : <span className="f7-s">Usual range after 5 nights</span>}
              <Line values={v.series.slice(-30)} color="var(--accent)" h={28} fill={false} dot />
            </div>
          );
        })}
        <div className="f7-take" style={{ borderLeftColor: "var(--accent)", background: "color-mix(in srgb, var(--accent) 7%, transparent)" }}>
          {!i ? <PanelState load={ill} what="illness watch" emptyHint="It needs a couple of weeks of nights to learn your normal." onRetry={retryIll} /> : <>
            <div className="f7-hd"><b className="f7-h3" style={{ color: i.tone === "success" ? "var(--tone-accent-text)" : "var(--copper-text)" }}>● Illness watch: {i.levelWord.toLowerCase()}</b></div>
            {i.learning ? <span className="f7-k">Learning your normal: {i.days} {i.days === 1 ? "night" : "nights"} so far.</span>
              : <span className="f7-k" style={{ color: "var(--label)" }}>{i.copy ?? "Your resting heart rate, HRV, breathing and skin temperature are in your usual range."}</span>}
            {!i.learning && i.signals.length > 0 && <More label="Signals that moved"><ul className="f7-legend">{i.signals.map((x) => <li key={x}>{x}</li>)}</ul></More>}
          </>}
        </div>
      </F7Card>
    </Grid>
  );
}

// ─────────────────────────── Heart ───────────────────────────
export function HeartR7({ onOpenHealthData, now }: { onOpenHealthData?: () => void; now?: () => number }) {
  const heart = useLiveHeartRate();
  const sync = usePoll<WhoopSyncStatus>(() => bound.whoopSyncStatus());
  const rrStatus = usePoll<RrStatus_Serialize>(() => bound.noopRrStatus());
  const rrRecent = usePoll<RrRecent_Serialize>(() => bound.noopRrRecent(5));
  const nowFn = now ?? (() => Date.now() / 1000);
  const v = liveView({ heart, sync, rrStatus, rrRecent, now: nowFn() });
  const shape = heart ? traceShape(heart.samples, heart.at) : null;
  const [nightLoad, nightRetry] = useLoad(() => read(() => bound.noopRhythmNight()), "rr-night");
  const night: RhythmNight_Serialize | null = live(nightLoad);
  const nightReady = night != null && night.state !== "no_store" && night.state !== "no_night";
  const t = v.tacho;
  return (
    <>
      {v.owner && <p className="f7-quiet" role="note"><Pill tone="copper">NOOP owns the strap</Pill>Live streaming and session controls stay off until Amara owns the strap. Everything here is read from the health store.</p>}
      {sync?.amaraOwns && <LiveControls initial={sync} now={nowFn} />}
      <Grid>
        <F7Card title="Heart rate" span={8} note={v.live ? <Pill>{v.heartLine}</Pill> : v.heartLine}>
          {v.live ? <>
            <div className="f7-livehr">
              <p className="f7-big" aria-label={`${v.bpm} beats per minute, live`} style={{ flex: "none" }}>{v.bpm} <small>bpm</small></p>
              {shape?.dot && <svg viewBox={`0 0 ${TRACE_WIDTH} ${TRACE_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`Heart rate over the last ${heart?.samples.length ?? 0} seconds`}>
                {shape.paths.map((d) => <path key={d} d={d} />)}<circle cx={shape.dot.x} cy={shape.dot.y} r="2.5" fill="var(--copper)" />
              </svg>}
            </div>
            <span className="f7-s">{heartSource(sync)}</span>
          </> : <>
            <p className="f7-big" style={{ color: "var(--label-secondary)" }}>— <small>bpm</small></p>
            <p className="f7-k">No live reading. Live heart rate shows here while the strap is streaming; a reading older than two minutes isn&apos;t shown as live.</p>
          </>}
        </F7Card>
        <F7Card title="Strap" span={4} note="WHOOP 4.0">
          <div className="f7-tiles" style={css({ "--n": 2 })}><Tile k="Battery" v={v.battery} /><Tile k="Last sync" v={v.lastSync.split(" · ")[0]} note={v.lastSync.split(" · ")[1]} /></div>
          <span className="f7-s">{v.connection}</span>
          {onOpenHealthData ? <button type="button" className="f7-lnk" onClick={onOpenHealthData}>Pairing and sync in Settings › Health data ›</button> : <span className="f7-s">Pairing and sync settings live in Settings › Health data.</span>}
        </F7Card>
        <F7Card title="Beat to beat" span={8} note={`Newest beat ${v.newestBeat}${rrStatus ? ` · source ${rrStatus.source}` : ""}`}>
          <div className="f7-row" style={{ gap: "var(--space-8)" }}>
            <span className="f7-col" style={{ gap: 0 }}><b className="f7-mid">{v.rmssd}</b><span className="f7-s">RMSSD, newest 5 min</span></span>
            <span className="f7-col" style={{ gap: 0 }}><b className="f7-mid">{v.beats24h}</b><span className="f7-s">Beats in the last 24 h</span></span>
            {t && <span className="f7-col" style={{ gap: 0 }}><b className="f7-mid">{t.lo}–{t.hi} <small>ms</small></b><span className="f7-s">Interval range</span></span>}
          </div>
          {t ? <div className="f7-tacho"><svg viewBox="0 0 100 55" preserveAspectRatio="none" role="img" aria-label={`Beat-to-beat intervals, ${t.n} beats over ${t.minutes} minutes, ${t.lo} to ${t.hi} ms, about ${t.bpm} bpm`}><polyline points={t.points} /></svg></div>
            : <p className="f7-k">No beats to draw yet: the newest five minutes hold fewer than two clean intervals.</p>}
          <span className="f7-s">Each point is one heartbeat interval, the newest five minutes the store holds. Suspect timestamps and implausible intervals are left out; beats arrive when the strap syncs, so this trails live heart rate.</span>
        </F7Card>
        <div className="f7-host" style={css({ "--span": 4 })}>
          <HrvReadingCard className="f7-hrv">
            <div className="f7-hd"><span className="f7-s">Last night&apos;s rhythm</span><span className="f7-s">{!night ? (nightLoad.state === "loading" ? "Reading…" : "Not available") : night.state === "no_store" ? "The health store can't be read right now" : night.state === "no_night" ? "No main sleep (3 h+) in 2 weeks yet" : "Below"}</span></div>
          </HrvReadingCard>
        </div>
      </Grid>
      {nightReady && <F7Card title="Rhythm · last night" note={<Pill tone="off">Experimental</Pill>}>
        <LastNight load={nightLoad} night={night} onRetry={nightRetry} />
      </F7Card>}
      <More label="How the rhythm is measured">
        <p className="f7-s">During quiet, still, resting windows of the last main sleep, Amara looks at the timing between your heartbeats (R-R intervals) and draws their Poincaré scatter, using NOOP&apos;s method. Each 5-minute window needs at least 60 intervals, a still wrist and a resting rate of 40–110 bpm. Movement and noisy windows are skipped, not shown. These are transparent, published descriptive statistics: a picture of your timing, never a clinical measurement.</p>
      </More>
      <p className="f7-s">Experimental wellness view: not a diagnosis, not an ECG and not a medical device. It cannot detect any heart condition. If you feel unwell or are worried, contact a qualified professional; in an emergency, your local emergency service. Everything is computed on this Mac.</p>
    </>
  );
}

// ─────────────────────────── Breathe ───────────────────────────
export function BreatheR7({ initialMode }: { initialMode?: "resonance" } = {}) {
  return <div className="f7-breathe"><BreatheStudio initialMode={initialMode} /></div>;
}

export function BodyR7({ section, breatheMode, days, onBreathe, onOpenHealthData, frame, statement, detail, right }: {
  section: BodySection; /** Opens Breathe in Resonance (Neuro › Biofeedback › Retest). */ breatheMode?: "resonance"; days: readonly NoopDailyMetric[]; onBreathe: () => void; onOpenHealthData?: () => void;
  frame: { header: (statement: ReactNode, detail: ReactNode) => ReactNode; nav: (right?: ReactNode) => ReactNode }; statement: ReactNode; detail: ReactNode; right: ReactNode;
}) {
  return (
    <>
      {frame.header(statement, detail)}
      {frame.nav(right)}
      {section === "stress" && <StressR7 onBreathe={onBreathe} />}
      {section === "health" && <HealthR7 days={days} />}
      {section === "heart" && <HeartR7 onOpenHealthData={onOpenHealthData} />}
      {section === "breathe" && <BreatheR7 initialMode={breatheMode} />}
    </>
  );
}
