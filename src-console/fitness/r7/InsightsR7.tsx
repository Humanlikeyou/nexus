// Round 7 · mock-up 26: Fitness › Insights with three sub-tabs: Trends (Week in review leads it) · What moves you ·
// Lab Book. One chart with the metric list beside it; today's journal answers one tap each; lab markers and the
// lift log side by side. Same reads as Rounds 2–4.
import { Plus, type LucideIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { commands as bound } from "../../bindings.gen";
import type { JournalEntry_Serialize, LabReading_Serialize, LiftEntry_Serialize } from "../../bindings.gen";
import { friendlyError } from "../../lib/friendlyError";
import type { NoopDailyMetric, NoopHealthInsight, NoopMetricKey } from "../../types";
import { Button, More, NumberField, SegmentedControl, Sheet, TextField } from "../../ui";
import { TrendChart } from "../../ui/charts/TrendChart";
import { usualRange } from "../../ui/charts/chartMath";
import { LastFourteenDays } from "../../screens/FitnessTrends";
import { ComparePanel } from "../ComparePanel";
import { CHARGE_MODEL, ChargeReasons, ExplorePanel, TrendsCsvButton, movesYou } from "../MorePages";
import { failureState, loadTrends, useLoad, type Load, type TrendsData } from "../noopData";
import { journalHabits, loadJournal } from "../noopMore";
import { ImportButton } from "../NoopPages";
import { jstDay, labMarkers, markerLabel } from "../noopPagesModel";
import { PanelState, SampleTag } from "../PanelState";
import { rankedSentence } from "../effects";
import { METRICS, METRIC_BY_KEY, RANGES, endDay, formatValue, metricStats, windowSeries, withUnit, type RangeValue } from "../trendsModel";
import { BALANCE_SENTENCE, SCORE_ORDER, deltaLine, fmt, rangeLabel, weekReview, type MetricWeek } from "../weekReviewModel";
import { F7Card, Grid, Line, Pill, Tile, css, fin } from "./bits";

async function read<T>(f: () => Promise<T>, empty: (v: T) => boolean = () => false): Promise<Load<T>> {
  try { const v = await f(); return empty(v) ? { state: "empty" } : { state: "live", value: v }; } catch (e) { return { state: failureState(e) }; }
}
const live = <T,>(l: Load<T>): T | null => (l.state === "live" || l.state === "sample" ? l.value : null);
export type InsightSection = "trends" | "moves" | "lab";
const short = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const long = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

// ─────────────────────────── Trends ───────────────────────────
const WEEK_TONE: Record<string, { tone: "glow" | "copper" | "violet"; color: string }> = {
  recovery: { tone: "glow", color: "var(--data-recovery-high)" }, strain: { tone: "copper", color: "var(--copper)" }, sleep: { tone: "violet", color: "var(--data-sleep-rem)" },
};
function WeekCard({ m }: { m: MetricWeek }) {
  const t = WEEK_TONE[m.metric];
  const vs = m.vsBaseline;
  return (
    <F7Card title={m.label} span={4} tone={t.tone} note={`This week · ${m.thisWeek.n} ${m.thisWeek.n === 1 ? "day" : "days"}`}>
      <p className="f7-big">{m.thisWeek.n ? fmt(m.metric, m.thisWeek.mean) : "—"}</p>
      <span className="f7-k" data-tone={m.goodness === 1 ? "up" : m.goodness === -1 ? "down" : undefined}>{m.thisWeek.n ? deltaLine(m) : "No readings this week yet"}{vs != null && m.baselineMean != null ? ` · ${m.metric === "sleep" ? fmt("sleep", Math.abs(vs)) : Math.abs(vs).toFixed(1)} ${vs >= 0 ? "above" : "below"} 4-week baseline` : ""}</span>
      <Line values={m.days} color={t.color} h={34} label={`${m.label} this week, Monday to Sunday`} />
    </F7Card>
  );
}

export function TrendsTab({ days, insights, insightIcon }: { days: NoopDailyMetric[]; insights: NoopHealthInsight[]; insightIcon: (metric: string) => LucideIcon }) {
  const [load, retry] = useLoad(loadTrends, "trends");
  const data = live(load);
  const today = jstDay(new Date());
  const w = useMemo(() => weekReview(data, today), [data, today]);
  const [mode, setMode] = useState<"one" | "two" | "all">("one");
  const [metric, setMetric] = useState<NoopMetricKey>("recovery");
  const [range, setRange] = useState<RangeValue>("30");
  const rangeDays = RANGES.find((r) => r.value === range)?.days ?? 30;
  const end = data ? endDay(Object.values(data).map((r) => (r.status === "ready" ? r.points : []))) : null;
  const def = METRIC_BY_KEY[metric];
  return (
    <>
      {data && !w.empty ? <>
        <Grid>{SCORE_ORDER.map((k) => <WeekCard key={k} m={w.metrics[k]} />)}</Grid>
        <div className="f7-take"><span className="f7-k" style={{ color: "var(--label)" }}>{BALANCE_SENTENCE[w.balance]}{(["hrv", "rhr"] as const).map((k) => { const m = w.metrics[k]; return m.thisWeek.n ? ` ${m.label} ${fmt(k, m.thisWeek.mean)} (${deltaLine(m)}).` : ""; }).join("")}</span>
          {w.focal.length > 0 && <More label={`What moved · ${rangeLabel(w.weekStart, w.weekEnd)} · ${w.daysWithData}/7 days`}><ul className="f7-legend" style={{ flexDirection: "column", gap: 5 }}>{w.focal.map((l) => <li key={l}>{l}</li>)}</ul></More>}
        </div>
      </> : data && <p className="f7-quiet">No readings this week yet. Once this week has a day or two of data, your week in review appears here.</p>}

      <F7Card label="Trends">
        <div className="f7-hd f7-hd--c">
          <SegmentedControl className="f7-tabs" label="Trends mode" size="small" value={mode} options={[{ value: "one", label: "One metric" }, { value: "two", label: "Compare two" }, { value: "all", label: "Every metric" }]} onChange={setMode} />
          <span className="f7-row f7-row--tight">
            {load.state === "sample" && <SampleTag />}
            {mode === "one" && <SegmentedControl className="f7-tabs" label="Trend range" size="small" value={range} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} onChange={setRange} />}
            {data && <TrendsCsvButton data={data} />}
          </span>
        </div>
        {!data && <PanelState load={load} what="trends" emptyHint="Charts appear after your strap has synced a few days." onRetry={retry} />}
        {data && mode === "one" && (
          <div className="f7-explore">
            <ul className="f7-metrics" aria-label="All metrics" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {METRICS.map((m) => {
                const r = data[m.key];
                const slots = r.status === "ready" ? windowSeries(m, r.points, rangeDays, end) : [];
                const st = metricStats(slots);
                // Real data 2026-12-09: SpO₂ stops 2026-05-26 (NOOP doesn't score it), so say when the last one was.
                const lastDay = r.status === "ready" ? r.points[r.points.length - 1]?.day : undefined;
                const note = r.status === "error" ? "Couldn't read" : st.count === 0 ? (lastDay ? `Last ${short(lastDay)}` : "No readings") : null;
                return (
                  <li key={m.key}>
                    <button type="button" className="f7-metric" aria-pressed={m.key === metric} onClick={() => setMetric(m.key)} style={{ width: "100%" }}>
                      <span className="f7-metric__t"><span className="f7-s">{m.label}</span><b>{note ?? withUnit(m, st.latest)}</b></span>
                      {st.count > 1 && <span className="f7-metric__s"><Line values={slots.map((s) => s.value)} color={m.color ?? "var(--accent)"} h={22} fill={false} dot={false} /></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <MainChart def={def} data={data} days={rangeDays} end={end} rangeLabel={RANGES.find((r) => r.value === range)?.label.toLowerCase() ?? ""} />
          </div>
        )}
        {data && mode === "two" && <div className="f7-host"><ComparePanel /></div>}
        {data && mode === "all" && <div className="f7-host"><ExplorePanel /></div>}
      </F7Card>

      <Grid>
        <div className="f7-host" style={css({ "--span": 7 })}><LastFourteenDays days={days} /></div>
        <F7Card title="What the numbers say" span={5} note="From the latest sync">
          {insights.length === 0 ? <p className="f7-k">Insights appear after tonight&apos;s health sync.</p> : (
            <ul className="f7-list" aria-label="Insights">{insights.map((i) => {
              const Icon = insightIcon(i.metric);
              return <li key={i.metric} className="f7-li"><span className="f7-li__main"><b>{i.fact}</b>{i.context && <span className="f7-s">{i.context}</span>}</span><Icon size={15} strokeWidth={1.75} /></li>;
            })}</ul>
          )}
        </F7Card>
      </Grid>
    </>
  );
}

function MainChart({ def, data, days, end, rangeLabel: rl }: { def: (typeof METRICS)[number]; data: TrendsData; days: number; end: string | null; rangeLabel: string }) {
  const r = data[def.key];
  if (r.status !== "ready") return <p className="f7-k">{r.status === "error" ? `Amara couldn't read ${def.label.toLowerCase()} just now.` : `No ${def.label.toLowerCase()} readings yet.`}</p>;
  const slots = windowSeries(def, r.points, days, end);
  const st = metricStats(slots);
  if (st.count < 2) return <p className="f7-k">Not enough {def.label.toLowerCase()} readings in this range. Try a longer one.</p>;
  const values = slots.map((s) => s.value);
  const usual = usualRange(values);
  const unitWord = def.unit === "%" ? "%" : def.unit ? ` ${def.unit}` : "";
  const labels = slots.map((s) => short(s.day));
  const diff = fin(st.latest) && fin(st.mean) ? st.latest - st.mean : null;
  const pctDiff = diff != null && st.mean ? Math.round((diff / Math.abs(st.mean)) * 100) : null;
  return (
    <div className="f7-col" style={{ gap: "var(--space-3)" }}>
      <div className="f7-hd">
        <span className="f7-col" style={{ gap: 3 }}>
          <span className="f7-eyebrow" data-tone="mint">{def.label} · last {rl === "week" ? "7 days" : rl === "month" ? "30 days" : rl}</span>
          <span className="f7-row f7-row--tight" style={{ alignItems: "baseline" }}><span className="f7-big">{formatValue(def, st.latest)}<small>{def.unit === "%" ? "%" : def.unit ? ` ${def.unit}` : ""}</small></span><span className="f7-k">latest{usual ? ` · usual ${formatValue(def, usual.low)}–${formatValue(def, usual.high)}${unitWord}` : ""}</span></span>
        </span>
        {pctDiff != null && <Pill tone={pctDiff >= 0 ? "mint" : "copper"}>{pctDiff >= 0 ? "▲" : "▼"} {Math.abs(pctDiff)}% {pctDiff >= 0 ? "above" : "below"} average · average {formatValue(def, st.mean)}{unitWord}</Pill>}
      </div>
      <TrendChart key={`${def.key}-${days}`} values={values} labels={labels} lastLabel={labels[labels.length - 1]} unit={def.unit || undefined} height={300}
        kind={def.bars && days <= 90 ? "bar" : "line"} smoothing={days >= 90 ? 7 : 1} rawDots={days <= 30} usual={usual}
        {...(def.domain ? { domain: def.domain, ticks: def.ticks } : {})}
        tone={def.key === "active_kcal" ? "ember" : "you"} format={(v) => formatValue(def, v)}
        label={`${def.label}, last ${slots.length} days: lowest ${withUnit(def, st.min)}, highest ${withUnit(def, st.max)}, latest ${withUnit(def, st.latest)}, average ${withUnit(def, st.mean)}`}
        readout={(i) => <><strong>{long(slots[i].day)}</strong><span>{def.label} <em>{withUnit(def, values[i])}</em></span></>} />
      <span className="f7-s">Average {withUnit(def, st.mean)} · lowest {withUnit(def, st.min)} · highest {withUnit(def, st.max)} · {st.count} of {slots.length} days have a reading{usual ? " · usual band shaded" : ""}</span>
    </div>
  );
}

// ─────────────────────────── What moves you ───────────────────────────
const JRANGE = [{ value: "30", label: "Month" }, { value: "90", label: "3 months" }, { value: "365", label: "Year" }, { value: "3650", label: "All time" }] as const;
type JRange = (typeof JRANGE)[number]["value"];

export function MovesTab() {
  const [range, setRange] = useState<JRange>("3650");
  const [jLoad, retryJ] = useLoad(() => loadJournal(Number(range)), `journal-${range}`);
  const [tLoad] = useLoad(loadTrends, "moves-trends");
  // Answers saved here join the list in place, so a Yes / No tap never reloads (and blanks) the journal.
  const [added, setAdded] = useState<JournalEntry_Serialize[]>([]);
  const rows = useMemo(() => {
    const base = live(jLoad) ?? [];
    const keys = new Set(added.map((r) => `${r.day}|${r.question}`));
    return [...added, ...base.filter((r) => !keys.has(`${r.day}|${r.question}`))];
  }, [jLoad, added]);
  const habits = journalHabits(rows);
  // Taisun 2026-12-09: the order comes from the loaded journal only, so a Yes / No tap never moves rows under
  // the pointer (answering used to make that question "newest" and jump it to the top). A brand-new question
  // you add goes first.
  const lastDay = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of live(jLoad) ?? []) if ((m.get(r.question) ?? "") < r.day) m.set(r.question, r.day);
    return m;
  }, [jLoad]);
  /** Every question NOOP has, the ones you had answered most recently first (as of opening the page). */
  const questions = [...habits].sort((a, b) => (lastDay.get(b.question) ?? "\uffff").localeCompare(lastDay.get(a.question) ?? "\uffff") || a.question.localeCompare(b.question));
  const daysLogged = new Set(rows.map((r) => r.day)).size;
  const today = jstDay(new Date());
  const todays = new Map(rows.filter((r) => r.day === today).map((r) => [r.question, r.answeredYes] as const));
  const effects = useMemo(() => { const t = live(tLoad); return rows.length && t ? movesYou(rows, t) : null; }, [rows, tLoad]);
  const [q, setQ] = useState({ question: "", value: "", notes: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const log = (question: string, yes: boolean, value: number | null = null, notes: string | null = null) =>
    void bound.noopJournalLog(today, question, yes, value, notes).then(() => { setMsg(`Saved: ${question} ${yes ? "Yes" : "No"} for today.`); setAdded((cur) => [{ day: today, question, answeredYes: yes, notes, numericValue: value } as JournalEntry_Serialize, ...cur.filter((r) => !(r.day === today && r.question === question))]); }, (e) => setMsg(friendlyError(e, "Couldn't save. Try again in a moment.", "noop save")));
  const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
  return (
    <>
      <Grid>
        <F7Card title="Log today" span={5} tone="copper" note="One tap per question">
          {questions.length > 0 && <ul className="f7-list" aria-label="Today's questions">{questions.slice(0, 8).map((h) => <QuestionRow key={h.question} h={h} today={todays.get(h.question)} onLog={(yes) => log(h.question, yes)} />)}</ul>}
          {questions.length > 8 && <More label={`Every question (${questions.length})`}>
            <ul className="f7-list" aria-label="Every journal question">{questions.slice(8).map((h) => <QuestionRow key={h.question} h={h} today={todays.get(h.question)} onLog={(yes) => log(h.question, yes)} />)}</ul>
          </More>}
          <div className="f7-row f7-row--tight" style={{ flexWrap: "nowrap" }}>
            <input className="f7-input" placeholder="Add a question — e.g. Felt unwell" aria-label="New question" value={q.question} onChange={(e) => setQ({ ...q, question: e.target.value })} />
            <Button variant="primary" className="f7-btn" disabled={!q.question.trim()} onClick={() => { log(q.question.trim(), true, num(q.value), q.notes || null); setQ({ question: "", value: "", notes: "" }); }}>Add</Button>
          </div>
          <More label="Amount and notes">
            <div className="f7-row f7-row--tight">
              <TextField label="Amount (optional)" inputMode="decimal" value={q.value} onChange={(e) => setQ({ ...q, value: e.target.value })} />
              <TextField label="Notes (optional)" value={q.notes} onChange={(e) => setQ({ ...q, notes: e.target.value })} />
            </div>
          </More>
          {msg && <p className="f7-s" role="status">{msg}</p>}
          <div className="f7-tiles"><Tile k="Days logged" v={daysLogged} /><Tile k="Questions" v={habits.length} /><Tile k="Answers" v={rows.length} /></div>
          {rows.length === 0 && <PanelState load={jLoad} what="journal entries" emptyHint="Answers you log in the journal show up here." onRetry={retryJ} />}
        </F7Card>
        <IntelligenceR7 />
      </Grid>
      <F7Card title="What moves you" note={<><span>Next-morning effect · Welch test, best lag 0–2 days</span><SegmentedControl className="f7-tabs" label="Journal range" size="small" value={range} options={JRANGE} onChange={setRange} /></>}>
        {!effects && <PanelState load={rows.length ? tLoad : jLoad} what="journal and trends" emptyHint="Log journal answers for a couple of weeks and this fills in." />}
        {effects && effects.length === 0 && <p className="f7-k">Not enough yes and no days yet. NOOP needs at least 5 of each for a question.</p>}
        {effects && effects.length > 0 && <ul className="f7-effects" aria-label="What moves you" style={{ listStyle: "none", margin: 0, padding: 0 }}>{effects.map((r) => {
          const e = r.effect;
          const word = e.significant ? "Clear" : r.confidence === "solid" ? "Not clear yet" : "Building";
          const pct = e.pctChange != null ? `${Math.round(Math.abs(e.pctChange))}%` : Math.abs(e.delta).toFixed(1);
          return (
            <li key={`${r.behavior}-${r.label}`} className="f7-tile">
              <span className="f7-row f7-row--between f7-row--tight"><b className="f7-h3">{r.behavior} → {r.label}</b><Pill tone={e.significant ? "mint" : word === "Building" ? "copper" : "off"}>{word}</Pill></span>
              <b className={`f7-tile__v ${e.delta > 0 ? "f7-up" : e.delta < 0 ? "f7-dn" : ""}`}>{e.delta > 0 ? "▲" : e.delta < 0 ? "▼" : "="} {pct}</b>
              <span className="f7-s" title={rankedSentence(r)}>avg {Math.round(e.meanWith)} vs {Math.round(e.meanWithout)} · n={e.nWith} vs {e.nWithout} · {r.lag === 0 ? "same day" : r.lag === 1 ? "next morning" : `${r.lag} mornings later`}</span>
            </li>
          );
        })}</ul>}
      </F7Card>
    </>
  );
}

/** One journal question: how often it was a yes, and today's answer as two plain buttons (press again to change). */
function QuestionRow({ h, today, onLog }: { h: ReturnType<typeof journalHabits>[number]; today: boolean | undefined; onLog: (yes: boolean) => void }) {
  return (
    <li className="f7-li">
      <span className="f7-li__main"><b>{h.question}</b><span className="f7-s">{h.yes} of {h.days} days yes{h.avg != null ? ` · avg ${h.avg.toFixed(1)}` : ""}{h.lastNote ? ` · latest note: ${h.lastNote}` : ""}{today === undefined ? " · not answered today" : ""}</span></span>
      <span className="f7-yn" role="group" aria-label={`${h.question} today`}>
        <button type="button" aria-pressed={today === false} data-v="no" onClick={() => onLog(false)}>No</button>
        <button type="button" aria-pressed={today === true} data-v="yes" onClick={() => onLog(true)}>Yes</button>
      </span>
    </li>
  );
}

function IntelligenceR7() {
  const [s] = useLoad(() => read(() => bound.whoopScoreStatus()), "intel-status");
  const [cat] = useLoad(() => read(() => bound.noopMetricCatalog()), "intel-cat");
  const st = live(s); const keys = live(cat) ?? [];
  const scored = keys.find((k) => k.key === "recovery");
  const word = st ? (st.available ? (st.running ? "Scoring now" : "Ready") : "Not in this build") : "—";
  const latest = scored?.lastDay ? new Date(`${scored.lastDay}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "—";
  return (
    <F7Card title="Intelligence" span={7} note={<Pill tone={st?.available ? "mint" : "off"}>NOOP engine {word.toLowerCase()}</Pill>}>
      <div className="f7-tiles"><Tile k="Scored days" v={scored ? scored.count : "—"} /><Tile k="Latest scored day" v={latest} /><Tile k="Metrics tracked" v={keys.length || "—"} /></div>
      <span className="f7-h3">How Charge is weighed</span>
      {CHARGE_MODEL.map(([label, pct]) => (
        <div key={label} className="f7-weigh"><span className="f7-k">{label}</span><div className="f7-bar"><span style={css({ "--v": pct / 55 })} /></div><span className="f7-s" style={{ textAlign: "right" }}>about {pct}%</span></div>
      ))}
      <span className="f7-s">Scores come from NOOP&apos;s own engine bundled inside Amara. Charge weighs your HRV against your own baseline; Effort is a 0–100 heart-rate load from time in zones.</span>
      <More label="Why today's Charge is what it is, and what the engine has learned"><div className="f7-host"><ChargeReasons /></div></More>
    </F7Card>
  );
}

// ─────────────────────────── Lab Book ───────────────────────────
export function LabTab() {
  const [load, retry] = useLoad(() => read(() => bound.noopLabBook(), (r: LabReading_Serialize[]) => r.length === 0), "labs");
  const [lifts, retryLifts] = useLoad(() => read(() => bound.noopLiftLog(), (r: LiftEntry_Serialize[]) => r.length === 0), "r7-lifts");
  const [f, setF] = useState({ day: jstDay(new Date()), marker: "", value: "", unit: "" });
  const [sheet, setSheet] = useState(false);
  const markers = useMemo(() => labMarkers(live(load) ?? []), [load]);
  const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
  const save = () => void bound.noopLabAdd(f.day, f.marker.trim(), num(f.value), f.unit.trim(), null).then(() => { setF({ ...f, marker: "", value: "" }); setSheet(false); retry(); }, () => undefined);
  const liftRows = [...(live(lifts) ?? [])].sort((a, b) => b.startTs - a.startTs).slice(0, 12);
  const when = (ts: number) => new Date(ts * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Tokyo" });
  return (
    <Grid>
      <F7Card title="Markers" span={7} note={<><ImportButton kind="labs" label="Import lab CSV" onDone={retry} /><Button className="f7-btn" size="small" variant="primary" icon={Plus} onClick={() => setSheet(true)}>Add a result</Button></>}>
        {markers.length === 0 ? <PanelState load={load} what="lab results" emptyHint="Add a result, or import a lab CSV." onRetry={retry} />
          : <ul className="f7-list" aria-label="Lab markers">{markers.map((m) => (
            <li key={m.key} className="f7-li" style={{ gridTemplateColumns: "minmax(0, 1fr) 160px 110px" }}>
              <span className="f7-li__main"><b>{markerLabel(m.key)}</b><span className="f7-s">{m.latest.day}{m.count > 1 ? ` · ${m.count} readings` : ""}</span></span>
              {m.values.length > 1 ? <Line values={m.values} color="var(--accent)" h={26} fill={false} label={`${markerLabel(m.key)} over time`} /> : <span />}
              <b className="f7-num" style={{ textAlign: "right" }}>{m.latest.value ?? m.latest.valueText} <small className="f7-s">{m.unit}</small></b>
            </li>
          ))}</ul>}
        <Sheet open={sheet} title="Add a lab result" onClose={() => setSheet(false)}>
          <div className="ui-sheet__grid">
            <TextField label="Marker" placeholder="e.g. ferritin" value={f.marker} onChange={(e) => setF({ ...f, marker: e.target.value })} />
            <TextField label="Day" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
            <NumberField label="Value" decimal value={f.value} onChange={(v) => setF({ ...f, value: v })} />
            <TextField label="Unit" placeholder="e.g. ng/mL" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
          </div>
          <div className="ui-sheet__actions"><p /><Button variant="secondary" size="small" onClick={() => setSheet(false)}>Cancel</Button><Button variant="primary" size="small" disabled={!f.marker.trim() || num(f.value) == null} onClick={save}>Save result</Button></div>
        </Sheet>
      </F7Card>
      <F7Card title="Lift log" span={5} note={<ImportButton kind="lifting" label="Import Hevy / Strong / Liftosaur" onDone={retryLifts} />}>
        {liftRows.length === 0 ? <PanelState load={lifts} what="lifting sessions" emptyHint="Lifting sessions from Hevy, Strong or Liftosaur CSVs show up here." onRetry={retryLifts} />
          : <ul className="f7-list" aria-label="Lift log">{liftRows.map((l) => (
            <li key={`${l.startTs}-${l.sport}`} className="f7-li"><span className="f7-li__main"><b>{l.sport ? `${l.sport[0].toUpperCase()}${l.sport.slice(1)}` : "Lifting"}</b><span className="f7-s">{when(l.startTs)}{l.sets ? ` · ${l.sets} sets` : ""}{l.source ? ` · from ${l.source}` : ""}</span></span><b className="f7-num">{fin(l.volumeKg) ? `${Math.round(l.volumeKg).toLocaleString("en-US")} kg` : "—"}</b></li>
          ))}</ul>}
      </F7Card>
    </Grid>
  );
}

export function InsightsR7({ section, days, insights, insightIcon, frame, statement, detail, right }: {
  section: InsightSection; days: NoopDailyMetric[]; insights: NoopHealthInsight[]; insightIcon: (metric: string) => LucideIcon;
  frame: { header: (statement: ReactNode, detail: ReactNode) => ReactNode; nav: (right?: ReactNode) => ReactNode }; statement: ReactNode; detail: ReactNode; right: ReactNode;
}) {
  return (
    <>
      {frame.header(statement, detail)}
      {frame.nav(right)}
      {section === "trends" && <TrendsTab days={days} insights={insights} insightIcon={insightIcon} />}
      {section === "moves" && <MovesTab />}
      {section === "lab" && <LabTab />}
    </>
  );
}
