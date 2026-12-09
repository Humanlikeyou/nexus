/**
 * Prompt 33, mock-up 01: Progress. Focus and calm over time (one point per saved session, time in target as
 * the bars under it), the resting baseline from calibrations, and what works for you, worked out from the saved
 * sessions only. Each card keeps its place with a plain line when there isn't enough saved yet.
 */
import { useEffect, useMemo, useState } from "react";
import { invokeBound } from "../../bridge";
import type { CalibrationReport } from "../../bindings.gen";
import type { RecordedSession } from "../../types";
import { parseBodyContext } from "../../lib/noop";
import type { Baseline } from "../../neuro/CalibrationView";
import type { SessionCard } from "../../neuro/sessionSummary";
import { PROGRESS_RANGES, type ProgressRange } from "../../neuro/progressSeries";
import { NmCard, NmSeg, linePath } from "./NmParts";
import { focusCalm, timeOf } from "./NmHome";
import { kindOfCard, railTitle } from "./NmSessions";

const DAY = 86_400_000;
const md = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });

/** The newest calibration's time (the baseline's "Today 07:12"). */
function useLastCalibrationAt(): string | null {
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => { let alive = true; invokeBound<CalibrationReport[]>("neuro_calibration_list", { kind: "pre_meditation", limit: 50 }).then((r) => { if (!alive || !Array.isArray(r)) return; const t = r.map((x) => x.createdAt ?? "").filter((x) => Number.isFinite(Date.parse(x))).sort().pop(); setAt(t ?? null); }, () => undefined); return () => { alive = false; }; }, []);
  return at;
}

export function NmProgress({ sessions, cards, baseline, now }: { sessions: RecordedSession[]; cards: SessionCard[]; baseline: Baseline | null; now: number }) {
  const [range, setRange] = useState<ProgressRange>(30);
  const baselineAt = useLastCalibrationAt();
  const inWin = useMemo(() => sessions.filter((s) => { const t = Date.parse(s.start); return t <= now && now - t <= range * DAY; }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)), [sessions, range, now]);
  return (
    <section className="nm-sec" aria-labelledby="nx-sec-progress">
      <div className="nm-sec__head"><h2 id="nx-sec-progress" className="nm-sec__title">Progress</h2>
        <NmSeg size="s" label="Progress window" value={range} onChange={setRange} options={PROGRESS_RANGES.map((d) => ({ value: d, label: `${d} days` }))} />
      </div>
      <div className="nm-row nm-row--progress">
        <FocusCalm sessions={inWin} range={range} />
        <div className="nm-col">
          <RestingBaseline base={baseline} at={baselineAt} />
          <WhatWorks cards={cards.filter((c) => { const t = Date.parse(c.startedAt); return t <= now && now - t <= range * DAY; })} sessions={inWin} />
        </div>
      </div>
    </section>
  );
}

