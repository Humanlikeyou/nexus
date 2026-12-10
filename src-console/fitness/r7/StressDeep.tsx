// The deeper Stress page (Taisun 2026-12-10: "the stress page can be a little bit more advanced … it just looks too
// simplistic"). Under today's hero and hour-by-hour strip: today's high-stress stretches and how fast you came back
// down, the balance of calm to stressed time, your last seven days against your usual, and your daily rhythm
// (which hours tend to run hot). All of it from NOOP's own stress scores, today and the six days before.
import { useEffect, useMemo, useState } from "react";
import { commands as bound } from "../../bindings.gen";
import { BAND_WORD, stressModel, type StressView } from "../noopPagesModel";
import { F7Card, Grid } from "./bits";
import { daysBefore, scoredPoints, stressEpisodes, stressRhythm, stressWeek, type StressDay, type StressEpisode } from "./stressDeepModel";
import "./stressDeep.css";

const PAST_DAYS = 6;
/** Past days don't change: read once per app run. */
const pastCache = new Map<string, StressView | null>();
export function clearStressPastCache(): void { pastCache.clear(); }

const hm = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });
const wd = (day: string) => new Date(`${day}T12:00:00+09:00`).toLocaleDateString("en-US", { weekday: "short", timeZone: "Asia/Tokyo" });
const bandOf = (l: number) => (l >= 2 ? "high" : l >= 1 ? "some" : "calm");
const BAND_C = { calm: "var(--accent)", some: "var(--copper)", high: "var(--tone-danger)" } as const;
const mins = (m: number) => (m >= 90 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);

/** The six days before today, read one after another in the background (about half a second each). */
export function useStressPast(today: string | null): { days: StressDay[]; loading: boolean } {
  const wanted = useMemo(() => (today ? daysBefore(today, PAST_DAYS) : []), [today]);
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const missing = wanted.filter((d) => !pastCache.has(d));
    if (!missing.length) return;
    void (async () => {
      for (const d of missing) {
        if (!alive) return;
        let v: StressView | null = null;
        try { v = stressModel(await bound.whoopStress(d)); } catch { v = null; }
        pastCache.set(d, v);
        if (alive) setTick((n) => n + 1);
      }
    })();
    return () => { alive = false; };
  }, [wanted]);
  return { days: wanted.map((day) => ({ day, view: pastCache.get(day) ?? null })), loading: wanted.some((d) => !pastCache.has(d)) };
}

export function StressDeep({ s }: { s: StressView }) {
  const episodes = useMemo(() => stressEpisodes(s), [s]);
  const { days: past, loading } = useStressPast(s.day || null);
  const days = useMemo(() => [...past, { day: s.day, view: s }], [past, s]);
  const week = useMemo(() => stressWeek(days), [days]);
  const rhythm = useMemo(() => stressRhythm(days), [days]);
  return (
    <Grid className="sx">
      <EpisodesCard s={s} episodes={episodes} />
      <BalanceCard s={s} episodes={episodes} />
      <WeekCard week={week} loading={loading} />
      <RhythmCard rhythm={rhythm} loading={loading} />
    </Grid>
  );
}

