/**
 * Prompt 33, mock-ups 07–09: Mindscape, Brain Weather and Threshold as views opened from the Neuro page.
 * Mindscape draws the N6 world with its seed and postcards. Brain Weather and Threshold are concepts: their
 * cards keep the mock-ups' places and show only what is saved today; the rest says what it is waiting for.
 */
import type { ReactNode } from "react";
import type { RecordedSession } from "../../types";
import type { BodyState } from "../../types";
import { useSessionPostcard } from "../../neuro/mindscape/postcards";
import { MindscapeStage } from "../MindscapeStage";
import { NmCard } from "./NmParts";
import { focusCalm, timeOf } from "./NmHome";

export type ConceptId = "mindscape" | "brain-weather" | "threshold";
export const CONCEPTS: Array<{ id: ConceptId; n: number; eyebrow: string; title: string; line: string }> = [
  { id: "mindscape", n: 1, eyebrow: "Concept 1 · Closed-loop world", title: "Mindscape", line: "A living landscape your brain paints and plays in real time. Calm makes the aurora bloom; a wandering mind brings the wind." },
  { id: "brain-weather", n: 2, eyebrow: "Concept 2 · Personal brain map + forecast", title: "Brain Weather", line: "Six weeks of your EEG, learned into a map of your own states — then tomorrow's forecast, from sleep and body." },
  { id: "threshold", n: 3, eyebrow: "Concept 3 · Sleep-onset & lucid training", title: "Threshold", line: "Hold the doorway between awake and asleep: the Muse finds it, Hemi-Sync guides you in, and your night tells you if it worked." },
];
const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Tokyo" });

/** The way in, under Progress: one tile per view. */
export function NmConceptLinks({ onOpen }: { onOpen: (id: ConceptId) => void }) {
  return (
    <section className="nm-sec" aria-labelledby="nm-concepts-t">
      <div className="nm-sec__head"><h2 id="nm-concepts-t" className="nm-sec__title">Explore</h2><span className="nm-sec__line">New ways to train, from the same headset</span></div>
      <div className="nm-concepts">{CONCEPTS.map((c) => <button key={c.id} type="button" className="nm-mode" onClick={() => onOpen(c.id)}><span className="nm-k">Concept {c.n}</span><b>{c.title}</b><span>{c.line}</span></button>)}</div>
    </section>
  );
}

function Head({ id, actions }: { id: ConceptId; actions?: ReactNode }) {
  const c = CONCEPTS.find((x) => x.id === id)!;
  return (
    <header className="nm-concept__head">
      <div><span className="nm-eyebrow" data-tone={id === "threshold" ? "violet" : "mint"}>{c.eyebrow}</span><h1 className="nm-concept__title">{c.title}</h1><p className="nm-concept__line">{c.line}</p></div>
      {actions && <div className="nm-concept__acts">{actions}</div>}
    </header>
  );
}

function Postcard({ s }: { s: RecordedSession }) {
  const url = useSessionPostcard(s.id);
  const calm = focusCalm(s).calm;
  return <figure className="nm-pc"><div className="nm-pc__img">{url ? <img src={url} alt={`Mindscape postcard from ${wd.format(new Date(s.start))}`} /> : <span className="nm-faint">no postcard</span>}</div><figcaption>{wd.format(new Date(s.start))} · {calm ?? "—"}</figcaption></figure>;
}

