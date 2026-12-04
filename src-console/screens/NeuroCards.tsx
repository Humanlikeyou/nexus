import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NeuroBrainRing } from "../design1118/three/NeuroBrainRing";
import { NeuroLiveRing } from "../design1118/three/NeuroLiveRing";
import { sessionShares, usualBandRanges, usualSummary } from "../design1118/three/neuroData";
import { glOk } from "../design1118/three/stage";
import { NeuroWave, UsualChip } from "../design1118/MuseJourney";
import "../design1118/design1118.css";
import { GOALS, NOTES_KEY, SENSORS, goalOf, parseNotes, suggestedStrategy, type NfNote } from "../neuro/goals";
import { BAND_KEYS, type BandKey } from "../neuro/bandHistory";
import { FIT_LABEL, type ChannelFit } from "../neuro/training";
import { SETTINGS_LIMITS } from "../neuro/protocolConfig";
import { score, type SessionWithSamples } from "../neuro/sessionSamples";
import type { useTraining } from "../neuro/useTraining";
import { loadKv } from "../bridge";
import { dateTime } from "../lib/format";
import { parseBodyContext } from "../lib/noop";
import { hoursMinutes } from "../lib/mindBodyDeep";
import { Sparkline } from "../ui";
import "../neuro/Recordings.css";
import "./MindBodyScreen.css";
import "./NeuroCards.css";

/* Round 4 mock-ups 15 and 18 (decision 0081): the Neuro page with every feature on it. Every number is read from
   the headset, the protocol settings, saved sessions or NOOP; with no reading a card says so instead of showing one. */

type Training = ReturnType<typeof useTraining>;
const DASH = "—";
const BAND_NAME: Record<BandKey, string> = { delta: "Delta", theta: "Theta", alpha: "Alpha", beta: "Beta", gamma: "Gamma" };
const BAND_SYMBOL: Record<BandKey, string> = { delta: "δ", theta: "θ", alpha: "α", beta: "β", gamma: "γ" };
/** A protocol's reward band label → the display band it falls in (SMR 12–15 Hz and both Betas are Beta). */
const REWARD_BAND: Record<string, BandKey> = { Alpha: "alpha", Theta: "theta", SMR: "beta", "Low Beta": "beta", "High Beta": "beta" };
const minutes = (secs: number) => Math.max(1, Math.round(secs / 60));
const pct = (v: number | null) => (v == null ? DASH : `${Math.round(v)}%`);
const whole = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

/** Bands the chosen protocol rewards (none for "Just record"). */
export function trainedBands(training: Training): BandKey[] {
  const p = training.protocols.find((x) => x.id === training.protocolId);
  return p ? [...new Set((p.rewardBands ?? []).map((b) => REWARD_BAND[b.label]).filter((k): k is BandKey => !!k))] : [];
}

/** Three planned lengths around the protocol default, inside the allowed range, plus the saved one. */
export function lengthOptions(defaultMin: number, current: number | null): number[] {
  const [lo, hi] = SETTINGS_LIMITS.durationMin;
  const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
  return [...new Set([clamp(defaultMin - 5), clamp(defaultMin), clamp(defaultMin + 10), ...(current != null ? [clamp(current)] : [])])].sort((a, b) => a - b);
}

/** The headline number of one session: time in target when it trained, else calm. */
export function sessionScore(s: SessionWithSamples): { value: number | null; kind: "target" | "calm" } {
  const target = s.summary.time_in_target_pct;
  if (typeof target === "number" && Number.isFinite(target)) return { value: target, kind: "target" };
  const calm = s.summary.calm_pct ?? score(s.summary.avg_relaxation, s.summary.score_scale);
  return { value: typeof calm === "number" && Number.isFinite(calm) ? calm : null, kind: "calm" };
}

/** Calm per minute (mean of the session's calm series inside each minute). */
export function calmByMinute(s: SessionWithSamples): number[] {
  const smp = s.samples;
  if (!smp || !(smp.stepSecs > 0) || smp.calm.length < 2) return [];
  const per = Math.max(1, Math.round(60 / smp.stepSecs));
  const out: number[] = [];
  for (let i = 0; i < smp.calm.length; i += per) {
    const xs = smp.calm.slice(i, i + per);
    out.push(xs.reduce((a, b) => a + b, 0) / xs.length);
  }
  return out;
}

