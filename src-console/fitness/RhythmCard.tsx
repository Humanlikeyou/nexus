// Fitness › Body › Health monitor › Rhythm (NOOP Insights › Rhythm): an experimental picture of beat-to-beat
// timing. The newest five minutes as a tachogram, then last night: a neutral regularity chip, the Poincaré
// scatter, descriptive stats, RMSSD and coverage, how it's measured, the disclaimer and a CSV of the windows.
// Never a diagnosis, never alarm colours. Shown only here (Compare two is just the overlay).
import { Download } from "lucide-react";
import { useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { RhythmNight_Serialize, RrRecent_Serialize, RrStatus_Serialize } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Badge, Button, Card, Figure, Figures, More } from "../ui";
import { failureState, useLoad, type Load } from "./noopData";
import { PanelState } from "./PanelState";
import { jstDay } from "./noopPagesModel";
import { confidenceText, emptyCopy, fixed, pct, poincareXY, REGULARITY_DETAIL, REGULARITY_WORD, regularityOf, rhythmCsv, tachogram } from "./rhythmModel";
import "./health2.css";
import "./rhythm.css";

async function readOr<T>(f: () => Promise<T>): Promise<Load<T>> { try { return { state: "live", value: await f() }; } catch (e) { return { state: failureState(e) }; } }

const jst = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) + " JST";
const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

export function RhythmCard() {
  const [load, retry] = useLoad(() => readOr(() => bound.noopRrStatus()), "rr");
  const [recent] = useLoad(() => readOr(() => bound.noopRrRecent(5)), "rr-recent");
  const [nightLoad, nightRetry] = useLoad(() => readOr(() => bound.noopRhythmNight()), "rr-night");
  const s: RrStatus_Serialize | null = load.state === "live" ? load.value : null;
  const r: RrRecent_Serialize | null = recent.state === "live" ? recent.value : null;
  const night: RhythmNight_Serialize | null = nightLoad.state === "live" ? nightLoad.value : null;
  const t = r ? tachogram(r.beats) : null;
  return (
    <Card title="Rhythm" accessory={<Badge tone="neutral">Experimental</Badge>}>
      <p className="fx-muted">An experimental picture of your beat-to-beat timing.</p>
      {!s && <PanelState load={load} what="beat-to-beat data" emptyHint="Beat-to-beat data comes from the strap." onRetry={retry} />}
      {s && <Figures className="fx-figures"><Figure label="Beats in the last 24 h" value={s.beatsLast24h.toLocaleString("en-US")} /><Figure label="Newest beat" value={s.newestRrAt ? jst(s.newestRrAt) : "—"} /><Figure label="From" value={s.source} /></Figures>}
      {s && t && r && <figure className="hx-tacho">
        <svg viewBox="0 0 100 55" preserveAspectRatio="none" role="img" aria-label={`Beat-to-beat intervals, ${t.n} beats over the last ${t.minutes} minutes before the newest beat, ${t.lo} to ${t.hi} ms, about ${t.bpm} bpm${r.rmssdMs != null ? `, RMSSD ${Math.round(r.rmssdMs)} ms` : ""}`}>
          <polyline className="hx-tacho__line" points={t.points} />
        </svg>
        <figcaption className="fx-muted">Each point is one heartbeat interval: {t.lo}–{t.hi} ms over {t.minutes} min, about {t.bpm} bpm{r.rmssdMs != null ? ` · RMSSD ${Math.round(r.rmssdMs)} ms` : ""}.</figcaption>
      </figure>}
      {s && r && !t && <p className="fx-muted">No beats to draw yet: the newest five minutes hold fewer than two clean intervals.</p>}
      {s && <LastNight load={nightLoad} night={night} onRetry={nightRetry} />}
      <More label="How this is measured">
        <p className="fx-muted">During quiet, still, resting windows of the last main sleep, Amara looks at the timing between your heartbeats (R-R intervals) and draws their Poincaré scatter, using NOOP&apos;s method. Each 5-minute window needs at least 60 intervals, a still wrist and a resting rate of 40–110 bpm. From the cloud it computes the short and long axes (SD1, SD2) and a few plain regularity numbers. Movement and noisy windows are skipped, not shown. These are transparent, published descriptive statistics: a picture of your timing, never a clinical measurement.</p>
      </More>
      <p className="fx-muted hx-rhythm__note">Experimental wellness visualization: not a diagnosis, not an ECG, and not a medical device. It cannot detect any heart condition. Beat-to-beat variation has many ordinary, benign causes. If you feel unwell or are worried, contact a qualified professional; in an emergency, your local emergency service. Everything is computed on this Mac.</p>
    </Card>
  );
}

