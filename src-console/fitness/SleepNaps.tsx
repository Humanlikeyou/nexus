/**
 * Fitness › Sleep (design-1202 round 4, Taisun Dec 2 "why is the nap card empty and so long").
 * Sleep against need (hours per night and the debt line, once), and a compact Naps card: one line when there
 * are none, and Add a nap opens a sheet. Lucid nights show only once there is one (pick 6a).
 */
import { Plus } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { commands as bound, type SleepDebtReport_Serialize } from "../bindings.gen";
import { formatMinutes } from "../lib/format";
import { Button, Sheet } from "../ui";
import { NapForm } from "./MorePages";
import { failureState, useLoad, type Load } from "./noopData";
import { debtModel, loadLucid } from "./noopMore";
import { sleepExtrasModel, type SleepExtras } from "./noopPagesModel";
import { HpCard, Spark } from "./Round3";

const css = (o: Record<string, string | number>) => o as CSSProperties;
async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const loadExtras = () => read(async () => sleepExtrasModel(await bound.whoopSleepExtras()), (x: SleepExtras | null) => x == null);
const shortDay = (day: string) => new Date(`${day}T00:00:00+09:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" });

/** Hours per night against need (last 7 nights, naps stacked on top) and the debt line under it. */
export function SleepNeedCard() {
  const [debtLoad] = useLoad(() => read(() => bound.whoopSleepDebt(), (r: SleepDebtReport_Serialize) => !r?.ok), "r4-debt");
  const [xLoad] = useLoad(loadExtras, "r4-extras");
  const debt = debtLoad.state === "live" ? debtLoad.value : null;
  const x = xLoad.state === "live" ? xLoad.value : null;
  const m = debt ? debtModel(debt) : null;
  const series = (debt?.debtSeries ?? []).filter((p) => p.value != null).map((p) => p.value as number);
  const last7 = x?.hours.slice(-7) ?? [];
  const needMin = m && m.needMin > 0 ? m.needMin : 480;
  const top = Math.max(needMin * 1.25, ...last7.map((h) => h.sleptMin + h.napMin));
  const latest = last7[last7.length - 1];
  return (
    <HpCard title="Sleep vs need" note={`Need ${formatMinutes(needMin)}`} domain="sleep">
      {last7.length === 0 ? <p className="hp-empty">{xLoad.state === "loading" ? "Reading your nights…" : "This fills in after a few nights."}</p> : <>
        <div className="hp-need" role="img" aria-label={`Sleep per night, last ${last7.length} nights, against a need of ${formatMinutes(needMin)}: ${last7.map((h) => `${shortDay(h.day)} ${formatMinutes(h.sleptMin)}${h.napMin ? ` plus ${formatMinutes(h.napMin)} nap` : ""}`).join("; ")}`}>
          <i className="hp-need__line" style={css({ "--y": needMin / top })} />
          {last7.map((h) => (
            <div key={h.day}>
              <span className="hp-need__bar" style={css({ "--h": h.sleptMin / top, "--n": h.napMin / top })} data-short={h.pct < 85 || undefined}><b /></span>
              <small>{shortDay(h.day).slice(0, 2)}</small>
            </div>
          ))}
        </div>
        <p className="hp-text">{latest ? `Last night ${formatMinutes(latest.sleptMin)}${latest.napMin > 0 ? ` + ${formatMinutes(latest.napMin)} nap` : ""}, ${Math.round(latest.pct)}% of need.` : ""}{m ? ` ${m.summary}` : ""}</p>
        {m && series.length > 1 && <div className="hp-need__debt"><span className="hp-k">Debt · {m.debtLabel}</span><Spark values={series} color="var(--data-sleep)" w={220} h={30} /></div>}
      </>}
    </HpCard>
  );
}

/** The compact Naps card: one line when empty; Add a nap opens a sheet. */
export function NapsCard() {
  const [load, retry] = useLoad(loadExtras, "r4-naps");
  const [open, setOpen] = useState(false);
  const naps = load.state === "live" && load.value ? load.value.naps.slice(-5).reverse() : [];
  return (
    <HpCard title="Naps" domain="sleep" className="hp-naps" note={<Button size="small" variant="secondary" icon={Plus} onClick={() => setOpen(true)}>Add a nap</Button>}>
      {naps.length === 0
        ? <p className="hp-empty hp-empty--row" role="status">{load.state === "loading" ? "Reading your naps…" : "No naps in your recent nights."}</p>
        : <ul className="hp-list hp-list--dense" aria-label="Naps">{naps.map((n) => (
          <li key={n.day}><div className="hp-list__main"><b>{shortDay(n.day)}</b>{n.count > 1 && <span>{n.count} naps</span>}</div><span className="hp-list__num">{formatMinutes(n.asleepMin)} <small>asleep</small></span></li>
        ))}</ul>}
      <Sheet open={open} title="Add a nap" onClose={() => setOpen(false)}>
        <NapForm onCancel={() => setOpen(false)} onDone={() => { setOpen(false); retry(); }} />
      </Sheet>
    </HpCard>
  );
}

const night = (ts: number | null) => (ts == null ? "Unknown night" : new Date(ts * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" }));
/** Lucid Dream Mode nights: hidden until there is one. */
export function LucidNights() {
  const [load] = useLoad(loadLucid, "lucid");
  if (load.state !== "live") return null;
  const s = load.value;
  return (
    <HpCard title="Lucid nights" note={`${s.nights.length} ${s.nights.length === 1 ? "night" : "nights"} · ${s.cuesSent} cues · ${s.testsSent} cue tests`} domain="sleep">
      <ul className="hp-list hp-list--dense" aria-label="Lucid nights">{s.nights.map((n) => (
        <li key={n.sessionId}>
          <div className="hp-list__main"><b>{night(n.sleepOnset)}</b><span>{n.remEpisodes} REM {n.remEpisodes === 1 ? "episode" : "episodes"} · {n.arousals} probable wake-ups{n.lastStopReason ? ` · stopped: ${n.lastStopReason}` : ""}</span></div>
          <span className="hp-list__num">{n.cues} <small>{n.cues === 1 ? "cue" : "cues"}</small></span>
        </li>
      ))}</ul>
    </HpCard>
  );
}