/** A small tile: the value and where it sits against his usual (middle half of his last sessions). Never invents a range. */
function UsualTile({ label, value, usual }: { label: string; value: number | null; usual: { lo: number; hi: number } | null }) {
  const v = value == null ? null : Math.round(value);
  const mark = v == null || !usual ? "" : v > usual.hi ? "▲ " : v < usual.lo ? "▼ " : "";
  return (
    <div className="nx-tile nx-utile"><span className="mb-face__note">{label}</span>
      <b className="nx-num">{v ?? DASH} <small className="mb-face__note">{usual ? `${mark}usual ${Math.round(usual.lo)}–${Math.round(usual.hi)}` : "usual after 3 sessions"}</small></b></div>
  );
}

/** The newest "What helped?" note (the same list Neuro's summary step writes). */
function useLastNote(): NfNote | null {
  const [note, setNote] = useState<NfNote | null>(null);
  useEffect(() => { let alive = true; loadKv(NOTES_KEY).then((raw) => { if (alive) setNote(parseNotes(raw)[0] ?? null); }, () => undefined); return () => { alive = false; }; }, []);
  return note;
}

/** A section title on the page, as in mock-up 15: eyebrow, 27 px title, one short line. */
export function NxSection({ id, eyebrow, title, line, tone, plain }: { id: string; eyebrow?: string; title: string; line?: ReactNode; tone?: "cal" | "nf" | "bf"; /** The section's first card already has this heading: show the title, skip the duplicate h2. */ plain?: boolean }) {
  return (
    <div className="nx-sec" data-tone={tone}>
      {eyebrow && <span className="nx-eyebrow nx-sec__eyebrow">{eyebrow}</span>}
      {plain ? <p id={id} className="nx-sec__title">{title}</p> : <h2 id={id} className="nx-sec__title">{title}</h2>}
      {line && <p className="nx-sec__line">{line}</p>}
    </div>
  );
}