export function LastNight({ load, night, onRetry }: { load: Load<RhythmNight_Serialize>; night: RhythmNight_Serialize | null; onRetry: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  if (!night) return <PanelState load={load} what="last night's rhythm" emptyHint="Last night's rhythm shows after a synced night." onRetry={onRetry} />;
  if (night.state === "no_store" || night.state === "no_night") {
    return <section className="hx-rhythm" aria-label="Last night"><h3 className="hx-rhythm__h">Last night</h3><p className="fx-muted">{night.state === "no_store" ? "The health store can't be read right now." : "No main sleep (3 hours or more) in the last two weeks yet."}</p></section>;
  }
  const label = regularityOf(night.overall);
  const h = night.headline;
  const span = night.nightStart != null && night.nightEnd != null ? `${clock(night.nightStart)}–${clock(night.nightEnd)}` : "";
  const save = () => void bound.noopSaveCsv(`amara-rhythm-${jstDay(new Date())}.csv`, rhythmCsv(night)).then((p) => setMsg(p ? `Saved to ${p}` : null), (e) => setMsg(friendlyError(e, "Couldn't save the file. Try again in a moment.", "rhythm csv")));
  const head = <div className="hx-flex"><h3 className="hx-rhythm__h">Last night</h3>{span && <span className="fx-muted">{span}</span>}<span className="hx-sp" />{night.state === "ready" && <Badge tone="neutral">{confidenceText(h, night.readableWindows)}</Badge>}</div>;
  if (night.state !== "ready" || night.poincare.length === 0) {
    const e = emptyCopy(night.emptyReason);
    return (
      <section className="hx-rhythm" aria-label="Last night">
        {head}
        <p className="hx-d">{e.title}</p>
        <p className="fx-muted">{e.message}</p>
        {night.beats > 0 && <Figures className="fx-figures"><Figure label="RMSSD (whole night)" value={night.rmssdMs != null ? `${Math.round(night.rmssdMs)} ms` : "—"} /><Figure label="Coverage" value={night.coveragePct != null ? `${Math.round(night.coveragePct)}%` : "—"} /></Figures>}
      </section>
    );
  }
  const xy = poincareXY(night.poincare);
  return (
    <section className="hx-rhythm" aria-label="Last night">
      {head}
      <span className="hx-rhythm__chip" data-label={label}>{REGULARITY_WORD[label]}</span>
      <p className="fx-muted">{REGULARITY_DETAIL[label]}</p>
      <div className="hx-rhythm__row">
        <figure className="hx-rhythm__plot">
          <svg viewBox="0 0 100 100" role="img" aria-label={`Beat-to-beat scatter, ${night.poincareTotal.toLocaleString("en-US")} pairs of successive intervals from ${night.readableWindows} quiet ${night.readableWindows === 1 ? "window" : "windows"}, 300 to 1500 ms on both axes.`}>
            <line x1="0" y1="100" x2="100" y2="0" className="hx-rhythm__diag" />
            {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="0.7" className="hx-rhythm__dot" />)}
          </svg>
          <figcaption className="fx-muted">Each dot pairs one heartbeat interval with the next. A tight line along the diagonal means a steady beat; a rounder, more spread-out cloud means the timing varied more.{night.poincare.length < night.poincareTotal ? ` Showing ${night.poincare.length.toLocaleString("en-US")} of ${night.poincareTotal.toLocaleString("en-US")} pairs, evenly spaced.` : ""}</figcaption>
        </figure>
        <Figures className="hx-rhythm__stats">
          <Figure label="Beat-to-beat variation" value={pct(h?.normRmssd)} />
          <Figure label="Extra or skipped beats" value={pct(h?.ectopicFraction)} />
          <Figure label="Short axis (SD1)" value={`${fixed(h?.sd1, 0)} ms`} />
          <Figure label="Long axis (SD2)" value={`${fixed(h?.sd2, 0)} ms`} />
          <Figure label="Cloud shape (SD1:SD2)" value={fixed(h?.sd1sd2, 2)} />
          <Figure label="Beats read" value={h ? h.nBeats.toLocaleString("en-US") : "—"} />
          <Figure label="RMSSD (whole night)" value={night.rmssdMs != null ? `${Math.round(night.rmssdMs)} ms` : "—"} />
          <Figure label="Coverage" value={night.coveragePct != null ? `${Math.round(night.coveragePct)}%` : "—"} />
        </Figures>
      </div>
      <p className="fx-muted">{night.readableWindows} of {night.windows.length} five-minute windows were quiet and clean enough to read{night.truncated ? " (the night was long, so only its first part was read)" : ""}.</p>
      <span className="fx-import"><Button variant="secondary" size="small" icon={Download} onClick={save}>Export CSV</Button>{msg && <span className="fx-muted" role="status">{msg}</span>}</span>
    </section>
  );
}