function EpisodesCard({ s, episodes }: { s: StressView; episodes: StressEpisode[] }) {
  const { pts, stepS } = scoredPoints(s);
  const from = pts.length ? pts[0].startTs! : 0;
  const to = pts.length ? pts[pts.length - 1].startTs! + stepS : 1;
  const x = (ts: number) => `${(((ts - from) / Math.max(1, to - from)) * 100).toFixed(2)}%`;
  return (
    <F7Card title="High-stress stretches" span={8} note={episodes.length ? `${episodes.length} today · level 2 and up` : "Today · level 2 and up"}>
      {pts.length >= 2 && (
        <div className="sx-day" role="img" aria-label={episodes.length ? `Today from ${hm(from)} to ${hm(to)}: ${episodes.map((e) => `high from ${hm(e.startTs)} to ${hm(e.endTs)}`).join("; ")}` : `Today from ${hm(from)} to ${hm(to)}: no high-stress stretch`}>
          <div className="sx-day__track">
            {pts.map((p) => <i key={p.startTs} className="sx-day__cell" data-band={bandOf(p.level!)} style={{ left: x(p.startTs!), width: `${((stepS / Math.max(1, to - from)) * 100).toFixed(2)}%` }} />)}
            {episodes.map((e) => <b key={e.startTs} className="sx-day__ep" style={{ left: x(e.startTs), width: `calc(${x(e.endTs)} - ${x(e.startTs)})` }} />)}
          </div>
          <div className="sx-day__axis" aria-hidden="true"><span>{hm(from)}</span><span>{hm(from + (to - from) / 2)}</span><span>{hm(to)}</span></div>
        </div>
      )}
      {episodes.length === 0 ? (
        <p className="f7-k sx-quiet">No stretch reached high stress today. {s.covered ? "Calm and some-stress hours only." : ""}</p>
      ) : (
        <ol className="sx-eps" aria-label="High-stress stretches today">
          {[...episodes].reverse().map((e) => (
            <li key={e.startTs} className="sx-ep">
              <span className="sx-ep__when"><b>{hm(e.startTs)}–{hm(e.endTs)}</b><small>{mins(e.minutes)}</small></span>
              <span className="sx-ep__stat"><small>Peak</small><b style={{ color: BAND_C.high }}>{e.peak.toFixed(1)}</b><small>at {hm(e.peakTs)}</small></span>
              <span className="sx-ep__stat"><small>Heart</small><b>{e.meanHr != null ? Math.round(e.meanHr) : "—"}</b><small>bpm avg</small></span>
              <span className="sx-ep__calm" data-open={e.toCalmMin == null ? "" : undefined}>
                {e.toCalmMin == null ? <>Not back to calm yet</> : e.toCalmMin === 0 ? <>Calm straight after</> : <>Calm again in <b>{mins(e.toCalmMin)}</b></>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </F7Card>
  );
}

function BalanceCard({ s, episodes }: { s: StressView; episodes: StressEpisode[] }) {
  const scored = s.hours.filter((h) => h.level != null);
  const n = scored.length || 1;
  const share = { calm: scored.filter((h) => h.level! < 1).length / n, some: scored.filter((h) => h.level! >= 1 && h.level! < 2).length / n, high: scored.filter((h) => h.level! >= 2).length / n };
  const back = episodes.map((e) => e.toCalmMin).filter((m): m is number => m != null);
  const avgBack = back.length ? Math.round(back.reduce((a, b) => a + b, 0) / back.length) : null;
  const longest = episodes.reduce((m, e) => Math.max(m, e.minutes), 0);
  return (
    <F7Card title="Balance" span={4} note={scored.length ? `${scored.length} h scored` : undefined}>
      {!scored.length ? <p className="f7-k">Fills in as today's hours are scored.</p> : <>
        <div className="sx-bal" role="img" aria-label={`Calm ${Math.round(share.calm * 100)}%, some stress ${Math.round(share.some * 100)}%, high ${Math.round(share.high * 100)}% of scored hours`}>
          {(["calm", "some", "high"] as const).map((k) => share[k] > 0 && <i key={k} data-band={k} style={{ flexGrow: share[k] }} />)}
        </div>
        <ul className="sx-bal__key">
          {(["calm", "some", "high"] as const).map((k) => <li key={k}><i style={{ background: BAND_C[k] }} />{BAND_WORD[k]}<b>{Math.round(share[k] * 100)}%</b></li>)}
        </ul>
        <dl className="sx-facts">
          <div><dt>Back to calm</dt><dd>{avgBack == null ? "—" : mins(avgBack)}<small>{avgBack == null ? (episodes.length ? "not yet" : "no high stretch") : "on average"}</small></dd></div>
          <div><dt>Longest high</dt><dd>{longest ? mins(longest) : "—"}<small>{s.sustained ? "stayed high" : "not sustained"}</small></dd></div>
        </dl>
      </>}
    </F7Card>
  );
}

function WeekCard({ week, loading }: { week: ReturnType<typeof stressWeek>; loading: boolean }) {
  const { rows, usual, todayDelta, trend } = week;
  const y = (v: number) => `${Math.max(4, (v / 3) * 100).toFixed(1)}%`;
  const deltaText = todayDelta == null ? null : Math.abs(todayDelta) < 0.15 ? "about your usual" : `${todayDelta > 0 ? "+" : "−"}${Math.abs(todayDelta).toFixed(1)} vs your usual`;
  return (
    <F7Card title="Your week" span={7} note={loading ? "Reading the last 6 days…" : usual != null ? `Usual ${usual.toFixed(1)} of 3${deltaText ? ` · today ${deltaText}` : ""}` : undefined}>
      <div className="sx-week" role="img" aria-label={`Average stress per day: ${rows.map((r) => `${wd(r.day)} ${r.mean == null ? "no reading" : r.mean.toFixed(1)}`).join(", ")}${usual != null ? `. Usual ${usual.toFixed(1)}.` : ""}`}>
        <div className="sx-week__plot">
          {usual != null && <span className="sx-week__usual" style={{ bottom: y(usual) }} aria-hidden="true"><small>usual</small></span>}
          {rows.map((r, i) => (
            <div key={r.day} className="sx-week__bar" data-today={i === rows.length - 1 ? "" : undefined}>{r.mean != null && <i data-band={bandOf(r.mean)} style={{ height: y(r.mean) }}><b>{r.mean.toFixed(1)}</b></i>}</div>
          ))}
        </div>
        <div className="sx-week__labels" aria-hidden="true">
          {rows.map((r, i) => (
            <div key={r.day}>
              <span className="sx-week__d">{i === rows.length - 1 ? "Today" : wd(r.day)}</span>
              <small className="sx-week__h">{r.highMin > 0 ? `${Math.round(r.highMin)}m high` : r.mean == null ? "—" : "no high"}</small>
            </div>
          ))}
        </div>
      </div>
      {trend && <p className="f7-k sx-trend" data-trend={trend}>{trend === "up" ? "▲ The last three days ran higher than the three before." : trend === "down" ? "▼ The last three days ran lower than the three before." : "■ Steady: the last three days match the three before."}</p>}
    </F7Card>
  );
}

function RhythmCard({ rhythm, loading }: { rhythm: ReturnType<typeof stressRhythm>; loading: boolean }) {
  const { grid, peakHour, calmestHour } = rhythm;
  const h2 = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return (
    <F7Card title="Your rhythm" span={5} note={loading ? "Reading…" : peakHour != null ? `Runs highest around ${h2(peakHour)}` : undefined}>
      <div className="sx-rh" role="img" aria-label={`Stress by hour over the last ${grid.length} days.${peakHour != null ? ` Highest around ${h2(peakHour)}.` : ""}${calmestHour != null ? ` Calmest around ${h2(calmestHour)}.` : ""}`}>
        {grid.map((g, i) => (
          <div key={g.day} className="sx-rh__row">
            <span className="sx-rh__d">{i === grid.length - 1 ? "Today" : wd(g.day)}</span>
            <div className="sx-rh__cells">
              {g.cells.map((v, hr) => <i key={hr} data-band={v == null ? undefined : bandOf(v)} data-peak={hr === peakHour ? "" : undefined} style={v == null ? undefined : { opacity: (0.3 + (v / 3) * 0.7).toFixed(2) }} />)}
            </div>
          </div>
        ))}
        <div className="sx-rh__axis" aria-hidden="true"><span /><div><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>
      </div>
      {calmestHour != null && peakHour != null && <p className="f7-k">Calmest around {h2(calmestHour)}. A breathing break just before {h2(peakHour)} meets the usual rise.</p>}
    </F7Card>
  );
}