export function Seg<T extends string | number>({ label, value, options, onChange, disabled, small }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; disabled?: boolean; small?: boolean }) {
  return (
    <div className="nx-seg" data-size={small ? "small" : undefined} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} data-on={o.value === value ? "" : undefined} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

type SensorRead = { text: string; tone: "good" | "mid" | "none" };
function sensorReads(fit: Record<string, ChannelFit> | undefined, last: SessionWithSamples | null): { reads: SensorRead[]; source: string | null } {
  if (fit && Object.keys(fit).length) {
    return { source: "Live", reads: SENSORS.map(({ channel }) => { const f = fit[channel] ?? "none"; return { text: FIT_LABEL[f].replace(" contact", ""), tone: f === "good" ? "good" : f === "none" ? "none" : "mid" }; }) };
  }
  const contact = last?.samples?.contact;
  if (contact && Object.keys(contact).length) {
    return { source: "From your last session", reads: SENSORS.map(({ channel }) => { const v = contact[channel as keyof typeof contact]; return typeof v === "number" ? { text: `${Math.round(v)}% good`, tone: v >= 80 ? "good" : "mid" } : { text: "No reading", tone: "none" }; }) };
  }
  return { source: null, reads: SENSORS.map(() => ({ text: "Read at start", tone: "none" })) };
}

/** The session path every session follows (mock-up 18): calibration first, then brain and body feedback, then the rest. */
export function SessionPath({ trainMin, training }: { trainMin: number | null; training: boolean }) {
  return (
    <ol className="nx-path" aria-label="How this session runs">
      <li data-tone="cal">1 · Calibration · eyes open + closed</li>
      <li data-tone="nf">2 · {training ? "Neurofeedback" : "Recording"} · {trainMin ? `${trainMin} min` : "until you stop"}</li>
      <li data-tone="bf">3 · Biofeedback alongside</li>
      <li>4 · After-session rest</li>
    </ol>
  );
}

export function StartCard({ training, deviceName, connected, last, action, hint, skip, children, busy, kindPicker }: {
  training: Training; deviceName: string; connected: boolean; last: SessionWithSamples | null;
  action: ReactNode; hint?: ReactNode; skip?: ReactNode; children?: ReactNode; busy: boolean;
  /** Decision 0082: Neurofeedback | Biofeedback, under the title. */
  kindPicker?: ReactNode;
}) {
  const protocol = training.protocols.find((p) => p.id === training.protocolId) ?? null;
  const goal = protocol ? goalOf(protocol.id) : null;
  const settings = protocol ? training.settingsFor?.(protocol.id) ?? null : null;
  const { reads, source } = sensorReads(training.state.fit, last);
  const lengths = protocol ? lengthOptions(protocol.defaultDurationMin, settings?.durationMin ?? null) : [];
  const setLength = (m: number) => { if (protocol && settings) void training.saveSettings(protocol.id, { ...settings, durationMin: m }); };
  const lastNote = useLastNote();
  const variants = goal && goal.protocolIds.length > 1 ? goal.protocolIds.map((id) => ({ value: id, label: training.protocols.find((p) => p.id === id)?.name ?? id })) : null;
  return (
    <section className="mb-section nx-card nx-start" data-area="start" aria-labelledby="nx-start">
      <div className="mb-section__head"><h2 id="nx-start" className="mb-section__title nx-start__title">Start a session</h2><span className="mb-face__aside">{connected ? deviceName : "No headset connected"}</span></div>
      {kindPicker}
      <div className="nx-sensors" role="group" aria-label={`Sensor contact${source ? `, ${source.toLowerCase()}` : ""}`}>
        {SENSORS.map((s, i) => (
          <div key={s.channel} className="nx-sensor"><span className="nx-eyebrow">{s.name}</span><span className="nx-st" data-tone={reads[i].tone}><i aria-hidden="true" />{reads[i].text}</span></div>
        ))}
      </div>
      {source && <p className="mb-face__note nx-sensors__src">{source}</p>}
      <div className="nx-pick__col"><span className="mb-face__k">What would you like from this session?</span>
        <Seg label="Goal" disabled={busy} value={goal?.id ?? "record"} options={[...GOALS.map((g) => ({ value: g.id, label: g.title })), { value: "record", label: "Just record" }]}
          onChange={(id) => training.setProtocolId(id === "record" ? "off" : GOALS.find((g) => g.id === id)!.protocolIds[0])} />
      </div>
      <div className="nx-pick">
        <div className="nx-pick__col"><span className="mb-face__k">Session type</span>
          {variants && protocol ? <Seg small label="Session type" disabled={busy} value={protocol.id} options={variants} onChange={training.setProtocolId} />
            : <p className="mb-face__note nx-pick__none">{protocol ? protocol.name : "Records your session with no feedback"}</p>}
        </div>
        <div className="nx-pick__col"><span className="mb-face__k">How long</span>
          {protocol && settings ? <Seg small label="Session length" disabled={busy} value={settings.durationMin} options={lengths.map((m) => ({ value: m, label: `${m} min` }))} onChange={setLength} />
            : <p className="mb-face__note nx-pick__none">Until you stop it</p>}
        </div>
      </div>
      {protocol && (
        <div className="nx-try"><span className="nx-eyebrow nx-try__k">Try this</span>
          <span>{suggestedStrategy(protocol)}{lastNote && <span className="nx-try__last"> · Last time: “{lastNote.note}”</span>}</span>
        </div>
      )}
      <SessionPath trainMin={protocol ? settings?.durationMin ?? protocol.defaultDurationMin : null} training={!!protocol} />
      <div className="nx-go">{action}</div>
      {(hint || skip) && <p className="nx-go__hint">{hint}{skip && <> {skip}</>}</p>}
      {children}
      <p className="mb-face__note">For relaxation and attention training. It isn&apos;t a medical treatment. · Back-of-head electrode stays hidden until it&apos;s proven.</p>
    </section>
  );
}

export function LastSessionCard({ session, sessions, onOpen, onOpenHistory }: { session: SessionWithSamples | null; sessions: SessionWithSamples[]; onOpen?: (id: string) => void; onOpenHistory?: () => void }) {
  if (!session) {
    return (
      <section className="mb-section nx-card" data-area="last" aria-labelledby="nx-last">
        <div className="mb-section__head"><h2 id="nx-last" className="mb-section__title">Last session</h2></div>
        <p className="mb-face__note">Your first completed session will appear here.</p>
      </section>
    );
  }
  const { value, kind } = sessionScore(session);
  const bars = calmByMinute(session);
  const max = Math.max(1, ...bars);
  const mins = minutes(session.duration_secs);
  const settled = bars.findIndex((v, i) => i > 0 && v >= 0.8 * max);
  const focus = score(session.summary.avg_focus, session.summary.score_scale);
  const calm = score(session.summary.avg_relaxation, session.summary.score_scale);
  const body = parseBodyContext(session.body_context);
  const bodyTiles: Array<[string, string | null]> = [
    ["Recovery that day", whole(body?.recovery) == null ? null : `${whole(body?.recovery)}%`],
    ["HRV", whole(body?.hrv_ms) == null ? null : `${whole(body?.hrv_ms)} ms`],
    ["Resting HR", whole(body?.resting_hr) == null ? null : `${whole(body?.resting_hr)} bpm`],
    ["Sleep before", body?.sleep_minutes != null ? hoursMinutes(body.sleep_minutes) : null],
  ];
  return (
    <section className="mb-section nx-card" data-area="last" aria-labelledby="nx-last">
      <div className="mb-section__head"><h2 id="nx-last" className="mb-section__title">Last session</h2><span className="mb-face__aside">{dateTime(session.start)} · {mins} min</span></div>
      <div className="nx-last__top">
        <div><p className="nx-big"><span className="nx-big__n">{value == null ? DASH : Math.round(value)}</span>{value != null && <span className="nx-big__u">%</span>}</p>
          <span className="mb-face__k">{kind === "target" ? `of ${mins} min in target` : `calm across ${mins} min · recording`}</span></div>
        <div className="nx-last__chips">
          <UsualTile label="Focus" value={focus} usual={usualSummary(sessions, (x) => score(x.summary.avg_focus, x.summary.score_scale), session.id)} />
          <UsualTile label="Calm" value={calm} usual={usualSummary(sessions, (x) => score(x.summary.avg_relaxation, x.summary.score_scale), session.id)} />
        </div>
      </div>
      {bars.length > 1 ? (
        <>
          <div className="nx-strip" role="img" aria-label={`Calm minute by minute, ${bars.length} minutes`} style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>
            {bars.map((v, i) => <span key={i} style={{ height: `${Math.max(6, (v / max) * 100)}%` }} data-hi={v >= 0.6 * max ? "" : undefined} />)}
          </div>
          <div className="nx-strip__axis"><span>Start</span>{settled > 0 && <span>Settled by minute {settled + 1}</span>}<span>End</span></div>
        </>
      ) : <p className="mb-face__note">Minute-by-minute calm appears once the recording is read.</p>}
      {body ? (
        <div className="nx-tiles" aria-label="Body context at the start of this session">
          {bodyTiles.map(([k, v]) => <div key={k} className="nx-tile"><span className="mb-face__note">{k}</span><b className="nx-num">{v ?? DASH}</b></div>)}
        </div>
      ) : <p className="mb-face__note">No body context was saved for this session.</p>}
      <div className="nx-links">{onOpen && <button type="button" className="nx-link" onClick={() => onOpen(session.id)}>Open recording ›</button>}{onOpenHistory && <button type="button" className="nx-link" onClick={onOpenHistory}>Session history ›</button>}</div>
    </section>
  );
}

export function BandPowersCard({ bands, live, acquiring, sincePacket, trained, goalTitle, history }: {
  bands: Record<BandKey, number> | null; live: boolean; acquiring: boolean; sincePacket: number | null; trained: BandKey[]; goalTitle: string | null;
  history?: Partial<Record<BandKey, number[]>>;
}) {
  const status = live && bands ? `Live · last packet ${sincePacket ?? 0}s ago` : acquiring ? "Acquiring signal…" : "Not streaming";
  const trainedNames = trained.map((k) => BAND_NAME[k]).join(" and ");
  return (
    <section className="mb-section nx-card" data-area="bands" aria-labelledby="nx-bands">
      <div className="mb-section__head"><h2 id="nx-bands" className="mb-section__title">Band powers</h2><span className="mb-face__aside nx-live" data-live={live && bands ? "" : undefined}><i aria-hidden="true" />{status}</span></div>
      <div className="nx-bands">
        {BAND_KEYS.map((k) => {
          const v = bands ? bands[k] : null;
          const on = trained.includes(k);
          return (
            <div key={k} className="nx-band" data-band={k} data-trained={on ? "" : undefined}>
              <span className="nx-band__name"><span aria-hidden="true">{BAND_SYMBOL[k]} </span>{BAND_NAME[k]}</span>
              {v == null
                ? <div className="nx-track" role="img" aria-label={`${BAND_NAME[k]} relative power: no reading`} />
                : <div className="nx-track" role="meter" aria-label={`${BAND_NAME[k]} relative power`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-valuetext={`${Math.round(v)}%`}><span style={{ width: `${Math.min(100, Math.max(0, v))}%` }} /></div>}
              <Sparkline className="nx-band__spark" values={history?.[k] ?? []} label={`${BAND_NAME[k]}, last 60 s`} format={(x) => `${Math.round(x)}%`} />
              <span className="nx-band__v">{pct(v)}</span>
            </div>
          );
        })}
      </div>
      <p className="mb-face__note">{trained.length && goalTitle ? `${goalTitle} trains ${trainedNames}: its bar is highlighted. ` : ""}Relative power, 1–45 Hz, with the last 60 seconds beside each band. Not a medical measurement.</p>
    </section>
  );
}

export function RecentSessionsCard({ sessions, failed, onOpenHistory, selectedId, onSelect }: { sessions: SessionWithSamples[]; failed: boolean; onOpenHistory?: () => void; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <section className="mb-section nx-card" data-area="recent" aria-labelledby="nx-recent">
      <div className="mb-section__head"><h2 id="nx-recent" className="mb-section__title">Recent sessions</h2>{onOpenHistory && <button type="button" className="nx-link" onClick={onOpenHistory}>Neuro history ›</button>}</div>
      {failed ? <p className="mb-face__note">Saved sessions couldn&apos;t be read.</p> : sessions.length === 0 ? <p className="mb-face__note">Your first completed session will appear here.</p> : (
        <ul className="nx-recent">
          {sessions.slice(0, 5).map((s) => {
            const { value, kind } = sessionScore(s);
            return (
              <li key={s.id}>
                <button type="button" className="nx-recent__row" aria-pressed={s.id === selectedId} onClick={() => onSelect(s.id)}>
                  <span className="nx-recent__t"><span className="nx-recent__name">{kind === "target" ? "Training" : "Recording"} · {minutes(s.duration_secs)} min</span><span className="mb-face__k">{dateTime(s.start)}</span></span>
                  <span className="nx-recent__bar" aria-hidden="true"><span data-kind={kind} style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }} /></span>
                  <span className="nx-recent__v" aria-label={value == null ? "No score" : `${Math.round(value)}% ${kind === "target" ? "in target" : "calm"}`}>{pct(value)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {sessions.length > 0 && <p className="mb-face__note">Bars: time in target for training sessions, calm for recordings. Pick one to see its summary.</p>}
    </section>
  );
}

/** The selected session's summary, beside Recent sessions (the old summary panel, in the card style). */
export function SessionSummaryCard({ session, onOpen }: { session: SessionWithSamples | null; onOpen?: (id: string) => void }) {
  if (!session) return null;
  const s = session.summary;
  const tiles: Array<[string, number | null, string]> = [["In target", whole(s.time_in_target_pct), "%"], ["Calm (beta)", whole(s.calm_pct), "%"], ["Avg focus", whole(score(s.avg_focus, s.score_scale)), ""], ["Avg calm", whole(score(s.avg_relaxation, s.score_scale)), ""]];
  const secs = Math.max(0, Math.round(session.duration_secs));
  return (
    <section className="mb-section nx-card" data-area="summary" aria-labelledby="nx-summary">
      <div className="mb-section__head"><h2 id="nx-summary" className="mb-section__title">Session summary</h2><span className="mb-face__aside">{dateTime(session.start)} · {String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</span></div>
      <div className="nx-tiles nx-tiles--2">
        {tiles.map(([k, v, u]) => <div key={k} className="nx-tile"><span className="mb-face__note">{k}</span><b className="nx-num nx-num--mid">{v == null ? DASH : `${v}${u}`}</b></div>)}
      </div>
      <p className="mb-face__note"><span className="nx-num">{session.data_points.toLocaleString()}</span> samples recorded on this Mac.</p>
      {onOpen && <button type="button" className="nx-link" onClick={() => onOpen(session.id)}>Open recording ›</button>}
    </section>
  );
}

const ringWhen = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
const chipDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "Asia/Tokyo" });

/** The 0045 rings (the last session's 3D band ring and the live "Now" ring), the session visualizer and the journey. */
export function BrainRingsCard({ session, sessions, liveBands, onOpen }: { session: SessionWithSamples | null; sessions: SessionWithSamples[]; liveBands: Partial<Record<BandKey, number>> | null; onOpen?: (id: string) => void }) {
  const [gl, setGl] = useState(glOk);
  const shares = useMemo(() => sessionShares(session), [session]);
  const usual = useMemo(() => usualBandRanges(sessions, session?.id), [sessions, session]);
  if (!session) return null;
  const mins = minutes(session.duration_secs);
  const focus = score(session.summary.avg_focus, session.summary.score_scale);
  const calm = score(session.summary.avg_relaxation, session.summary.score_scale);
  return (
    <section className="mb-section nx-card nx-rings" data-area="rings" aria-labelledby="nx-rings">
      <div className="mb-section__head"><h2 id="nx-rings" className="mb-section__title nx-start__title">Brainwave rings</h2><span className="mb-face__aside">Last session against your usual · Now while Muse streams</span></div>
      <div className="nx-rings__body">
        {gl && shares
          ? <NeuroBrainRing shares={shares} ranges={usual.ranges} usualCount={usual.count} centre={{ date: ringWhen.format(new Date(session.start)), duration: `${mins} min` }} onFail={() => setGl(false)} />
          : <p className="mb-face__note nx-rings__none">{shares ? "The rings need 3D graphics, which this Mac isn't giving the app right now." : "No brainwave bands were saved for this session, so the last-session ring can't draw it. Focus and calm still show."}</p>}
        {gl ? <NeuroLiveRing bands={liveBands} ranges={usual.ranges} onFail={() => undefined} /> : <p className="mb-face__note nx-rings__none">The live ring needs 3D graphics, which this Mac isn't giving the app right now.</p>}
        <div className="nx-rings__wave">
          <span className="nx-eyebrow">Session visualizer</span>
          <NeuroWave session={session} focus={focus} calm={calm} />
          <div className="nx-rings__chips">
            <UsualChip label="Focus" value={focus} unit="/100" usual={usualSummary(sessions, (x) => score(x.summary.avg_focus, x.summary.score_scale), session.id)} />
            <UsualChip label="Calm" value={calm} unit="/100" usual={usualSummary(sessions, (x) => score(x.summary.avg_relaxation, x.summary.score_scale), session.id)} />
            <UsualChip label="Duration" value={mins} unit="min" usual={usualSummary(sessions, (x) => x.duration_secs / 60, session.id)} />
          </div>
        </div>
      </div>
      <ul className="nx-journey" aria-label="Session journey">
        {sessions.slice(0, 4).map((s) => { const b = parseBodyContext(s.body_context); return (
          <li key={s.id}><button type="button" className="nx-journey__chip" data-on={s.id === session.id ? "" : undefined} onClick={() => onOpen?.(s.id)} aria-label={`Open the ${chipDay.format(new Date(s.start))} recording`}>
            <b>{chipDay.format(new Date(s.start))}</b><small>{minutes(s.duration_secs)} min{b?.recovery != null ? ` · recovery ${Math.round(b.recovery)}%` : ""}</small></button></li>
        ); })}
        <li className="nx-journey__more"><span className="mb-face__note">Next sessions line up here.</span></li>
      </ul>
    </section>
  );
}

type Stage = "fit" | "baseline-open" | "baseline-closed" | "training" | "after" | null | undefined;
/** Mock-up 16: where this session is (Calibration · Fit · Baseline · Neurofeedback · After). */
export function SessionSteps({ stage, calibration, elapsed }: { stage: Stage; calibration: "done" | "skipped"; elapsed: string }) {
  const order = ["fit", "baseline", "training", "after"] as const;
  const at = stage === "baseline-open" || stage === "baseline-closed" ? "baseline" : stage ?? "fit";
  const idx = order.indexOf(at as (typeof order)[number]);
  const state = (i: number) => (i < idx ? "done" : i === idx ? "now" : "next");
  const steps: Array<[string, string, string]> = [
    ["Calibration", calibration === "done" ? "Eyes open + closed · saved" : "Skipped this time", calibration === "done" ? "done" : "skipped"],
    ["Fit", "Settle the headband", state(0)],
    ["Baseline", stage === "baseline-closed" ? "Eyes closed" : "Eyes open, then closed", state(1)],
    ["Neurofeedback", idx === 2 ? elapsed : "The light and the tone", state(2)],
    ["After", "Summary, note, rest", state(3)],
  ];
  return (
    <ol className="nx-steps" aria-label="Session steps">
      {steps.map(([title, sub, st], i) => (
        <li key={title} data-state={st} aria-current={st === "now" ? "step" : undefined}>
          <b aria-hidden="true">{st === "done" ? "✓" : st === "skipped" ? "–" : i}</b>
          <span><span className="nx-eyebrow">{st === "now" ? "Now" : st === "skipped" ? "Skipped" : title === "Calibration" ? "Before" : `Step ${i}`}</span><span className="nx-steps__t">{title}</span><small>{sub}</small></span>
        </li>
      ))}
    </ol>
  );
}