function FocusCalm({ sessions, range }: { sessions: RecordedSession[]; range: ProgressRange }) {
  const pts = sessions.map((s) => ({ s, ...focusCalm(s), tit: s.summary.time_in_target_pct ?? null }));
  const calm = pts.map((p) => p.calm), focus = pts.map((p) => p.focus);
  const vals = [...calm, ...focus].filter((v): v is number => v != null);
  const lo = vals.length ? Math.max(0, Math.min(...vals) - 10) : 0, hi = vals.length ? Math.min(100, Math.max(...vals) + 10) : 100;
  const W = 760, H = 200;
  const cPath = linePath(calm, W, H, lo, hi, 18), fPath = linePath(focus, W, H, lo, hi, 18);
  const first = (a: Array<number | null>) => a.find((v): v is number => v != null) ?? null;
  const last = (a: Array<number | null>) => [...a].reverse().find((v): v is number => v != null) ?? null;
  const dc = first(calm) != null && last(calm) != null ? ((last(calm) as number) - (first(calm) as number)) / 100 : null;
  const df = first(focus) != null && last(focus) != null ? ((last(focus) as number) - (first(focus) as number)) / 100 : null;
  const word = (d: number | null, name: string) => (d == null ? null : Math.abs(d) < 0.03 ? `${name} steady` : `${name} is ${d > 0 ? "up" : "down"} ${Math.abs(d).toFixed(2)}`);
  const summary = pts.length >= 2 ? [word(dc, "Calm"), word(df, "focus")].filter(Boolean).join(` in ${range} days · `) : null;
  return (
    <NmCard title="Focus and calm over time" aside={<span className="nm-legend"><span><i />Calm</span><span><i data-k="focus" />Focus</span><span><i data-k="target" />Time in target</span></span>} className="nm-trend">
      {pts.length >= 2 ? (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Calm and focus over ${pts.length} sessions in the last ${range} days`}>
            {[0.25, 0.5, 0.75].map((f) => <line key={f} className="nm-trend__grid" x1={0} x2={W} y1={H * f} y2={H * f} />)}
            {cPath && <path className="nm-trend__area" d={`${cPath}L${W} ${H}L0 ${H}Z`} />}
            {fPath && <path className="nm-trend__focus" d={fPath} vectorEffect="non-scaling-stroke" />}
            {cPath && <path className="nm-trend__calm" d={cPath} vectorEffect="non-scaling-stroke" />}
          </svg>
          <div className="nm-trend__ticks" role="img" aria-label="Time in target per session">
            {pts.map((p) => <i key={p.s.id} title={`${md.format(new Date(p.s.start))} ${timeOf(p.s.start)}`} style={{ height: `${p.tit == null ? 18 : Math.max(18, p.tit)}%`, opacity: p.tit == null ? 0.45 : 1 }} />)}
          </div>
          <p className="nm-hint" style={{ marginTop: 4 }}>{summary}{summary ? " · " : ""}one point per session</p>
        </>
      ) : <p className="nm-empty" style={{ minHeight: 220 }}>{pts.length === 1 ? "One session in this window. The line starts with the second." : `No sessions in the last ${range} days.`}</p>}
    </NmCard>
  );
}

const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });
function RestingBaseline({ base, at }: { base: Baseline | null; at: string | null }) {
  const cond = (c: string) => base?.conditions.find((x) => x.condition === c) ?? null;
  const open = cond("eyes_open")?.relBands.alpha?.median ?? null, closed = cond("eyes_closed")?.relBands.alpha?.median ?? null;
  const peak = (cond("eyes_closed")?.alphaPeakHz ?? cond("eyes_open")?.alphaPeakHz)?.median ?? null;
  const react = base?.alphaReactivity?.median ?? null;
  const max = Math.max(50, open ?? 0, closed ?? 0);
  const dayLabel = at ? (new Date(at).toDateString() === new Date().toDateString() ? `Today ${hm.format(new Date(at))}` : `${md.format(new Date(at))} ${hm.format(new Date(at))}`) : undefined;
  return (
    <NmCard title="Resting baseline" aside={dayLabel}>
      {base ? (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="nm-baserow"><span>Eyes open</span><span className="nm-hbar"><span data-tone="copper" style={{ width: `${((open ?? 0) / max) * 100}%` }} /></span><em className="nm-num">{open == null ? "—" : `α ${Math.round(open)}%`}</em></div>
            <div className="nm-baserow"><span>Eyes closed</span><span className="nm-hbar"><span style={{ width: `${((closed ?? 0) / max) * 100}%` }} /></span><em className="nm-num">{closed == null ? "—" : `α ${Math.round(closed)}%`}</em></div>
          </div>
          <div className="nm-pair">
            <div className="nm-tile"><span>Alpha peak</span><b className="nm-num">{peak == null ? "—" : `${peak.toFixed(1)} Hz`}</b></div>
            <div className="nm-tile"><span>Reactivity</span><b className="nm-num">{react == null ? "—" : `×${react.toFixed(1)}`}</b></div>
          </div>
        </>
      ) : <p className="nm-empty">No baseline yet. Turn on Calibrate before a session and it builds over time.</p>}
    </NmCard>
  );
}

/** "What works for you": kinds of session (and nights of 7h+ sleep) whose average calm beats your overall average. */
export function whatWorks(cards: SessionCard[], sessions: RecordedSession[]): Array<{ label: string; tone: "mint" | "blue" | "violet" | "copper"; delta: string }> {
  const calmOf = new Map(sessions.map((s) => [s.id, focusCalm(s).calm]));
  const rows = cards.map((c) => ({ c, calm: calmOf.get(c.id) ?? c.avgScore })).filter((x): x is { c: SessionCard; calm: number } => x.calm != null);
  if (rows.length < 3) return [];
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const all = avg(rows.map((r) => r.calm));
  const groups = new Map<string, { tone: "mint" | "blue" | "violet"; v: number[] }>();
  for (const r of rows) {
    const k = kindOfCard(r.c);
    if (k === "raw") continue;
    const label = railTitle(r.c);
    const g = groups.get(label) ?? { tone: k === "bio" ? "blue" : k === "hemi" ? "violet" : "mint", v: [] };
    g.v.push(r.calm); groups.set(label, g);
  }
  const out = [...groups.entries()].filter(([, g]) => g.v.length >= 2).map(([label, g]) => ({ label, tone: g.tone as "mint" | "blue" | "violet" | "copper", d: avg(g.v) - all }))
    .filter((x) => x.d >= 1).sort((a, b) => b.d - a.d).slice(0, 3).map((x) => ({ label: x.label, tone: x.tone, delta: `+${Math.round(x.d)} calm` }));
  const slept = sessions.map((s) => ({ s, b: parseBodyContext(s.body_context), calm: focusCalm(s).calm })).filter((x) => x.b?.sleep_minutes != null && x.calm != null);
  const good = slept.filter((x) => (x.b?.sleep_minutes ?? 0) >= 420).map((x) => x.calm as number), rest = slept.filter((x) => (x.b?.sleep_minutes ?? 0) < 420).map((x) => x.calm as number);
  if (good.length >= 2 && rest.length >= 1 && avg(good) - avg(rest) >= 1) out.push({ label: "After 7h+ sleep", tone: "copper", delta: `+${Math.round(avg(good) - avg(rest))} calm` });
  return out;
}

function WhatWorks({ cards, sessions }: { cards: SessionCard[]; sessions: RecordedSession[] }) {
  const rows = whatWorks(cards, sessions);
  return (
    <NmCard title="What works for you">
      {rows.length ? (
        <ul className="nm-works">{rows.map((r) => <li key={r.label}><i data-tone={r.tone} aria-hidden="true" /><span>{r.label}</span><em className="nm-num">{r.delta}</em></li>)}</ul>
      ) : <p className="nm-empty">Shows once a kind of session has two or more saved sessions that beat your usual calm.</p>}
    </NmCard>
  );
}
