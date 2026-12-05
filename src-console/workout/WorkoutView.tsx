import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Card, NumberField, Select, StatusText, TextField } from "../ui";
import type { PlanSession, StrapLink } from "../fitness/workoutsModel";
import { duration, FAMILY_LABEL, itemFor, liveWorkoutCalls, move, OPEN_STATES, prescription, STATE_LABEL, type Exercise, type NoopLink, type SessionView, type Template, type TemplateItem, type WorkoutCalls } from "./workoutApi";
import "../ui/PanelKit.css";
import { friendlyError } from "../lib/friendlyError";

/**
 * Decision 0062: Mind-Body › Fitness › Workout (design boundary lifted for this view only). The Fitness page
 * itself is unchanged. Every number and time shown here comes from the Rust engine.
 */
const errText = (e: unknown) => friendlyError(e, "That didn't work with the workout. Try again in a moment.", "workout");

export function ExerciseDetail({ e }: { e: Exercise }) {
  return (
    <Card title={e.name} headingLevel={3} accessory={<span className="pk-acc"><span className="v-note">{FAMILY_LABEL[e.family] ?? e.family} · level {e.level} · {e.difficulty}</span></span>}>
      <p className="pk-note">{e.description}</p>
      <p className="pk-note"><b>Targets:</b> {e.muscles.join(", ")} · <b>Equipment:</b> {e.equipment.length ? e.equipment.join(", ") : "none"} · <b>Recommended:</b> {e.sets} × {e.measure === "reps" ? `${e.reps} reps` : `${e.holdS} s hold`}</p>
      <ol className="pk-list" aria-label={`How to do ${e.name}`}>{e.instructions.map((s) => <li key={s}>{s}</li>)}</ol>
      {e.form.length > 0 && <><p className="pk-note"><b>Form</b></p><ul className="pk-list" aria-label={`${e.name} form`}>{e.form.map((s) => <li key={s}>{s}</li>)}</ul></>}
      {e.safety.length > 0 && <><p className="pk-note"><b>Safety</b></p><ul className="pk-list" aria-label={`${e.name} safety`}>{e.safety.map((s) => <li key={s}>{s}</li>)}</ul></>}
      <p className="pk-note">Demonstration: not available yet ({e.demoAsset ?? "no reference"}).</p>
    </Card>
  );
}

/** Round 7 (mock-up 24): the library as one card at the end of Training: the Family menu, a search, the list. */
function LibraryCard({ exercises, onOpen }: { exercises: Exercise[]; onOpen: (id: string) => void }) {
  const families = useMemo(() => [...new Set(exercises.map((e) => e.family))], [exercises]);
  const [family, setFamily] = useState("all");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = exercises.filter((e) => (family === "all" || e.family === family) && (!needle || e.name.toLowerCase().includes(needle) || e.muscles.some((m) => m.toLowerCase().includes(needle))))
    .sort((a, b) => a.family.localeCompare(b.family) || a.level - b.level);
  return (
    <section className="f7-card" style={{ "--span": 4 } as CSSProperties} aria-label="Exercise library">
      <div className="f7-hd"><h3 className="f7-h2">Exercise library</h3><span className="f7-hd__note">Search or pick a family</span></div>
      <Select label="Family" hideLabel size="small" variant="menu" options={[{ value: "all", label: "All" }, ...families.map((f) => ({ value: f, label: FAMILY_LABEL[f] ?? f }))]} value={family} onChange={(ev) => setFamily(ev.target.value)} />
      <input className="f7-input" type="search" placeholder="Search exercises" aria-label="Search exercises" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="f7-lib" aria-label="Exercises">
        {shown.map((e) => <li key={e.id}><Button variant="plain" size="small" onClick={() => onOpen(e.id)}>{e.name}</Button> {FAMILY_LABEL[e.family] ?? e.family} level {e.level} · {e.difficulty}</li>)}
        {shown.length === 0 && <li>No exercises match.</li>}
      </ul>
    </section>
  );
}

