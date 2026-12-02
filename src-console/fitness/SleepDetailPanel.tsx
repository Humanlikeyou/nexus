import { useState } from "react";
import type { Hypnogram } from "../bridge";
import { formatMinutes } from "../lib/format";
import type { NoopDailyMetric } from "../types";
import { Meter, More, Select, StatTile } from "../ui";
import { loadHypnogram, useLoad } from "./noopData";
import { PanelState, SampleTag } from "./PanelState";
import { HpCard } from "./Round3";
import { hrOverlay, type HrOverlay } from "./sleepRound2";
import { useHrOver } from "./SleepRound2Cards";
import { STAGE_LABEL, STAGE_ORDER, hypnogramModel, nightOptions, type HypnoModel } from "./sleepDetailModel";

const ROW_H = 28;

/** design-1202 round 2: `hr` adds the night's heart rate as a line over the stages (absent when not given). */
export function HypnogramChart({ model, hr }: { model: HypnoModel; hr?: HrOverlay | null }) {
  const h = ROW_H * STAGE_ORDER.length;
  const mid = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).format(new Date(((model.startSec + model.endSec) / 2) * 1000));
  return (
    <div className="fx-hypno">
      <ul className="fx-hypno__rows" aria-hidden="true">{STAGE_ORDER.map((s) => <li key={s}>{STAGE_LABEL[s]}</li>)}</ul>
      <div className="fx-hypno__plot">
        <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" height={h} role="img" aria-label={hr ? `${model.summary} Heart rate ${hr.lo} to ${hr.hi} bpm, average ${hr.avg}.` : model.summary}>
          {STAGE_ORDER.map((s, i) => <line key={s} className="fx-hypno__grid" x1="0" x2="100" y1={i * ROW_H + ROW_H / 2} y2={i * ROW_H + ROW_H / 2} />)}
          {model.blocks.map((b, i) => <rect key={i} className="fx-hypno__block" data-stage={b.stage} x={b.x} width={Math.max(b.w, .25)} y={b.row * ROW_H + 4} height={ROW_H - 8} rx=".6" />)}
          {hr && <polyline className="hx-hypno-hr" points={hr.points} />}
        </svg>
        <div className="fx-hypno__axis" aria-hidden="true"><span>{model.bed}</span><span>{mid}</span><span>{model.wake}</span></div>
      </div>
    </div>
  );
}

function StageBreakdown({ model }: { model: HypnoModel }) {
  const order = ["deep", "rem", "light", "awake"] as const;
  return (
    <div className="fx-block">
      <h3 className="fx-h">Time in each stage</h3>
      <Meter label="Time in each sleep stage" format={formatMinutes} segments={order.map((k) => ({ label: STAGE_LABEL[k], value: model.minutes[k], color: `var(--data-sleep-${k})` }))} />
      <ul className="fx-legend">
        {order.map((k) => <li key={k}><i style={{ background: `var(--data-sleep-${k})` }} aria-hidden="true" />{STAGE_LABEL[k]} <span className="fx-num">{formatMinutes(model.minutes[k])} · {Math.round(model.pct[k])}%</span></li>)}
      </ul>
    </div>
  );
}

/** Fitness › Sleep › Sleep stages (0017 #2): a night's hypnogram from noop_hypnogram. Round 4 (Taisun's pick 5b):
 * the "Last 14 nights" charts are gone; Last 14 days in Insights › Trends has the same nights. */
export function SleepDetailPanel({ days }: { days: readonly NoopDailyMetric[] }) {
  const nights = nightOptions(days, 14);
  const [picked, setPicked] = useState<string>("");
  const day = picked && nights.some((n) => n.day === picked) ? picked : "";
  const [load, retry] = useLoad(() => loadHypnogram(day || undefined), `hypno-${day}`);
  const hypno: Hypnogram | null = load.state === "live" || load.state === "sample" ? load.value : null;
  const model = hypno ? hypnogramModel(hypno) : null;
  // design-1202 round 2: the night's heart rate from the health store (live data only; never in sample mode).
  const hrPts = useHrOver(load.state === "live" && model ? model.startSec : null, load.state === "live" && model ? model.endSec : null);
  const hr = model && hrPts ? hrOverlay(hrPts, model.startSec, model.endSec, ROW_H * STAGE_ORDER.length) : null;
  const night = days.find((d) => d.day === (hypno?.day ?? (day || nights[0]?.day)));
  const tagged = load.state === "sample";
  return (
    <HpCard title="Sleep stages" domain="sleep" className="hp-stages"
      note={<>{tagged && <SampleTag />}{nights.length > 0 && <Select label="Night to show" hideLabel size="small" variant="menu" value={day} onChange={(e) => setPicked(e.target.value)} options={[{ value: "", label: "Latest night" }, ...nights.map((n) => ({ value: n.day, label: n.label }))]} />}</>}>
      {!model && <PanelState load={load.state === "live" || load.state === "sample" ? { state: "empty" } : load} what="sleep stages" emptyHint="Stage timing appears once NOOP has stored stages for the night." onRetry={retry} />}
      {model && (
        <>
          <HypnogramChart model={model} hr={hr} />
          <p className="hp-text">{model.bed} to {model.wake} · {model.awakenings} {model.awakenings === 1 ? "awakening" : "awakenings"}{hr && <> · <span className="hx-hypno-hr-key" aria-hidden="true" />heart rate {hr.lo}–{hr.hi} bpm, average {hr.avg}</>}</p>
          <StageBreakdown model={model} />
          {day && <div className="fx-tiles">
            <StatTile label="Time asleep" value={night?.totalSleepMin ? formatMinutes(night.totalSleepMin) : null} />
            <StatTile label="Efficiency" value={night?.efficiency ? `${Math.round(night.efficiency * 100)}` : null} unit="%" />
            <StatTile label="Resting HR" value={night?.restingHr ? String(Math.round(night.restingHr)) : null} unit="bpm" />
            <StatTile label="HRV" value={night?.avgHrv ? String(Math.round(night.avgHrv)) : null} unit="ms" />
          </div>}
          {/* Decision 0057: NOOP scores the stages itself; they are an estimate, not WHOOP's own staging. */}
          <p className="hp-empty">{tagged ? "Sample stages." : "Stages estimated by NOOP from the strap's data, not WHOOP's own sleep staging."}</p>
          <More label="Stage timeline as text">
            <ol className="fx-timeline">
              {model.blocks.map((b, i) => <li key={i}>{b.start} to {b.end}: {STAGE_LABEL[b.stage]}, {formatMinutes(b.minutes)}</li>)}
            </ol>
          </More>
        </>
      )}
    </HpCard>
  );
}
