import { useMemo, useState, type ReactNode } from "react";
import { NeuroBrainRing } from "../design1118/three/NeuroBrainRing";
import { NeuroLiveRing } from "../design1118/three/NeuroLiveRing";
import { sessionShares, usualBandRanges } from "../design1118/three/neuroData";
import { glOk } from "../design1118/three/stage";
import "../design1118/design1118.css";
import { GOALS, SENSORS, goalOf } from "../neuro/goals";
import { BAND_KEYS, type BandKey } from "../neuro/bandHistory";
import { FIT_LABEL, type ChannelFit } from "../neuro/training";
import { SETTINGS_LIMITS } from "../neuro/protocolConfig";
import { score, type SessionWithSamples } from "../neuro/sessionSamples";
import type { useTraining } from "../neuro/useTraining";
import { dateTime } from "../lib/format";
import "./MindBodyScreen.css";
import "./NeuroCards.css";

/* Mock-up 14 (Round 3): the idle Neuro page. Every number is read from the headset, the protocol
   settings or saved sessions; when there is no reading the card says so instead of showing one. */

type Training = ReturnType<typeof useTraining>;
const DASH = "—";
const BAND_NAME: Record<BandKey, string> = { delta: "Delta", theta: "Theta", alpha: "Alpha", beta: "Beta", gamma: "Gamma" };
/** A protocol's reward band label → the display band it falls in (SMR 12–15 Hz and both Betas are Beta). */
const REWARD_BAND: Record<string, BandKey> = { Alpha: "alpha", Theta: "theta", SMR: "beta", "Low Beta": "beta", "High Beta": "beta" };
const minutes = (secs: number) => Math.max(1, Math.round(secs / 60));
const pct = (v: number | null) => (v == null ? DASH : `${Math.round(v)}%`);

/** Bands the chosen protocol rewards (none for "Just record"). */
export function trainedBands(training: Training): BandKey[] {
  const p = training.protocols.find((x) => x.id === training.protocolId);
  return p ? [...new Set(p.rewardBands.map((b) => REWARD_BAND[b.label]).filter((k): k is BandKey => !!k))] : [];
}

/** Three planned lengths around the protocol's default, inside the allowed range, plus the saved one. */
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

function Seg<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="nx-seg" role="group" aria-label={label}>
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

export function StartCard({ training, deviceName, connected, last, action, hint, children, busy }: {
  training: Training; deviceName: string; connected: boolean; last: SessionWithSamples | null;
  action: ReactNode; hint?: ReactNode; children?: ReactNode; busy: boolean;
}) {
  const protocol = training.protocols.find((p) => p.id === training.protocolId) ?? null;
  const goal = protocol ? goalOf(protocol.id) : null;
  const settings = protocol ? training.settingsFor?.(protocol.id) ?? null : null;
  const { reads, source } = sensorReads(training.state.fit, last);
  const lengths = protocol ? lengthOptions(protocol.defaultDurationMin, settings?.durationMin ?? null) : [];
  const setLength = (m: number) => { if (protocol && settings) void training.saveSettings(protocol.id, { ...settings, durationMin: m }); };
  return (
    <section className="mb-section nx-card nx-start" data-area="start" aria-labelledby="nx-start">
      <div className="mb-section__head"><h2 id="nx-start" className="mb-section__title nx-start__title">Start a session</h2><span className="mb-face__aside">{connected ? deviceName : "No headset connected"}</span></div>
      <div className="nx-sensors" role="group" aria-label={`Sensor contact${source ? `, ${source.toLowerCase()}` : ""}`}>
        {SENSORS.map((s, i) => (
          <div key={s.channel} className="nx-sensor"><span className="nx-eyebrow">{s.name}</span><span className="nx-st" data-tone={reads[i].tone}><i aria-hidden="true" />{reads[i].text}</span></div>
        ))}
      </div>
      {source && <p className="mb-face__note nx-sensors__src">{source}</p>}
      <div className="nx-pick">
        <div className="nx-pick__col"><span className="mb-face__k">What for</span>
          <Seg label="Session type" disabled={busy} value={goal?.id ?? "record"} options={[...GOALS.map((g) => ({ value: g.id, label: g.title })), { value: "record", label: "Just record" }]}
            onChange={(id) => training.setProtocolId(id === "record" ? "off" : GOALS.find((g) => g.id === id)!.protocolIds[0])} />
        </div>
        <div className="nx-pick__col"><span className="mb-face__k">How long</span>
          {protocol && settings ? <Seg label="Session length" disabled={busy} value={settings.durationMin} options={lengths.map((m) => ({ value: m, label: `${m} min` }))} onChange={setLength} />
            : <p className="mb-face__note nx-pick__none">Until you stop it</p>}
        </div>
      </div>
      <div className="nx-go">{action}{hint && <span className="mb-face__k">{hint}</span>}</div>
      {children}
    </section>
  );
}