function Library({ exercises }: { exercises: Exercise[] }) {
  const families = useMemo(() => [...new Set(exercises.map((e) => e.family))], [exercises]);
  const [family, setFamily] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const shown = exercises.filter((e) => family === "all" || e.family === family).sort((a, b) => a.family.localeCompare(b.family) || a.level - b.level);
  const detail = exercises.find((e) => e.id === open);
  return (
    <>
      <Card title="Exercise library">
        <Select label="Family" options={[{ value: "all", label: "All" }, ...families.map((f) => ({ value: f, label: FAMILY_LABEL[f] ?? f }))]} value={family} onChange={(ev) => setFamily(ev.target.value)} />
        <ul className="pk-list" aria-label="Exercises">
          {shown.map((e) => <li key={e.id}><Button variant="plain" size="small" onClick={() => setOpen(e.id)}>{e.name}</Button> {FAMILY_LABEL[e.family] ?? e.family} level {e.level} · {e.difficulty} · {e.equipment.length ? e.equipment.join(", ") : "no equipment"}</li>)}
        </ul>
      </Card>
      {detail && <ExerciseDetail e={detail} />}
    </>
  );
}

/** The builder: pick exercises, set sets, reps or hold, load and rest, reorder, and see the engine's estimate. */
export function Builder({ exercises, calls, start, onSaved, onCancel }: { exercises: Exercise[]; calls: WorkoutCalls; start?: Template | null; onSaved: (t: Template) => void; onCancel?: () => void }) {
  const [name, setName] = useState(start?.name ?? "");
  const [items, setItems] = useState<TemplateItem[]>(start?.items ?? []);
  const [restBetween, setRestBetween] = useState(start?.restBetweenS ?? 90);
  const [pick, setPick] = useState(exercises[0]?.id ?? "");
  const [est, setEst] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const byId = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  useEffect(() => {
    let alive = true;
    if (!items.length) return; // the estimate line says "add an exercise" without one
    const t = window.setTimeout(() => { calls.estimate(items, restBetween).then((s) => { if (alive) setEst(s); }, () => { if (alive) setEst(null); }); }, 150);
    return () => { alive = false; window.clearTimeout(t); };
  }, [items, restBetween, calls]);
  const patch = (i: number, p: Partial<TemplateItem>) => setItems((list) => list.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = () => {
    const t: Template = { id: start?.source === "user" ? start.id : "", name: name.trim(), source: "user", sourceRef: null, items, restBetweenS: restBetween, archived: false, createdAt: "", updatedAt: "" };
    calls.saveTemplate(t).then((saved) => { setMsg(`Saved ${saved.name}.`); onSaved(saved); }, (e: unknown) => setMsg(errText(e)));
  };
  return (
    <Card title={start?.source === "user" ? `Edit ${start.name}` : "Build a workout"}>
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="pk-actions">
        <Select label="Add an exercise" options={exercises.map((e) => ({ value: e.id, label: `${e.name} (${FAMILY_LABEL[e.family] ?? e.family} ${e.level})` }))} value={pick} onChange={(e) => setPick(e.target.value)} />
        <Button size="small" variant="secondary" onClick={() => { const e = byId.get(pick); if (e) setItems((l) => [...l, itemFor(e)]); }}>Add</Button>
      </div>
      {items.length === 0 ? <p className="pk-note">No exercises yet.</p> : (
        <ol className="pk-list" aria-label="Workout order">
          {items.map((it, i) => {
            const e = byId.get(it.exerciseId);
            return (
              <li key={`${it.exerciseId}-${i}`}>
                <b>{e?.name ?? it.exerciseId}</b>
                <div className="pk-actions">
                  <NumberField label={`Sets for ${e?.name ?? "exercise"} ${i + 1}`} min={1} value={String(it.sets)} onChange={(v) => patch(i, { sets: Number(v) })} />
                  {e?.measure === "hold"
                    ? <NumberField label={`Hold seconds for ${e.name} ${i + 1}`} min={0} step={5} value={String(it.holdS ?? "")} onChange={(v) => patch(i, { holdS: num(v) })} />
                    : <NumberField label={`Reps for ${e?.name ?? "exercise"} ${i + 1}`} min={0} value={String(it.reps ?? "")} onChange={(v) => patch(i, { reps: num(v) })} />}
                  <NumberField label={`Added load kg for ${e?.name ?? "exercise"} ${i + 1}`} decimal min={0} step={2.5} suffix="kg" value={it.loadKg == null ? "" : String(it.loadKg)} onChange={(v) => patch(i, { loadKg: num(v) })} />
                  <NumberField label={`Rest seconds for ${e?.name ?? "exercise"} ${i + 1}`} min={0} step={15} value={String(it.restS)} onChange={(v) => patch(i, { restS: Number(v) })} />
                </div>
                <div className="pk-actions">
                  <Button size="small" variant="plain" aria-label={`Move ${e?.name ?? "exercise"} ${i + 1} up`} disabled={i === 0} onClick={() => setItems((l) => move(l, i, -1))}>Up</Button>
                  <Button size="small" variant="plain" aria-label={`Move ${e?.name ?? "exercise"} ${i + 1} down`} disabled={i === items.length - 1} onClick={() => setItems((l) => move(l, i, 1))}>Down</Button>
                  <Button size="small" variant="plain" aria-label={`Remove ${e?.name ?? "exercise"} ${i + 1}`} onClick={() => setItems((l) => l.filter((_, j) => j !== i))}>Remove</Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <NumberField label="Rest between exercises (seconds)" min={0} step={15} value={String(restBetween)} onChange={(v) => setRestBetween(Number(v))} />
      <p className="pk-note" role="status">Estimated length: {items.length ? (est == null ? "working it out…" : duration(est)) : "add an exercise"}</p>
      <div className="pk-actions"><Button size="small" variant="primary" disabled={!name.trim() || !items.length} onClick={save}>Save workout</Button>{onCancel && <Button size="small" variant="plain" onClick={onCancel}>Cancel</Button>}</div>
      {msg && <p className="pk-note" role="status">{msg}</p>}
    </Card>
  );
}

/** The running workout: the next set, and start, pause, resume, log, skip and end. */
export function Player({ view, exercises, calls, onChange }: { view: SessionView; exercises: Exercise[]; calls: WorkoutCalls; onChange: (v: SessionView) => void }) {
  const s = view.session;
  const it = s.plan[s.nextItem];
  const e = exercises.find((x) => x.id === it?.exerciseId);
  const [reps, setReps] = useState(String(it?.reps ?? ""));
  const [load, setLoad] = useState(it?.loadKg == null ? "" : String(it.loadKg));
  const [holdStart, setHoldStart] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const key = `${s.nextItem}:${s.nextSet}`;
  const last = useRef(key);
  useEffect(() => { if (last.current !== key) { last.current = key; setReps(String(it?.reps ?? "")); setLoad(it?.loadKg == null ? "" : String(it.loadKg)); setHoldStart(null); } }, [key, it]);
  const act = (a: Parameters<WorkoutCalls["act"]>[1]) => calls.act(s.id, a).then((v) => { setMsg(null); onChange(v); }, (err: unknown) => setMsg(errText(err)));
  const loadKg = load.trim() === "" ? null : Number(load);
  const logHold = () => { if (holdStart == null) return; const secs = Math.max(1, Math.round((Date.now() - holdStart) / 1000)); void act({ kind: "logSet", holdS: secs, loadKg }); };
  return (
    <Card title={`${s.templateName}${s.source === "amara" ? " (suggested by Amara)" : ""}`} accessory={<span className="pk-acc"><StatusText kind={s.state === "active" ? "ok" : "wait"}>{STATE_LABEL[s.state]}</StatusText></span>}>
      {s.state === "planned" && <><p className="pk-note">{s.plan.length} exercises · about {duration(view.summary.estimatedS)}.</p>
        <div className="pk-actions"><Button size="small" variant="primary" onClick={() => void act({ kind: "start" })}>Start</Button><Button size="small" variant="plain" onClick={() => void act({ kind: "end", abandon: true })}>Cancel</Button></div></>}
      {(s.state === "active" || s.state === "paused") && it && e && (
        <>
          <p className="pk-note" role="status"><b>{e.name}</b>, set {s.nextSet + 1} of {it.sets} · exercise {s.nextItem + 1} of {s.plan.length} · {prescription(it)}</p>
          {s.state === "active" && (e.measure === "hold" ? (
            <div className="pk-actions">
              {holdStart == null ? <Button size="small" variant="primary" onClick={() => setHoldStart(Date.now())}>Start hold ({it.holdS} s)</Button>
                : <Button size="small" variant="primary" onClick={logHold}>Stop hold and log</Button>}
            </div>
          ) : (
            <div className="pk-actions">
              <NumberField label="Reps done" min={0} value={reps} onChange={setReps} />
              <NumberField label="Added load kg" decimal min={0} step={2.5} value={load} onChange={setLoad} />
              <Button size="small" variant="primary" disabled={reps.trim() === ""} onClick={() => void act({ kind: "logSet", reps: Number(reps), loadKg })}>Log set</Button>
            </div>
          ))}
          <div className="pk-actions">
            {s.state === "active" ? <Button size="small" variant="secondary" onClick={() => void act({ kind: "pause" })}>Pause</Button> : <Button size="small" variant="secondary" onClick={() => void act({ kind: "resume" })}>Resume</Button>}
            <Button size="small" variant="plain" disabled={s.state !== "active"} onClick={() => void act({ kind: "skip", scope: "set" })}>Skip set</Button>
            <Button size="small" variant="plain" disabled={s.state !== "active"} onClick={() => void act({ kind: "skip", scope: "exercise" })}>Skip exercise</Button>
            <Button size="small" variant="destructive" onClick={() => void act({ kind: "end" })}>End workout</Button>
          </div>
          <p className="pk-note">{e.form[0] ?? ""} {e.safety[0] ?? ""}</p>
        </>
      )}
      {!OPEN_STATES.includes(s.state) && <SummaryBlock view={view} />}
      {msg && <p className="pk-note" role="alert">{msg}</p>}
    </Card>
  );
}

export function SummaryBlock({ view }: { view: SessionView }) {
  const m = view.summary;
  const muscles = Object.entries(m.setsByMuscle).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`);
  return (
    <section aria-label="Workout summary">
      <p className="pk-note"><b>{STATE_LABEL[view.session.state]}</b>: {m.doneSets} of {m.plannedSets} sets ({m.completionPct}%){m.skippedSets ? `, ${m.skippedSets} skipped` : ""}.</p>
      <p className="pk-note">Reps {m.totalReps} · holds {duration(m.totalHoldS)} · added-load volume {m.loadVolumeKg ? `${m.loadVolumeKg} kg` : "none"} · active {duration(m.activeS)} (estimate {duration(m.estimatedS)}) · paused {duration(m.pausedS)} · rest {duration(m.restS)}</p>
      {muscles.length > 0 && <p className="pk-note">Sets by muscle: {muscles.join(", ")}</p>}
    </section>
  );
}

/** Engine sessions in the shape the Training › Sessions list merges (fitness/workoutsModel unifiedSessions). */
export function planSessions(history: SessionView[]): PlanSession[] {
  return history.map((v) => ({ id: v.session.id, name: v.session.templateName, startedAt: v.session.startedAt, plannedAt: v.session.plannedAt, state: v.session.state, amara: v.session.source === "amara",
    doneSets: v.summary.doneSets, plannedSets: v.summary.plannedSets, totalReps: v.summary.totalReps, activeS: v.summary.activeS, volumeKg: v.summary.loadVolumeKg }));
}

export type TrainingSection = "sessions" | "plans" | "library" | "all";
export const TRAINING_SECTIONS: Array<{ value: TrainingSection; label: string }> = [{ value: "sessions", label: "Sessions" }, { value: "plans", label: "Plans" }, { value: "library", label: "Library" }];
export type EngineSessions = { plans: PlanSession[]; links: Map<string, StrapLink | null>; reload: () => void };

/**
 * Design-1202 round 4 (Taisun, Dec 2, t405u "why are there two workout pages"): the workout engine (decision 0062)
 * lives inside Fitness › Training. Sessions is the one list (strap, plans and imports, rendered by `sessions`),
 * Plans holds your workouts, Amara's and the builder, and Library the exercises. Every number and time shown
 * here still comes from the Rust engine.
 */
export function TrainingView({ calls = liveWorkoutCalls, section, sessions }: { calls?: WorkoutCalls; section: TrainingSection; sessions: (e: EngineSessions) => ReactNode }) {
  const [lib, setLib] = useState<Exercise[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [history, setHistory] = useState<SessionView[]>([]);
  const [linked, setLinked] = useState<Map<string, NoopLink | null>>(new Map());
  const [takes, setTakes] = useState<Array<{ takeId: string; name: string; estimatedS: number }>>([]);
  const [current, setCurrent] = useState<SessionView | null>(null);
  const [editing, setEditing] = useState<Template | null | "new">(null);
  const [exercise, setExercise] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(() => {
    Promise.all([calls.library(), calls.templates(), calls.history(50), calls.takeIds()]).then(([l, t, h, k]) => {
      setLib(l.exercises); setTemplates(t.filter((x) => !x.archived)); setHistory(h); setTakes(k);
      setCurrent((c) => h.find((v) => OPEN_STATES.includes(v.session.state)) ?? (c && !OPEN_STATES.includes(c.session.state) ? c : null));
    }, (e: unknown) => setErr(errText(e)));
    calls.historyLinked(50).then((rows) => setLinked(new Map(rows.map((r) => [r.view.session.id, r.noop]))), () => setLinked(new Map()));
  }, [calls]);
  useEffect(() => { reload(); }, [reload]);
  const plan = (templateId: string) => calls.plan(templateId).then((v) => { setCurrent(v); setErr(null); }, (e: unknown) => setErr(errText(e)));
  const planTake = (takeId: string) => calls.fromTake(takeId).then((t) => plan(t.id), (e: unknown) => setErr(errText(e)));
  const onChange = (v: SessionView) => { setCurrent(v); if (!OPEN_STATES.includes(v.session.state)) reload(); };
  const open = current && OPEN_STATES.includes(current.session.state);
  const plans = useMemo(() => planSessions(history), [history]);
  const mine = templates.filter((t) => t.source === "user");
  const next = mine[0] ?? null;
  return (
    <div className="hp-training" id="workout" data-section={section}>
      {err && <p className="pk-note" role="alert">{err}</p>}
      {current && lib && <Player view={current} exercises={lib} calls={calls} onChange={onChange} />}
      {!open && (section === "sessions" || section === "all") && sessions({ plans, links: linked, reload })}
      {!open && section !== "sessions" && section !== "all" && !lib && <p className="hp-empty" role="status">Loading the library…</p>}
      {!open && section === "plans" && lib && (
        <>
          {editing === null && <div className="hp-row">
            <section className="ui-card hp-wash" data-padding="md" data-elevation={1} aria-label="Your workouts">
              <div className="hp-card-head"><h3>Your workouts</h3><span><Button size="small" variant="secondary" onClick={() => setEditing("new")}>New workout</Button></span></div>
              {mine.length === 0 ? <p className="hp-empty">None yet. Build one, or start one of Amara&apos;s.</p> : (
                <ul className="hp-plans" aria-label="Your workouts">{mine.map((t) => (
                  <li key={t.id}>
                    <div className="hp-plans__main"><b>{t.name}</b><span>{t.items.length} {t.items.length === 1 ? "exercise" : "exercises"} · {t.items.reduce((n, x) => n + x.sets, 0)} sets</span></div>
                    <Button size="small" variant={t === next ? "primary" : "secondary"} aria-label={`Start ${t.name}`} onClick={() => void plan(t.id)}>Start</Button>
                    <Button size="small" variant="plain" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}>Edit</Button>
                  </li>
                ))}</ul>
              )}
            </section>
            <section className="ui-card hp-wash" data-padding="md" data-elevation={1} aria-label="Suggested by Amara">
              <div className="hp-card-head"><h3>Suggested by Amara</h3><span>Same engine as yours</span></div>
              {takes.length === 0 ? <p className="hp-empty">Amara&apos;s suggestions appear here.</p> : (
                <ul className="hp-plans" aria-label="Amara's workouts">{takes.map((k) => (
                  <li key={k.takeId}>
                    <div className="hp-plans__main"><b>{k.name}</b><span>About {duration(k.estimatedS)}</span></div>
                    <Button size="small" variant="secondary" aria-label={`Start ${k.name}`} onClick={() => void planTake(k.takeId)}>Start</Button>
                  </li>
                ))}</ul>
              )}
            </section>
          </div>}
          {editing !== null && <Builder key={editing === "new" ? "new" : editing.id} exercises={lib} calls={calls} start={editing === "new" ? null : editing} onSaved={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} />}
        </>
      )}
      {!open && section === "library" && lib && <Library exercises={lib} />}
      {!open && section === "all" && <>
        <div className="f7-sec"><h2 className="f7-sec__h">Plans and library</h2><p className="f7-k">Your workouts, Amara&apos;s, and every exercise</p></div>
        {!lib && <p className="f7-k" role="status">Loading the library…</p>}
        {lib && editing === null && <div className="f7-grid">
          <section className="f7-card" style={{ "--span": 4 } as CSSProperties} aria-label="Your workouts">
            <div className="f7-hd"><h3 className="f7-h2">Your workouts</h3><Button className="f7-btn" size="small" variant="secondary" onClick={() => setEditing("new")}>+ New workout</Button></div>
            {mine.length === 0 ? <p className="f7-quiet">None yet. Build one, or start one of Amara&apos;s.</p> : (
              <ul className="f7-list" aria-label="Your workouts">{mine.map((t) => (
                <li key={t.id} className="f7-li"><span className="f7-li__main"><b>{t.name}</b><span className="f7-s">{t.items.length} {t.items.length === 1 ? "exercise" : "exercises"} · {t.items.reduce((n, x) => n + x.sets, 0)} sets</span></span>
                  <span className="f7-row f7-row--tight"><Button className="f7-btn" size="small" variant={t === next ? "primary" : "secondary"} aria-label={`Start ${t.name}`} onClick={() => void plan(t.id)}>Start</Button><Button size="small" variant="plain" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}>Edit</Button></span></li>
              ))}</ul>
            )}
          </section>
          <section className="f7-card" style={{ "--span": 4 } as CSSProperties} aria-label="Suggested by Amara">
            <div className="f7-hd"><h3 className="f7-h2">Suggested by Amara</h3><span className="f7-hd__note">Same engine as yours</span></div>
            {takes.length === 0 ? <p className="f7-quiet">Amara&apos;s suggestions appear here.</p> : (
              <ul className="f7-list" aria-label="Amara's workouts">{takes.map((k) => (
                <li key={k.takeId} className="f7-li"><span className="f7-li__main"><b>{k.name}</b><span className="f7-s">About {duration(k.estimatedS)}</span></span><Button className="f7-btn" size="small" variant="secondary" aria-label={`Start ${k.name}`} onClick={() => void planTake(k.takeId)}>Start</Button></li>
              ))}</ul>
            )}
          </section>
          <LibraryCard exercises={lib} onOpen={setExercise} />
        </div>}
        {lib && editing !== null && <Builder key={editing === "new" ? "new" : editing.id} exercises={lib} calls={calls} start={editing === "new" ? null : editing} onSaved={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} />}
        {lib && exercise && (() => { const e = lib.find((x) => x.id === exercise); return e ? <><ExerciseDetail e={e} /><Button className="f7-btn" size="small" variant="secondary" onClick={() => setExercise(null)}>Close {e.name}</Button></> : null; })()}
      </>}
    </div>
  );
}
