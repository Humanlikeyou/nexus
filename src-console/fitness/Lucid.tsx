// Lucid dreaming without the strap. LucidSettingsCard: Settings › Health data › Lucid dreaming (Amara's copy of
// NOOP's lucidDream.* settings, through noop_settings / noop_settings_set; secrets are refused there already).
// LucidPracticeCard: Fitness › Sleep, pre-sleep training (one prompt a minute; no buzz without the strap) and the
// morning check-in (a local journal in NOOP's shape). Overnight cues on the strap are not in this build.
import { Moon } from "lucide-react";
import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import type { LucidJournal } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { Button, Card, Meter, NumberField, Toggle } from "../ui";
import { asJournal, checkInLead, clampInt, LUCID_SETTINGS, settingValue, tallyLines, trainingStep, type LucidSetting } from "./lucidModel";

export function LucidSettingsCard() {
  const [stored, setStored] = useState<Record<string, unknown> | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => bound.noopSettings()).then((s) => { if (live) setStored(s as Record<string, unknown>); }, () => { if (live) setStored({}); });
    return () => { live = false; };
  }, []);
  const save = (s: LucidSetting, v: boolean | number) => {
    setStored((cur) => ({ ...(cur ?? {}), [s.key]: v }));
    void bound.noopSettingsSet(s.key, v).then(() => setMsg("Saved."), (e) => setMsg(friendlyError(e, "Couldn't save that setting. Try again in a moment.", "lucid setting")));
  };
  return (
    <Card title="Lucid dreaming">
      <div className="fx-form">
        {LUCID_SETTINGS.map((s) => {
          const v = settingValue(stored, s);
          if (s.kind === "bool") return <div key={s.key}><Toggle checked={v as boolean} disabled={stored == null} onCheckedChange={(on) => save(s, on)}>{s.label}</Toggle>{s.help && <p className="hx-s">{s.help}</p>}</div>;
          const shown = text[s.key] ?? String(v);
          return (
            <NumberField key={s.key} label={`${s.label}${s.unit ? ` (${s.unit})` : ""}`} value={shown} min={s.min} max={s.max} step={s.step} disabled={stored == null}
              onChange={(t) => { setText((cur) => ({ ...cur, [s.key]: t })); const n = Number(t); if (t.trim() !== "" && Number.isFinite(n)) save(s, clampInt(n, s)); }} />
          );
        })}
      </div>
      <p className="hx-s" role="status">{msg ?? "Amara's copy of NOOP's Lucid settings. Cues need the strap; NOOP keeps it until you approve the takeover."}</p>
    </Card>
  );
}

const realNow = () => Date.now();

export function LucidPracticeCard({ now = realNow }: { now?: () => number }) {
  const [minutes, setMinutes] = useState(10);
  const [startMs, setStartMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const [journal, setJournal] = useState<LucidJournal | null>(null);
  const [answer, setAnswer] = useState({ lucid: false, woke: false, recalled: false });
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => bound.noopSettings()).then((s) => { if (live) setMinutes(settingValue(s as Record<string, unknown>, LUCID_SETTINGS.find((x) => x.key === "lucidDream.trainingMinutes")!) as number); }, () => undefined);
    void Promise.resolve().then(() => bound.noopLucidJournal()).then((j) => { if (live) setJournal(asJournal(j)); }, () => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (startMs == null) return undefined;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [startMs]);

  const step = startMs != null ? trainingStep(minutes, (now() - startMs) / 1000) : null;
  const submit = () => void bound.noopLucidCheckin(answer.lucid, (journal?.nightCues ?? 0) > 0 ? answer.woke : null, answer.recalled).then(
    (j) => { setJournal(asJournal(j)); setMsg("Saved this morning's check-in."); },
    (e) => setMsg(friendlyError(e, "Couldn't save the check-in. Try again in a moment.", "lucid checkin")),
  );
  return (
    <Card title="Lucid practice" accessory={<span className="hx-s">No strap needed</span>}>
      <section aria-label="Pre-sleep training" className="hx-hrvr">
        <h3 className="fx-item__title">Pre-sleep training</h3>
        <p className="hx-s">Do this in bed before sleep. Every minute a new prompt shows here; follow it so the cue becomes your dream sign. (With the strap, it buzzes once a minute too.)</p>
        {step && !step.done ? <>
          <p className="hx-d" role="status">Cue {step.round} of {step.total} · {step.prompt}</p>
          <Meter label="Training progress" value={((step.round - 1) * 60 + (60 - step.left)) / (step.total * 60) * 100} min={0} max={100} valueText={`Cue ${step.round} of ${step.total}`} />
          <Button size="small" variant="secondary" onClick={() => setStartMs(null)}>Stop</Button>
        </> : <>
          {step?.done && <p className="hx-d" role="status">{step.prompt}</p>}
          <Button size="small" variant="secondary" icon={Moon} onClick={() => setStartMs(now())}>Start {minutes}-minute practice</Button>
        </>}
      </section>
      <section aria-label="Morning check-in">
        <h3 className="fx-item__title">Morning check-in</h3>
        {journal ? <>
          <p className="hx-k">{checkInLead(journal)}{journal.answered ? " You've answered for this night; answering again replaces it." : ""}</p>
          <div className="fx-form">
            <Toggle checked={answer.lucid} onCheckedChange={(v) => setAnswer((a) => ({ ...a, lucid: v }))}>I had a lucid dream</Toggle>
            {journal.nightCues > 0 && <Toggle checked={answer.woke} onCheckedChange={(v) => setAnswer((a) => ({ ...a, woke: v }))}>A cue woke me up</Toggle>}
            <Toggle checked={answer.recalled} onCheckedChange={(v) => setAnswer((a) => ({ ...a, recalled: v }))}>I remember a dream</Toggle>
          </div>
          <Button size="small" variant="secondary" onClick={submit}>Save check-in</Button>
          {tallyLines(journal.tally).map((l) => <p key={l} className="hx-s">{l}</p>)}
        </> : <p className="hx-k">Reading your check-ins…</p>}
        {msg && <p className="hx-s" role="status">{msg}</p>}
      </section>
    </Card>
  );
}