/** Mock-up 07: the world full width, its seed, what drives it, and the postcards. */
export function NmMindscapeView({ sessions, body, contact, onExit }: { sessions: RecordedSession[]; body: BodyState | null; contact: string; onExit: () => void }) {
  return (
    <section className="nm-concept nm-ms" aria-label="Mindscape">
      <div className="nm-ms__bar"><span className="nm-mute">Neuro · Mindscape</span><span className="nm-chip" data-tone="mint"><i />{contact}</span><button type="button" className="nm-btn" data-size="s" onClick={onExit}>Exit</button></div>
      <div className="nm-ms__stage">
        <MindscapeStage hud="at rest · the world grows while you train" input={{ score: null, inTarget: false, held: false, jaw: false, follow: "brain", breathBpm: null, heartBpm: null, coherence: null, paused: true, reducedMotion: false }} />
        <div className="nm-ms__over">
          <Head id="mindscape" />
          <NmCard title="Tonight's seed" className="nm-ms__seed">
            <div className="nm-chips">
              {body?.recovery != null && <span className="nm-chip">Recovery {Math.round(body.recovery)}%</span>}
              {body?.sleep_minutes != null && <span className="nm-chip">Sleep {Math.floor(body.sleep_minutes / 60)}h {String(Math.round(body.sleep_minutes % 60)).padStart(2, "0")}m</span>}
              {!body && <span className="nm-empty">No NOOP reading yet today.</span>}
            </div>
            <p className="nm-hint">Sleep and recovery will set the palette and pace. Today the world uses its default seed.</p>
          </NmCard>
          <div className="nm-ms__bottom">
          <div className="nm-ms__drives"><span className="nm-mute">What drives the world · 4 Hz</span>
            <div className="nm-chips">{[["α Alpha", "Aurora brightness"], ["θ Theta", "Mist on the lake"], ["β Beta", "Wind on the water"], ["♥ Heart", "Tide, beat by beat"], ["Stillness", "Star clarity"]].map(([k, v]) => <span key={k} className="nm-ms__drive"><b>{k}</b>{v}</span>)}</div>
          </div>
          <div className="nm-ms__cards"><span className="nm-mute">Every session leaves a postcard in your journal</span><div className="nm-ms__pcs">{sessions.slice(0, 4).map((s) => <Postcard key={s.id} s={s} />)}</div></div>
          </div>
        </div>
      </div>
      <p className="nm-hint">Start a Neurofeedback or Biofeedback session and switch the live view to Mindscape to grow it.</p>
    </section>
  );
}

/** Mock-up 08: your state map (sessions so far), tomorrow's forecast (after 21 days) and why. */
export function NmBrainWeatherView({ sessions, body, onCheck, onExit }: { sessions: RecordedSession[]; body: BodyState | null; onCheck: () => void; onExit: () => void }) {
  const pts = sessions.map((s) => ({ s, ...focusCalm(s) })).filter((p): p is typeof p & { focus: number; calm: number } => p.focus != null && p.calm != null);
  const days = new Set(sessions.map((s) => s.start.slice(0, 10))).size;
  const newest = pts[0] ?? null;
  return (
    <section className="nm-concept" aria-label="Brain Weather">
      <Head id="brain-weather" actions={<><button type="button" className="nm-btn" onClick={onCheck}>3-min brain check</button><button type="button" className="nm-btn nm-btn--go" disabled title="Needs the forecast first">Block focus time in Calendar</button><button type="button" className="nm-btn" data-size="s" onClick={onExit}>Exit</button></>} />
      <div className="nm-row nm-row--bw">
        <NmCard title="Your state map" aside={`${pts.length} session${pts.length === 1 ? "" : "s"} · ${days} day${days === 1 ? "" : "s"}`} className="nm-bw__map">
          <div className="nm-bw__plot" role="img" aria-label={`Your sessions by focus (faster waves, right) and calm (steadier, up): ${pts.length} points`}>
            <span className="nm-bw__y">↑ steadier</span>
            {pts.map((p) => <i key={p.s.id} data-now={p === newest ? "" : undefined} style={{ left: `${p.focus}%`, bottom: `${p.calm}%` }} title={`${p.s.start.slice(0, 10)} ${timeOf(p.s.start)}`} />)}
            {newest && <span className="nm-bw__you" style={{ left: `${newest.focus}%`, bottom: `${newest.calm}%` }}>You, {timeOf(newest.s.start)}</span>}
            <span className="nm-bw__x1">← slower waves</span><span className="nm-bw__x2">faster waves →</span>
          </div>
          <p className="nm-hint">One point per session (focus across, calm up). Your states get names — Deep calm, Flow, Sharp, Scattered, Foggy — after about three weeks of daily brain checks.</p>
        </NmCard>
        <div className="nm-col">
          <NmCard title="Tomorrow" aside={<span className="nm-chip" data-tone="none">{Math.min(days, 21)} of 21 days</span>}>
            <div className="nm-bw__bars" aria-hidden="true">{Array.from({ length: 17 }, (_, i) => <i key={i} />)}</div>
            <p className="nm-empty">The focus forecast by hour starts after 21 days of data, with its hit rate shown.</p>
          </NmCard>
          <NmCard title="Why this forecast">
            <div className="nm-pair nm-pair--4">
              <div className="nm-tile"><span>Sleep · NOOP</span><b className="nm-num">{body?.sleep_minutes != null ? `${Math.floor(body.sleep_minutes / 60)}h ${String(Math.round(body.sleep_minutes % 60)).padStart(2, "0")}m` : "—"}</b></div>
              <div className="nm-tile"><span>HRV</span><b className="nm-num">{body?.hrv_ms != null ? `${Math.round(body.hrv_ms)} ms` : "—"}</b><small className="nm-delta">{body?.recovery != null ? `recovery ${Math.round(body.recovery)}%` : ""}</small></div>
              <div className="nm-tile"><span>Brain check</span><b className="nm-num">—</b><small className="nm-mute">not taken today</small></div>
              <div className="nm-tile"><span>Today mood</span><b className="nm-num">—</b><small className="nm-mute">no check-in</small></div>
            </div>
            <p className="nm-hint">Links like "after 7h+ sleep, Sharp is 2× as likely" appear once there is enough data behind them.</p>
          </NmCard>
        </div>
      </div>
    </section>
  );
}

