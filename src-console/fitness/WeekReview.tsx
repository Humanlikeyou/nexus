// Fitness › Insights › Week in review (NOOP WeeklyDigestView): this Monday–Sunday in JST, read in one glance,
// from the daily series Trends already loads. Recovery, Effort and Sleep with their week, week over week and a
// Mon–Sun sparkline; HRV and resting heart rate as secondary signals; 1–2 plain lines on what moved. No rings.
import { useMemo } from "react";
import { Card, Figure, Figures, Sparkline } from "../ui";
import { loadTrends, useLoad } from "./noopData";
import { jstDay } from "./noopPagesModel";
import { PanelState } from "./PanelState";
import { deltaLine, fmt, rangeLabel, SCORE_ORDER, SIGNAL_ORDER, weekReview, type MetricWeek } from "./weekReviewModel";
import "./health2.css";

const COLOR = { recovery: "var(--data-recovery-high)", strain: "var(--data-strain)", sleep: "var(--data-sleep)", hrv: "var(--data-hrv)", rhr: "var(--label-secondary)" } as const;

export function WeekReview({ now = new Date() }: { now?: Date }) {
  const [load, retry] = useLoad(loadTrends, "week-review");
  const data = load.state === "live" || load.state === "sample" ? load.value : null;
  const today = jstDay(now);
  const w = useMemo(() => weekReview(data, today), [data, today]);
  if (!data) return <Card title="Week in review"><PanelState load={load} what="this week" emptyHint="No readings this week yet." onRetry={retry} /></Card>;
  const head = <span className="hx-s">{rangeLabel(w.weekStart, w.weekEnd)} · {w.daysWithData}/7 days</span>;
  if (w.empty) {
    return (
      <Card title="This week" accessory={head}>
        <p className="hx-d">No readings this week yet.</p>
        <p className="hx-k">Once this week has a day or two of data, your week in review appears here.</p>
      </Card>
    );
  }
  return (
    <div className="hx-today">
      <div className="hx-row hx-row--g3">
        {SCORE_ORDER.map((k) => <ScoreCard key={k} m={w.metrics[k]} />)}
      </div>
      <Card title="This week" accessory={head}>
        <ul className="hx-rows" aria-label="What moved">
          {w.focal.map((line) => <li key={line}><span className="hx-k">{line}</span></li>)}
        </ul>
        <Figures className="fx-figures">
          {SIGNAL_ORDER.map((k) => {
            const m = w.metrics[k];
            return <Figure key={k} label={`${m.label} this week`} value={m.thisWeek.n ? `${fmt(k, m.thisWeek.mean)} · ${deltaLine(m)}` : "—"} />;
          })}
        </Figures>
      </Card>
    </div>
  );
}

function ScoreCard({ m }: { m: MetricWeek }) {
  const has = m.thisWeek.n > 0;
  return (
    <Card title={m.label} accessory={<span className="hx-s">{has ? `${m.thisWeek.n} ${m.thisWeek.n === 1 ? "day" : "days"}` : "No days"}</span>}>
      <p className="hx-num hx-num--m">{has ? fmt(m.metric, m.thisWeek.mean) : "—"}</p>
      <p className="hx-k">{has ? `Average this week · ${deltaLine(m)}` : "No readings this week"}</p>
      {m.vsBaseline != null && <p className="hx-s">{m.vsBaseline === 0 ? "On your 4-week baseline" : `${m.metric === "sleep" ? fmt("sleep", Math.abs(m.vsBaseline)) : Math.round(Math.abs(m.vsBaseline) * 10) / 10} ${m.vsBaseline > 0 ? "above" : "below"} your 4-week baseline`}</p>}
      {m.days.some((v) => v != null) && <Sparkline values={m.days} color={COLOR[m.metric]} label={`${m.label}, Monday to Sunday`} format={(v) => fmt(m.metric, v)} />}
    </Card>
  );
}