export function LastSessionCard({ session, onOpen }: { session: SessionWithSamples | null; onOpen?: (id: string) => void }) {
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
  return (
    <section className="mb-section nx-card" data-area="last" aria-labelledby="nx-last">
      <div className="mb-section__head"><h2 id="nx-last" className="mb-section__title">Last session</h2><span className="mb-face__aside">{dateTime(session.start)}</span></div>
      <p className="nx-big"><span className="nx-big__n">{value == null ? DASH : Math.round(value)}</span>{value != null && <span className="nx-big__u">%</span>}</p>
      <span className="mb-face__k">{kind === "target" ? `of ${mins} min in target` : `calm across ${mins} min · recording`}</span>
      {bars.length > 1 ? (
        <>
          <div className="nx-strip" role="img" aria-label={`Calm minute by minute, ${bars.length} minutes`} style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}>
            {bars.map((v, i) => <span key={i} style={{ height: `${Math.max(6, (v / max) * 100)}%` }} data-hi={v >= 0.6 * max ? "" : undefined} />)}
          </div>
          <div className="nx-strip__axis"><span>Start</span>{settled > 0 && <span>Settled by minute {settled + 1}</span>}<span>End</span></div>
        </>
      ) : <p className="mb-face__note">Minute-by-minute calm appears once the recording is read.</p>}
      {onOpen && <button type="button" className="nx-link" onClick={() => onOpen(session.id)}>Open recording ›</button>}
    </section>
  );
}

export function BandPowersCard({ bands, live, acquiring, sincePacket, trained, goalTitle }: {
  bands: Record<BandKey, number> | null; live: boolean; acquiring: boolean; sincePacket: number | null; trained: BandKey[]; goalTitle: string | null;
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
              <span className="nx-band__name">{BAND_NAME[k]}</span>
              {v == null
                ? <div className="nx-track" role="img" aria-label={`${BAND_NAME[k]} relative power: no reading`} />
                : <div className="nx-track" role="meter" aria-label={`${BAND_NAME[k]} relative power`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-valuetext={`${Math.round(v)}%`}><span style={{ width: `${Math.min(100, Math.max(0, v))}%` }} /></div>}
              <span className="nx-band__v">{pct(v)}</span>
            </div>
          );
        })}
      </div>
      <p className="mb-face__note">{trained.length && goalTitle ? `${goalTitle} trains ${trainedNames}: its bar is highlighted. ` : ""}Relative power, 1–45 Hz. Not a medical measurement.</p>
    </section>
  );
}

export function RecentSessionsCard({ sessions, failed, onOpenHistory, onOpen }: { sessions: SessionWithSamples[]; failed: boolean; onOpenHistory?: () => void; onOpen?: (id: string) => void }) {
  return (
    <section className="mb-section nx-card" data-area="recent" aria-labelledby="nx-recent">
      <div className="mb-section__head"><h2 id="nx-recent" className="mb-section__title">Recent sessions</h2>{onOpenHistory && <button type="button" className="nx-link" onClick={onOpenHistory}>Neuro history ›</button>}</div>
      {failed ? <p className="mb-face__note">Saved sessions couldn't be read.</p> : sessions.length === 0 ? <p className="mb-face__note">Your first completed session will appear here.</p> : (
        <ul className="nx-recent">
          {sessions.slice(0, 4).map((s) => {
            const { value, kind } = sessionScore(s);
            const row = (
              <>
                <span className="nx-recent__t"><span className="nx-recent__name">{kind === "target" ? "Training" : "Recording"} · {minutes(s.duration_secs)} min</span><span className="mb-face__k">{dateTime(s.start)}</span></span>
                <span className="nx-recent__bar" aria-hidden="true"><span data-kind={kind} style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }} /></span>
                <span className="nx-recent__v" aria-label={value == null ? "No score" : `${Math.round(value)}% ${kind === "target" ? "in target" : "calm"}`}>{pct(value)}</span>
              </>
            );
            return <li key={s.id}>{onOpen ? <button type="button" className="nx-recent__row" onClick={() => onOpen(s.id)}>{row}</button> : <div className="nx-recent__row">{row}</div>}</li>;
          })}
        </ul>
      )}
      {sessions.length > 0 && <p className="mb-face__note">Bars: time in target for training sessions, calm for recordings.</p>}
    </section>
  );
}

const ringWhen = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });

/** The 0045 rings on the page (Taisun, 2026-12-04): the last session's 3D band ring and the live "Now" ring,
 *  the same components the Muse journey uses, against his usual band ranges. */
export function BrainRingsCard({ session, sessions, liveBands }: { session: SessionWithSamples | null; sessions: SessionWithSamples[]; liveBands: Partial<Record<BandKey, number>> | null }) {
  const [gl, setGl] = useState(glOk);
  const shares = useMemo(() => sessionShares(session), [session]);
  const usual = useMemo(() => usualBandRanges(sessions, session?.id), [sessions, session]);
  if (!session) return null;
  const mins = minutes(session.duration_secs);
  return (
    <section className="mb-section nx-card nx-rings" data-area="rings" aria-labelledby="nx-rings">
      <div className="mb-section__head"><h2 id="nx-rings" className="mb-section__title">Brainwave rings</h2><span className="mb-face__aside">Last session · Now</span></div>
      {gl && shares ? (
        <div className="d18-muse__rings d18-muse__rings--gl">
          <NeuroBrainRing shares={shares} ranges={usual.ranges} usualCount={usual.count} centre={{ date: ringWhen.format(new Date(session.start)), duration: `${mins} min` }} onFail={() => setGl(false)} />
          <NeuroLiveRing bands={liveBands} ranges={usual.ranges} onFail={() => undefined} />
        </div>
      ) : <p className="mb-face__note">{shares ? "The rings need 3D graphics, which this Mac isn't giving the app right now." : "The rings appear once the last session's band data has been read."}</p>}
    </section>
  );
}
