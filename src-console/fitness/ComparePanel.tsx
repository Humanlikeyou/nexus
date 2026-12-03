import { useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RrRecent_Serialize, RrStatus_Serialize, StoreSummary } from "../bindings.gen";
import { tachogram } from "./rhythmModel";
import "./health2.css";
import { Badge, Card, Figure, Figures, SegmentedControl, Select, Toggle } from "../ui";
import type { NoopMetricKey } from "../types";
import { failureState, loadTrends, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { OverlayChart } from "./MorePages";
import { pairUp, pearson, relationWords } from "./noopPagesModel";
import { METRICS, METRIC_BY_KEY, RANGES, endDay, windowSeries, type RangeValue } from "./trendsModel";

const OPTS = METRICS.map((m) => ({ value: m.key, label: m.label }));

/** Fitness › Compare (NOOP › Insights › Compare + Rhythm summary). */
export function ComparePanel() {
  const [load, retry] = useLoad(loadTrends, "compare");
  const [a, setA] = useState<NoopMetricKey>("sleep_total_min");
  const [b, setB] = useState<NoopMetricKey>("recovery");
  const [range, setRange] = useState<RangeValue>("90");
  const [lag, setLag] = useState(true);
  const data = load.state === "live" || load.state === "sample" ? load.value : null;
  const days = RANGES.find((r) => r.value === range)!.days;
  const ra = data?.[a], rb = data?.[b];
  const ready = ra?.status === "ready" && rb?.status === "ready";
  const end = ready ? endDay([ra.points, rb.points]) : null;
  const sa = ready ? windowSeries(METRIC_BY_KEY[a], ra.points, days + (lag ? 1 : 0), end) : [];
  const sb = ready ? windowSeries(METRIC_BY_KEY[b], rb.points, days + (lag ? 1 : 0), end) : [];
  const pairs = pairUp(sa, sb, lag ? 1 : 0);
  const r = pearson(pairs);
  return (
    <div className="fx" data-tab="compare">
      <Card title="Compare" accessory={<SegmentedControl label="Compare range" size="small" value={range} options={RANGES.map(({ value, label }) => ({ value, label }))} onChange={setRange} />}>
        {!data && <PanelState load={load} what="metrics to compare" emptyHint="Compare fills in once there's some history." onRetry={retry} />}
        {data && <>
          <div className="fx-form">
            <Select label="First metric" options={OPTS} value={a} onChange={(e) => setA(e.target.value as NoopMetricKey)} />
            <Select label="Second metric" options={OPTS} value={b} onChange={(e) => setB(e.target.value as NoopMetricKey)} />
            <Toggle checked={lag} onCheckedChange={setLag}>Second metric on the next day</Toggle>
          </div>
          <p className="fx-muted" role="status">{relationWords(r, METRIC_BY_KEY[a].label, METRIC_BY_KEY[b].label, lag)}</p>
          {pairs.length > 1 && <>
            <OverlayChart a={pairs.map((p) => p.a)} b={pairs.map((p) => p.b)} aLabel={METRIC_BY_KEY[a].label} bLabel={`${METRIC_BY_KEY[b].label}${lag ? " next day" : ""}`} />
            <p className="fx-muted">{pairs.length} days have both readings.</p>
          </>}
        </>}
      </Card>
      <RhythmCard />
    </div>
  );
}

async function readOr<T>(f: () => Promise<T>): Promise<Load<T>> { try { return { state: "live", value: await f() }; } catch (e) { return { state: failureState(e) }; } }

/** NOOP › Insights › Rhythm: beat-to-beat (R-R) data status, and the newest five minutes beat by beat. */
export function RhythmCard() {
  const [load, retry] = useLoad(() => readOr(() => bound.noopRrStatus()), "rr");
  const [recent] = useLoad(() => readOr(() => bound.noopRrRecent(5)), "rr-recent");
  const s: RrStatus_Serialize | null = load.state === "live" ? load.value : null;
  const r: RrRecent_Serialize | null = recent.state === "live" ? recent.value : null;
  const t = r ? tachogram(r.beats) : null;
  return (
    <Card title="Rhythm (beat to beat)" accessory={s ? <Badge tone={s.available ? "success" : "neutral"}>{s.available ? "Has beats" : "No beats yet"}</Badge> : undefined}>
      {!s && <PanelState load={load} what="beat-to-beat data" emptyHint="Beat-to-beat data comes from the strap." onRetry={retry} />}
      {s && <Figures className="fx-figures"><Figure label="Beats in the last 24 h" value={s.beatsLast24h.toLocaleString("en-US")} /><Figure label="Newest beat" value={s.newestRrAt ? new Date(s.newestRrAt).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST" : "—"} /><Figure label="From" value={s.source} /></Figures>}
      {s && t && r && <figure className="hx-tacho">
        <svg viewBox="0 0 100 55" preserveAspectRatio="none" role="img" aria-label={`Beat-to-beat intervals, ${t.n} beats over the last ${t.minutes} minutes before the newest beat, ${t.lo} to ${t.hi} ms, about ${t.bpm} bpm${r.rmssdMs != null ? `, RMSSD ${Math.round(r.rmssdMs)} ms` : ""}`}>
          <polyline className="hx-tacho__line" points={t.points} />
        </svg>
        <figcaption className="fx-muted">Each point is one heartbeat interval: {t.lo}–{t.hi} ms over {t.minutes} min, about {t.bpm} bpm{r.rmssdMs != null ? ` · RMSSD ${Math.round(r.rmssdMs)} ms` : ""}.</figcaption>
      </figure>}
      {s && r && !t && <p className="fx-muted">No beats to draw yet: the newest five minutes hold fewer than two clean intervals.</p>}
    </Card>
  );
}

const SOURCE_OF: Array<[RegExp, string]> = [[/^(hrSample|rrInterval|gravity|raw|battery|skin|spo2|temp|imu|event)/i, "WHOOP strap"], [/^(lab|lift)/i, "Lab Book and lifting"], [/^(journal)/i, "Journal"], [/^(workout)/i, "Workouts"], [/^(sleep|daily|metric|cycle|recovery)/i, "NOOP scoring"]];
export const sourceOf = (table: string) => SOURCE_OF.find(([re]) => re.test(table))?.[1] ?? "Other";

/** NOOP › Data & App › Your Data, Fused: where every record in the health store comes from. */
export function FusedCard() {
  const [load, retry] = useLoad(() => readOr(() => bound.noopStoreSummary()), "fused");
  const s: StoreSummary | null = load.state === "live" ? load.value : null;
  const groups = new Map<string, number>();
  for (const t of s?.tables ?? []) groups.set(sourceOf(t.name), (groups.get(sourceOf(t.name)) ?? 0) + t.rows);
  return (
    <Card title="Your data, fused">
      {!s && <PanelState load={load} what="the health store" emptyHint="Use Import all history in Settings › Health data first." onRetry={retry} />}
      {s && <>
        <p className="fx-muted">{s.owner === "amara" ? "Amara's own copy" : "NOOP's store (read-only)"} · {(s.bytes / 1e9).toFixed(1)} GB</p>
        <ul className="fx-list" aria-label="Records by source">{[...groups.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => <li key={k} className="fx-item"><div className="fx-item__head"><h3 className="fx-item__title">{k}</h3><span className="fx-item__when">about {n.toLocaleString("en-US")} records</span></div></li>)}</ul>
      </>}
    </Card>
  );
}

/** NOOP › Data & App › Automations: strap double-tap, wrist on/off and inactivity buzz. Strap-only, so gated. */
export function AutomationsCard({ strapOn }: { strapOn: boolean }) {
  return (
    <Card title="Automations" accessory={<Badge tone="neutral">{strapOn ? "Available" : "Off"}</Badge>}>
      <p className="fx-muted">{strapOn ? "Strap gestures and buzzes run while Amara owns the strap." : "These react to the strap (double-tap, taking it off, sitting too long), so they stay off while NOOP owns the strap."}</p>
      <div className="fx-form" aria-disabled={!strapOn}>
        <Toggle checked={false} disabled={!strapOn} onCheckedChange={() => undefined}>Double-tap the strap to log a moment</Toggle>
        <Toggle checked={false} disabled={!strapOn} onCheckedChange={() => undefined}>Lock the Mac when the strap comes off</Toggle>
        <Toggle checked={false} disabled={!strapOn} onCheckedChange={() => undefined}>Buzz after an hour of sitting</Toggle>
      </div>
    </Card>
  );
}
