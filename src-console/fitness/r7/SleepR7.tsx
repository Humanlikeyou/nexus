// Round 7 · mock-up 23: Fitness › Sleep. Last night is one hero (duration, need, debt, the stages with heart rate
// and the time in each stage); the body clock and hours against need; bedtime to wake; naps and lucid dreaming.
// The night picker and Add a nap sit in the tab row. Same reads as Rounds 2–4.
import { Moon, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { commands as bound } from "../../bindings.gen";
import type { LucidJournal, SleepDebtReport_Serialize, SleepWindow, WhoopSyncStatus_Serialize } from "../../bindings.gen";
import { friendlyError } from "../../lib/friendlyError";
import { formatMinutes } from "../../lib/format";
import type { NoopDailyMetric, NoopHealthSnapshot } from "../../types";
import { Button, Meter, More, Sheet, Toggle } from "../../ui";
import { clockShiftMin } from "../dayModel";
import { DetectedSleeps } from "./DetectedSleeps";
import { asJournal, checkInLead, LUCID_SETTINGS, settingValue, tallyLines, trainingStep } from "../lucidModel";
import { NapForm } from "../MorePages";
import { failureState, loadHypnogram, useLoad, type Load } from "../noopData";
import { debtForNight, debtModel, loadLucid } from "../noopMore";
import { sleepExtrasModel, type SleepExtras } from "../noopPagesModel";
import { PanelState } from "../PanelState";
import { bodyClockSecs } from "../Round3";
import { dialAngle, dialArc, dialPoint } from "../round3Model";
import { hrOverlay, consistencyModel, AXIS_MIN } from "../sleepRound2";
import { useHrOver } from "../SleepRound2Cards";
import { STAGE_LABEL, hypnogramModel, nightOptions } from "../sleepDetailModel";
import { F7Card, Grid, Legend, Line, Pill, Ring, Tile, css, fin, hm } from "./bits";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
const loadExtras = () => read(async () => sleepExtrasModel(await bound.whoopSleepExtras()), (x: SleepExtras | null) => x == null);
const shortDay = (day: string) => new Date(`${day}T00:00:00+09:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" });
const pickDay = (day: string) => new Date(`${day}T12:00:00+09:00`);
const nightLabel = (day: string) => { const d = pickDay(day); const prev = new Date(d.getTime() - 864e5); const w = (x: Date) => x.toLocaleDateString("en-US", { weekday: "short", timeZone: "Asia/Tokyo" }); return `${w(prev)} → ${w(d)}, ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" })}`; };
const pct01 = (v: number | null | undefined) => (fin(v) ? (v <= 1 ? v * 100 : v) : null);
const STAGE_COLOR = { deep: "var(--data-sleep-deep)", rem: "var(--data-sleep)", light: "var(--data-sleep-light)", awake: "var(--data-sleep-awake)" } as const;
const ROW_H = 27;
const ROWS = ["awake", "rem", "light", "deep"] as const;

export function SleepR7({ health, days, frame }: { health: NoopHealthSnapshot; days: readonly NoopDailyMetric[]; frame: { header: (statement: ReactNode, detail: ReactNode) => ReactNode; nav: (right?: ReactNode) => ReactNode } }) {
  const nights = useMemo(() => nightOptions(days, 14), [days]);
  const [picked, setPicked] = useState<string>("");
  const [napSheet, setNapSheet] = useState(false);
  const [napKey, setNapKey] = useState(0);
  const latest = health.latestNight ?? health.latestSleep;
  const day = picked && nights.some((n) => n.day === picked) ? picked : "";
  const shownDay = day || latest?.day || nights[0]?.day || "";
  const idx = nights.findIndex((n) => n.day === shownDay);
  const [hypLoad, retryHyp] = useLoad(() => loadHypnogram(day || undefined), `hypno-${day}`);
  const hyp = live(hypLoad);
  const model = hyp ? hypnogramModel(hyp) : null;
  const hrPts = useHrOver(hypLoad.state === "live" && model ? model.startSec : null, hypLoad.state === "live" && model ? model.endSec : null);
  const hr = model && hrPts ? hrOverlay(hrPts, model.startSec, model.endSec, ROW_H * 4) : null;
  const [debtLoad] = useLoad(() => read(() => bound.whoopSleepDebt(), (r: SleepDebtReport_Serialize) => !r?.ok), "r4-debt");
  const debt = live(debtLoad);
  const row = days.find((d) => d.day === shownDay) ?? null;
  const isLatest = !day || day === latest?.day;
  // Taisun 2026-12-09: an earlier night shows that night's debt from NOOP's ledger (debtSeries), not today's.
  const dayDebtMin = debt ? debtForNight(debt, shownDay, isLatest) : null;
  const dm = debt ? debtModel(dayDebtMin == null ? debt : { ...debt, debtMin: dayDebtMin }) : null;
  const debtKnown = dm != null && dayDebtMin != null;
  const debtWhen = isLatest ? (debt ? `over ${debt.nights.length} nights` : "") : `as of ${shortDay(shownDay)}`;
  const dur = isLatest ? (latest?.durationMin ?? health.today?.totalSleepMin ?? row?.totalSleepMin ?? null) : row?.totalSleepMin ?? null;
  const need = dm && dm.needMin > 0 ? dm.needMin : null;
  const pctNeed = dur != null && need ? Math.round((dur / need) * 100) : null;
  const eff = pct01(isLatest ? latest?.efficiency ?? row?.efficiency : row?.efficiency);
  const rhr = isLatest ? latest?.restingHr ?? row?.restingHr : row?.restingHr;
  const hrv = isLatest ? latest?.avgHrv ?? row?.avgHrv : row?.avgHrv;
  const usual = (() => { const xs = days.filter((d) => d.day < shownDay).map((d) => d.totalSleepMin).filter(fin).slice(-28); return xs.length >= 7 ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })();
  const avg7 = (() => { const xs = days.filter((d) => d.day <= shownDay).map((d) => d.totalSleepMin).filter(fin).slice(-7); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })();
  const statement = dur != null ? `${formatMinutes(dur)} asleep` : "No sleep record yet";
  const detail = <>{pctNeed != null && <Pill tone="violet">{pctNeed}% of need</Pill>}<span>{[pctNeed != null ? "" : null, debtKnown && debt && debt.nights.length ? `${dm.debtLabel === "None" ? "on target" : `${dm.debtLabel} behind`} ${debtWhen}` : null, usual != null ? `usual ${formatMinutes(usual)}` : null].filter((x) => x !== null && x !== "").join(" · ").replace(/^/, pctNeed != null ? "· " : "")}</span></>;
  const right = (
    <div className="f7-right">
      <span className="f7-k">Night</span>
      <div className="f7-row f7-row--tight" role="group" aria-label="Night to show">
        <Button className="f7-btn" size="small" variant="secondary" disabled={idx < 0 || idx >= nights.length - 1} aria-label="Earlier night" onClick={() => setPicked(nights[idx + 1].day)}>‹</Button>
        <span className="f7-pill" aria-live="polite">{shownDay ? nightLabel(shownDay) : "Latest night"}</span>
        <Button className="f7-btn" size="small" variant="secondary" disabled={idx <= 0} aria-label="Later night" onClick={() => setPicked(idx - 1 === 0 ? "" : nights[idx - 1].day)}>›</Button>
      </div>
      <Button className="f7-btn" size="small" variant="secondary" icon={Plus} onClick={() => setNapSheet(true)}>Add a nap</Button>
      <Sheet open={napSheet} title="Add a nap" onClose={() => setNapSheet(false)}>
        <NapForm onCancel={() => setNapSheet(false)} onDone={() => { setNapSheet(false); setNapKey((k) => k + 1); }} />
      </Sheet>
    </div>
  );
  const order = ["deep", "rem", "light", "awake"] as const;
  return (
    <>
      {frame.header(statement, detail)}
      {frame.nav(right)}
      <F7Card tone="violet" hero label="Last night's sleep">
        <div className="f7-sleephero">
          <div className="f7-col">
            <span className="f7-eyebrow" data-tone="violet">{isLatest ? "Last night" : shortDay(shownDay)}</span>
            <p className="f7-hug" aria-label={dur != null ? `Slept ${formatMinutes(dur)}` : "No sleep record"}>{dur != null ? <>{Math.floor(dur / 60)}<small>h</small> {String(Math.round(dur % 60)).padStart(2, "0")}<small>m</small></> : "—"}</p>
            <p className="f7-k">{model ? `${model.bed} → ${model.wake} JST · ${model.awakenings} ${model.awakenings === 1 ? "awakening" : "awakenings"}${hr ? ` · heart rate ${hr.lo}–${hr.hi} bpm, average ${hr.avg}` : ""}` : "The night shows here once the sleep record closes."}</p>
            <div className="f7-row f7-row--tight">
              {eff != null && <Pill tone={eff >= 85 ? "mint" : "copper"}>Efficiency {Math.round(eff)}%</Pill>}
              {dm?.consistencyPct != null && <Pill tone="violet">Consistency {dm.consistencyPct}%</Pill>}
              {fin(rhr) && <Pill tone="copper">Resting HR {Math.round(rhr)} bpm</Pill>}
              {fin(hrv) && <span className="f7-pill">HRV {Math.round(hrv)} ms</span>}
            </div>
          </div>
          <div className="f7-row" style={{ gap: "var(--space-5)" }}>
            <Ring value={dur != null && need ? dur / need : null} color="var(--data-sleep)" size={160} stroke={14} label={pctNeed != null ? `Slept ${pctNeed}% of a ${formatMinutes(need!)} need` : "Sleep need appears after a few nights"}>
              <span className="f7-mid">{pctNeed != null ? <>{pctNeed}<small>%</small></> : "—"}</span><span className="f7-s">{need ? `of ${hm(need)} need` : "need after a few nights"}</span>
            </Ring>
            <div className="f7-col">
              <Tile k="Sleep debt" v={debtKnown ? dm.debtLabel : "—"} note={!debt ? "After a few nights" : !debtKnown ? "No ledger entry for this night" : isLatest ? `${debt.nights.length} nights, NOOP's method` : `As of ${shortDay(shownDay)}, NOOP's method`} />
              <Tile k="7-night average" v={avg7 != null ? hm(avg7) : "—"} note={usual != null ? `usual ${hm(usual)}` : "usual after 7 nights"} />
            </div>
          </div>
        </div>
        {!model ? <PanelState load={hypLoad.state === "live" || hypLoad.state === "sample" ? { state: "empty" } : hypLoad} what="sleep stages" emptyHint="Stage timing appears once the night's stages are scored." onRetry={retryHyp} /> : <>
          <div className="f7-hyp">
            <div className="f7-hyp__rows" aria-hidden="true">{ROWS.map((s) => <span key={s}>{STAGE_LABEL[s]}</span>)}</div>
            <svg viewBox={`0 0 100 ${ROW_H * 4}`} preserveAspectRatio="none" role="img" aria-label={hr ? `${model.summary} Heart rate ${hr.lo} to ${hr.hi} bpm, average ${hr.avg}.` : model.summary}>
              {model.blocks.map((b, i) => <rect key={i} data-stage={b.stage} x={b.x} width={Math.max(b.w - 0.3, 0.25)} y={ROWS.indexOf(b.stage as (typeof ROWS)[number]) * ROW_H + 2} height={ROW_H - 4} rx={0.8} />)}
              {hr && <polyline points={hr.points} />}
            </svg>
            <span />
            <div className="f7-axis" aria-hidden="true">{axisTicks(model.startSec, model.endSec).map((t) => <span key={t}>{t}</span>)}</div>
          </div>
          <div className="f7-stack" role="img" aria-label={`Time in each sleep stage: ${order.map((k) => `${STAGE_LABEL[k]} ${formatMinutes(model.minutes[k])}`).join(", ")}`}>
            {order.map((k) => model.minutes[k] > 0 && <i key={k} style={css({ "--f": model.minutes[k], "--c": STAGE_COLOR[k] })} />)}
          </div>
          <div className="f7-hd f7-hd--c">
            <Legend items={[...order.map((k) => ({ label: STAGE_LABEL[k], color: STAGE_COLOR[k], value: `${formatMinutes(model.minutes[k])} · ${Math.round(model.pct[k])}%` })), ...(hr ? [{ label: "Heart rate", color: "var(--copper)" }] : [])]} />
            <span className="f7-row f7-row--tight"><span className="f7-s">{hypLoad.state === "sample" ? "Sample stages." : "Stages estimated by NOOP from the strap's data, not WHOOP's own staging."}</span></span>
          </div>
          <More label="Stages as text">
            <ol className="fx-timeline">{model.blocks.map((b, i) => <li key={i}>{b.start} to {b.end}: {STAGE_LABEL[b.stage]}, {formatMinutes(b.minutes)}</li>)}</ol>
          </More>
        </>}
      </F7Card>

      <Grid>
        <BodyClock />
        <HoursAgainstNeed debt={debt} key={`need-${napKey}`} />
      </Grid>
      <Consistency />
      <Grid><DetectedSleeps day={shownDay} onChanged={() => setNapKey((n) => n + 1)} /></Grid>
      <Grid>
        <Naps key={`naps-${napKey}`} onAdd={() => setNapSheet(true)} />
        <Lucid />
      </Grid>
    </>
  );
}

function axisTicks(a: number, b: number): string[] {
  const c = (t: number) => new Date(t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
  return [0, 0.25, 0.5, 0.75, 1].map((f) => c(a + (b - a) * f));
}

function BodyClock() {
  const [extras] = useLoad(() => read(() => bound.whoopSleepExtras(), (v) => bodyClockSecs(v) == null), "r3-extras");
  const c = extras.state === "live" ? bodyClockSecs(extras.value) : null;
  const clock = (sec: number | null) => { if (sec == null) return "—"; const s = ((Math.round(sec) % 86400) + 86400) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`; };
  const shift = c && c.midsleepSec != null && c.habitualMidsleepSec != null ? clockShiftMin(c.midsleepSec, c.habitualMidsleepSec) : null;
  const cx = 72, cy = 72, r = 56;
  return (
    <F7Card title="Body clock" span={5} note="Asia/Tokyo">
      {!c ? <p className="f7-k">{extras.state === "loading" ? "Reading your sleep times…" : "Your body clock appears after a few nights with bed and wake times."}</p> : <>
        <div className="f7-clock">
          <svg viewBox="0 0 144 144" role="img" aria-label={`Bedtime ${clock(c.bedtimeSec)}, wake ${clock(c.wakeSec)}${c.midsleepSec != null ? `, mid-sleep ${clock(c.midsleepSec)}` : ""}${c.habitualMidsleepSec != null ? `, usual mid-sleep ${clock(c.habitualMidsleepSec)}` : ""}`}>
            <circle className="f7-clock__face" cx={cx} cy={cy} r={68} />
            <path className="f7-clock__arc" d={dialArc(cx, cy, r, dialAngle(c.bedtimeSec!), dialAngle(c.wakeSec!))} />
            {c.habitualMidsleepSec != null && (() => { const [x0, y0] = dialPoint(cx, cy, r - 10, dialAngle(c.habitualMidsleepSec)); const [x1, y1] = dialPoint(cx, cy, r + 10, dialAngle(c.habitualMidsleepSec)); return <line className="f7-clock__usual" x1={x0} y1={y0} x2={x1} y2={y1} />; })()}
            <text className="f7-clock__read" x={cx} y={cy + 4} textAnchor="middle">{clock(c.midsleepSec)}</text>
            <text x={cx} y={cy + 21} textAnchor="middle">mid-sleep</text>
          </svg>
          <div className="f7-tiles" style={css({ "--n": 2, flex: 1 })}>
            <Tile k="Bedtime" v={clock(c.bedtimeSec)} />
            <Tile k="Wake" v={clock(c.wakeSec)} />
            <Tile k="Mid-sleep" v={clock(c.midsleepSec)} />
            <Tile k="Usual mid-sleep" v={<span style={{ color: "var(--copper-text)" }}>{clock(c.habitualMidsleepSec)}</span>} />
          </div>
        </div>
        <p className="f7-s">{shift == null ? "Your usual mid-sleep appears after a few weeks of nights." : `Mid-sleep was ${Math.abs(shift) < 1 ? "right on" : `${hm(Math.abs(shift)).replace(/^0h /, "")} ${shift > 0 ? "later" : "earlier"} than`} usual. Habitual mid-sleep from NOOP's body-clock method.`}</p>
      </>}
    </F7Card>
  );
}

function HoursAgainstNeed({ debt }: { debt: SleepDebtReport_Serialize | null }) {
  const [xLoad] = useLoad(loadExtras, "r4-extras");
  const x = live(xLoad);
  const m = debt ? debtModel(debt) : null;
  const series = (debt?.debtSeries ?? []).filter((p) => p.value != null).map((p) => p.value as number);
  const last7 = x?.hours.slice(-7) ?? [];
  const needMin = m && m.needMin > 0 ? m.needMin : 480;
  const top = Math.max(needMin * 1.1, ...last7.map((h) => h.sleptMin + h.napMin));
  return (
    <F7Card title="Hours against need" span={7} note={`Last ${last7.length || 7} nights · need ${hm(needMin)}`}>
      {last7.length === 0 ? <p className="f7-k">{xLoad.state === "loading" ? "Reading your nights…" : "This fills in after a few nights."}</p> : <>
        <div className="f7-needbars" role="img" aria-label={`Sleep per night, last ${last7.length} nights, against a need of ${formatMinutes(needMin)}: ${last7.map((h) => `${shortDay(h.day)} ${formatMinutes(h.sleptMin)}${h.napMin ? ` plus ${formatMinutes(h.napMin)} nap` : ""}`).join("; ")}`}>
          <i style={css({ "--y": needMin / top })} />
          {last7.map((h, i) => <span key={h.day} data-last={i === last7.length - 1 || undefined} style={css({ "--h": h.sleptMin / top, "--n": h.napMin / top })}>{h.napMin > 0 && <em />}</span>)}
        </div>
        <div className="f7-axis" style={{ justifyContent: "space-around" }} aria-hidden="true">{last7.map((h) => <span key={h.day}>{shortDay(h.day).slice(0, 3)}</span>)}</div>
        {m && series.length > 1 && <div className="f7-row" style={{ flexWrap: "nowrap" }}><span className="f7-k">Debt</span><div style={{ flex: 1 }}><Line values={series} color="var(--data-sleep)" h={28} fill={false} w={400} label={`Sleep debt over ${series.length} nights, now ${m.debtLabel}`} /></div><b className="f7-num">{m.debtLabel}</b></div>}
        {m && <p className="f7-s">{m.summary}</p>}
      </>}
    </F7Card>
  );
}

function Consistency() {
  const [load, setLoad] = useState<Load<SleepWindow[]>>({ state: "loading" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => bound.noopSleepWindows(14)).then(
      (v) => { if (on) setLoad(Array.isArray(v) && v.length ? { state: "live", value: v } : { state: "empty" }); },
      (e) => { if (on) setLoad({ state: failureState(e) }); },
    );
    return () => { on = false; };
  }, [nonce]);
  const m = useMemo(() => (load.state === "live" ? consistencyModel(load.value) : null), [load]);
  const p = (min: number) => `${(min / AXIS_MIN) * 100}%`;
  return (
    <F7Card title="Bedtime to wake" note={m?.usualBed ? `Usually in bed by ${m.usualBed} and up at ${m.usualWake} · bedtime varies about ${m.bedSpreadMin} min, wake about ${m.wakeSpreadMin} min · last ${m.bars.length} nights` : "Last 14 nights"}>
      {!m || !m.bars.length ? <PanelState load={m ? { state: "empty" } : load} what="bed and wake times" emptyHint="Bed and wake times can't be derived yet: the health store has no main sleep (3 hours or more) with a start and an end for the last 14 nights." onRetry={() => setNonce((n) => n + 1)} /> : <>
        <div className="f7-cons" role="img" aria-label={`Bed and wake times, last ${m.bars.length} nights: ${m.bars.map((b) => `${b.label} ${b.bed} to ${b.wake}`).join("; ")}.`}>
          {m.bars.map((b) => (
            <div key={b.day} style={{ display: "contents" }}>
              <span className="f7-s">{new Date(`${b.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" }).replace(",", "")}</span>
              <div className="f7-lane" title={`${b.bed}–${b.wake}`}>
                <i style={{ left: p(b.bedMin), width: p(b.wakeMin - b.bedMin) }} />
                {m.usualBedMin != null && <b style={{ left: p(m.usualBedMin) }} />}
                {m.usualWakeMin != null && <b style={{ left: p(m.usualWakeMin) }} />}
              </div>
            </div>
          ))}
          <span /><div className="f7-axis" aria-hidden="true"><span>18:00</span><span>21:00</span><span>00:00</span><span>03:00</span><span>06:00</span><span>09:00</span><span>12:00</span></div>
        </div>
        <Legend items={[{ label: "Asleep", color: "var(--data-sleep)" }, { label: "Your usual bed and wake", color: "var(--copper)" }]} />
      </>}
    </F7Card>
  );
}

function Naps({ onAdd }: { onAdd: () => void }) {
  const [load] = useLoad(loadExtras, "r4-naps");
  const naps = load.state === "live" && load.value ? load.value.naps.slice(-5).reverse() : [];
  return (
    <F7Card title="Naps" span={5} note={<Button className="f7-btn" size="small" variant="secondary" icon={Plus} onClick={onAdd}>Add a nap</Button>}>
      {naps.length === 0 ? <p className="f7-k" role="status">{load.state === "loading" ? "Reading your naps…" : "No naps in your recent nights."}</p>
        : <ul className="f7-list" aria-label="Naps">{naps.map((n) => (
          <li key={n.day} className="f7-li"><span className="f7-li__main"><b>{shortDay(n.day)}</b><span className="f7-s">{n.count > 1 ? `${n.count} naps · ` : ""}counts toward need</span></span><b className="f7-num">{formatMinutes(n.asleepMin)}</b></li>
        ))}</ul>}
      <p className="f7-s">A nap you add is its own session, kept as awake until the engine restages it.</p>
    </F7Card>
  );
}

const night = (ts: number | null) => (ts == null ? "Unknown night" : new Date(ts * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" }));

/** Lucid dreaming: the tally, pre-sleep training, the morning check-in and the night records (Lucid.tsx's logic). */
function Lucid({ now = () => Date.now() }: { now?: () => number }) {
  const [load] = useLoad(loadLucid, "lucid");
  const [sync] = useLoad(() => read(() => bound.whoopSyncStatus()), "r7-sync");
  const owns = (live(sync) as WhoopSyncStatus_Serialize | null)?.amaraOwns === true;
  const s = live(load);
  const [minutes, setMinutes] = useState(10);
  const [startMs, setStartMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const [journal, setJournal] = useState<LucidJournal | null>(null);
  const [checking, setChecking] = useState(false);
  const [answer, setAnswer] = useState({ lucid: false, woke: false, recalled: false });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => bound.noopSettings()).then((v) => { if (on) setMinutes(settingValue(v as Record<string, unknown>, LUCID_SETTINGS.find((x) => x.key === "lucidDream.trainingMinutes")!) as number); }, () => undefined);
    void Promise.resolve().then(() => bound.noopLucidJournal()).then((j) => { if (on) setJournal(asJournal(j)); }, () => undefined);
    return () => { on = false; };
  }, []);
  useEffect(() => { if (startMs == null) return undefined; const t = window.setInterval(() => setTick((n) => n + 1), 1000); return () => window.clearInterval(t); }, [startMs]);
  const step = startMs != null ? trainingStep(minutes, (now() - startMs) / 1000) : null;
  const submit = () => void bound.noopLucidCheckin(answer.lucid, (journal?.nightCues ?? 0) > 0 ? answer.woke : null, answer.recalled).then(
    (j) => { setJournal(asJournal(j)); setMsg("Saved this morning's check-in."); setChecking(false); },
    (e) => setMsg(friendlyError(e, "Couldn't save the check-in. Try again in a moment.", "lucid checkin")),
  );
  const sum = (k: "remEpisodes" | "arousals") => (s ? s.nights.reduce((a, n) => a + n[k], 0) : 0);
  return (
    <F7Card title="Lucid dreaming" span={7} tone="blue" note={owns ? <Pill>Strap cues on</Pill> : <Pill tone="off">Strap cues wait for Amara to own the strap</Pill>}>
      {s ? <div className="f7-tiles" style={css({ "--n": 4 })}>
        <Tile k="Nights" v={s.nights.length} />
        <Tile k="Cues sent" v={s.cuesSent} />
        <Tile k="REM episodes" v={sum("remEpisodes")} />
        <Tile k="Wake-ups" v={sum("arousals")} />
      </div> : <p className="f7-quiet">No Lucid nights yet. They show here after a night with Lucid Dream Mode on.</p>}
      <div className="f7-tiles" style={css({ "--n": 2 })}>
        <section className="f7-tile" aria-label="Pre-sleep training">
          <b className="f7-h3">Pre-sleep training</b>
          <span className="f7-s">In bed, a new prompt every minute for {minutes} minutes. No strap needed.</span>
          {step && !step.done ? <>
            <span className="f7-k" role="status">Cue {step.round} of {step.total} · {step.prompt}</span>
            <Meter label="Training progress" value={((step.round - 1) * 60 + (60 - step.left)) / (step.total * 60) * 100} min={0} max={100} valueText={`Cue ${step.round} of ${step.total}`} />
            <Button className="f7-btn" size="small" variant="secondary" onClick={() => setStartMs(null)}>Stop</Button>
          </> : <>
            {step?.done && <span className="f7-k" role="status">{step.prompt}</span>}
            <Button className="f7-btn f7-btn--sky" size="small" variant="primary" icon={Moon} onClick={() => setStartMs(now())}>Start {minutes}-minute practice</Button>
          </>}
        </section>
        <section className="f7-tile" aria-label="Morning check-in">
          <b className="f7-h3">Morning check-in</b>
          <span className="f7-s">{journal ? `${checkInLead(journal)}${journal.answered ? " You've answered for this night; answering again replaces it." : ""}` : "Did you dream? Were you lucid? Ten seconds after waking."}</span>
          {checking && journal ? <>
            <Toggle checked={answer.lucid} onCheckedChange={(v) => setAnswer((a) => ({ ...a, lucid: v }))}>I had a lucid dream</Toggle>
            {journal.nightCues > 0 && <Toggle checked={answer.woke} onCheckedChange={(v) => setAnswer((a) => ({ ...a, woke: v }))}>A cue woke me up</Toggle>}
            <Toggle checked={answer.recalled} onCheckedChange={(v) => setAnswer((a) => ({ ...a, recalled: v }))}>I remember a dream</Toggle>
            <Button className="f7-btn" size="small" variant="secondary" onClick={submit}>Save check-in</Button>
          </> : <Button className="f7-btn" size="small" variant="secondary" disabled={!journal} onClick={() => setChecking(true)}>Check in</Button>}
          {journal && tallyLines(journal.tally).map((l) => <span key={l} className="f7-s">{l}</span>)}
          {msg && <span className="f7-s" role="status">{msg}</span>}
        </section>
      </div>
      {s && s.nights.length > 0 && <More label={`Night records (${s.nights.length})`}>
        <ul className="f7-list" aria-label="Lucid nights">{s.nights.map((n) => (
          <li key={n.sessionId} className="f7-li"><span className="f7-li__main"><b>{night(n.sleepOnset)}</b><span className="f7-s">{n.remEpisodes} REM {n.remEpisodes === 1 ? "episode" : "episodes"} · {n.arousals} probable wake-ups{n.lastStopReason ? ` · stopped: ${n.lastStopReason}` : ""}</span></span><span className="f7-num">{n.cues} <small>{n.cues === 1 ? "cue" : "cues"}</small></span></li>
        ))}</ul>
        <p className="f7-s">{s.cuesSent} cues · {s.testsSent} cue tests</p>
      </More>}
    </F7Card>
  );
}