/** Mock-up 09: last night falling asleep, the night from the strap, what you said at the threshold, tonight's plan, 14 nights. */
export function NmThresholdView({ recovery, onExit }: { recovery: number | null; onExit: () => void }) {
  return (
    <section className="nm-concept" aria-label="Threshold">
      <Head id="threshold" actions={<><button type="button" className="nm-btn nm-btn--go" data-tone="violet" disabled title="The Threshold session isn't built yet">Start tonight · 30 min</button><button type="button" className="nm-btn" data-size="s" onClick={onExit}>Exit</button></>} />
      <div className="nm-row nm-row--bw">
        <NmCard title="Last night · falling asleep" aside={<span className="nm-legend"><span><i />Alpha · back of head</span><span><i data-k="theta" />Theta</span></span>}>
          <p className="nm-empty nm-th__empty">No sleep-onset session recorded yet. Alpha fading and theta rising, the cues and the moment you fell asleep show here after your first Threshold night.</p>
          <div className="nm-sub__head"><h3 className="nm-sub__title">Then the night · NOOP strap</h3></div>
          <p className="nm-empty">The strap's sleep stages for that night join here the morning after.</p>
        </NmCard>
        <div className="nm-col">
          <NmCard title="Caught at the threshold"><p className="nm-empty">What you say at a micro-wake is recorded and saved to the journal. Nothing yet.</p></NmCard>
          <NmCard title="Tonight's plan">
            <div className="nm-chips"><span className="nm-chip" data-tone="violet">Hemi-Sync Focus 10</span><span className="nm-chip" data-tone="violet">Cue at theta</span><span className="nm-chip" data-tone="violet">Intention: your own words</span><span className="nm-chip" data-tone={recovery != null && recovery < 40 ? "copper" : "violet"}>Skip if recovery &lt; 40%{recovery != null ? ` · today ${Math.round(recovery)}%` : ""}</span></div>
          </NmCard>
          <NmCard title="Last 14 nights"><p className="nm-empty">Minutes to fall asleep and lucid nights fill in from your Threshold nights and your lucid log.</p></NmCard>
        </div>
      </div>
    </section>
  );
}
