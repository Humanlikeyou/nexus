import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import {
  addFollowupItem, addMutedTopic, deleteFollowupItem, deleteMutedTopic, invokeBound, listFollowups, markFollowupDone, reopenFollowupItem, updateFollowupItem,
} from "../bridge";
import {
  CLEANED_NOTE, FOLLOWUP_ERROR_COPY, INCOMPLETE_DATE, addedAck, changedBySave, nudgedDay, dayLabel, draftFrom, dueState, followupErrorKind, isIsoDay, itemPatch, nextError, textError, todayIso, topicError,
  type FollowupErrorKind, type ItemDraft,
} from "../lib/followups";
import type { FollowupItem, FollowupLists, MutedTopic } from "../types";
import { Badge, Button, Card, Dialog, InsetGroup, ListRow, More, PageHero, SegmentedControl, TextField } from "../ui";
import { TODOS_EVENT } from "../inbox/needsYou";
import "./ListsScreen.css";

type FieldErrors = { text?: string; due?: string; next?: string; form?: string };
type Edit = { base: FollowupItem; draft: ItemDraft; errors: FieldErrors; saving: boolean };
type Section = "open" | "done" | "muted";
type Confirm = { kind: "item"; item: FollowupItem; section: Section } | { kind: "muted"; topic: string };
type FocusTarget = Section | { elementId: string };
/** Where the edited item is now, compared with when the edit began. */
type EditState = "same" | "changed" | "done" | "gone";

/** A date input holding a half-typed date reads as "", which would look like clearing it. */
const hasIncompleteDate = (form: HTMLFormElement) => Array.from(form.querySelectorAll<HTMLInputElement>('input[type="date"]')).some((input) => input.validity.badInput);

const hasErrors = (errors: FieldErrors) => Object.values(errors).some(Boolean);

const sameContent = (a: FollowupItem, b: FollowupItem) => a.text === b.text && a.due === b.due && a.next === b.next;

/** Amara changes these files herself, so re-read when the window comes back. */
function useWindowFocus(onFocus: () => void) {
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") onFocus(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    if ("__TAURI_INTERNALS__" in window) {
      try {
        getCurrentWindow()
          .onFocusChanged(({ payload }) => { if (payload) onFocus(); })
          .then((fn) => { if (disposed) fn(); else unlisten = fn; })
          .catch(() => { /* the DOM events stay in charge */ });
      } catch {
        /* the DOM events stay in charge */
      }
    }
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [onFocus]);
}

const DUE_BADGE = { overdue: { tone: "warning", label: "Overdue" }, today: { tone: "accent", label: "Due today" } } as const;

/** Yes/No. Yes only marks the row so Telegram Amara may remind; this app never sends to Telegram. */
function TelegramChoice({ value, onChange }: { value: boolean; onChange: (nudge: boolean) => void }) {
  return (
    <div className="lists__choice">
      <span className="lists__choice-label" id="lists-nudge-label">Remind me on Telegram?</span>
      <SegmentedControl size="small" label="Remind me on Telegram?" aria-describedby="lists-nudge-hint" value={value ? "yes" : "no"}
        options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} onChange={(next) => onChange(next === "yes")} />
      <span className="lists__choice-hint" id="lists-nudge-hint">Telegram Amara sends the reminder, not this app.</span>
    </div>
  );
}

function ItemMeta({ item }: { item: FollowupItem }) {
  const reminded = nudgedDay(item);
  const parts = [
    item.status === "snoozed" && "Snoozed",
    item.due && `Due ${dayLabel(item.due)}`,
    item.next && `Next: ${item.next}`,
    item.notes.length > 0 && `Notes: ${item.notes.join("; ")}`,
    item.nudge && "Telegram reminder on",
    reminded && `Last reminded ${reminded}`,
  ].filter(Boolean);
  return parts.length ? <>{parts.join(" · ")}</> : null;
}

function ItemEditor({ edit, state, onChange, onSave, onCancel }: { edit: Edit; state: EditState; onChange: (draft: Partial<ItemDraft>) => void; onSave: (incompleteDate: boolean) => void; onCancel: () => void }) {
  const textRef = useRef<HTMLInputElement>(null);
  useEffect(() => { textRef.current?.focus(); }, []);
  const { draft, errors, saving } = edit;
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onSave(hasIncompleteDate(event.currentTarget)); };
  const oddDate = draft.due !== "" && !isIsoDay(draft.due);
  return (
    <li className="ui-list-row lists__editor">
      <form className="lists__form" onSubmit={submit} noValidate aria-label={`Edit: ${edit.base.text}`}>
        {state !== "same" && (
          <p className="lists__notice" role="status">
            {state === "changed" && "Amara updated this while you were editing. Saving keeps only the fields you changed."}
            {state === "done" && "Amara marked this done while you were editing. Saving still updates it."}
            {state === "gone" && "This is no longer on the list. Your edit is still here, so you can save it as a new item."}
          </p>
        )}
        <TextField ref={textRef} label="Text" value={draft.text} error={errors.text} onChange={(e) => onChange({ text: e.target.value })} />
        <div className="lists__form-row">
          <TextField label="Due date (optional)" type="date" value={isIsoDay(draft.due) ? draft.due : ""} error={errors.due}
            description={oddDate ? <>Saved as “{draft.due}”. <button type="button" className="lists__link" onClick={() => onChange({ due: "" })}>Clear it</button></> : undefined}
            onChange={(e) => onChange({ due: e.target.value })} />
          <TextField label="Next step (optional)" value={draft.next} error={errors.next} onChange={(e) => onChange({ next: e.target.value })} />
        </div>
        <TelegramChoice value={draft.nudge} onChange={(nudge) => onChange({ nudge })} />
        {errors.form && <p className="lists__error" role="alert">{errors.form}</p>}
        <div className="lists__form-actions">
          <Button size="small" variant="plain" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button size="small" variant="primary" type="submit" loading={saving}>{state === "gone" ? "Save as new item" : "Save"}</Button>
        </div>
      </form>
    </li>
  );
}

function AddItemForm({ onAdd, onCancel, initialText = "" }: { onAdd: (draft: ItemDraft) => Promise<string | null>; onCancel: () => void; initialText?: string }) {
  const [draft, setDraft] = useState<ItemDraft>({ text: initialText, due: "", next: "", nudge: false });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const textRef = useRef<HTMLInputElement>(null);
  useEffect(() => { textRef.current?.focus(); }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: FieldErrors = { text: textError(draft.text), next: nextError(draft.next), due: hasIncompleteDate(event.currentTarget) ? INCOMPLETE_DATE : undefined };
    setErrors(found);
    if (hasErrors(found)) return;
    setSaving(true);
    const form = await onAdd(draft);
    setSaving(false);
    if (form) setErrors({ form });
  };
  return (
    <form className="lists__form lists__add" onSubmit={(e) => { void submit(e); }} noValidate aria-label="Add item">
      <TextField ref={textRef} label="Text" value={draft.text} error={errors.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
      <div className="lists__form-row">
        <TextField label="Due date (optional)" type="date" value={draft.due} error={errors.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} />
        <TextField label="Next step (optional)" value={draft.next} error={errors.next} onChange={(e) => setDraft({ ...draft, next: e.target.value })} />
      </div>
      <TelegramChoice value={draft.nudge} onChange={(nudge) => setDraft({ ...draft, nudge })} />
      {errors.form && <p className="lists__error" role="alert">{errors.form}</p>}
      <div className="lists__form-actions">
        <Button size="small" variant="plain" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button size="small" variant="primary" type="submit" loading={saving}>Add item</Button>
      </div>
    </form>
  );
}

function AddTopicForm({ onAdd }: { onAdd: (topic: string, until: string) => Promise<string | null> }) {
  const [topic, setTopic] = useState("");
  const [until, setUntil] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const topicRef = useRef<HTMLInputElement>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: FieldErrors = { text: topicError(topic), due: hasIncompleteDate(event.currentTarget) ? INCOMPLETE_DATE : undefined };
    setErrors(found);
    if (hasErrors(found)) return;
    setSaving(true);
    const form = await onAdd(topic.trim(), until);
    setSaving(false);
    if (form) { setErrors({ form }); return; }
    setTopic("");
    setUntil("");
    topicRef.current?.focus();
  };
  return (
    <form className="lists__form lists__add" onSubmit={(e) => { void submit(e); }} noValidate aria-label="Add topic">
      <div className="lists__form-row lists__form-row--end">
        <TextField ref={topicRef} label="Topic" value={topic} error={errors.text} onChange={(e) => setTopic(e.target.value)} />
        <TextField label="Until (optional)" type="date" value={until} error={errors.due} onChange={(e) => setUntil(e.target.value)} />
        <Button variant="secondary" type="submit" loading={saving}>Add topic</Button>
      </div>
      {errors.form && <p className="lists__error" role="alert">{errors.form}</p>}
    </form>
  );
}

function SectionTitle({ headingRef, children }: { headingRef: RefObject<HTMLSpanElement | null>; children: ReactNode }) {
  return <span ref={headingRef} tabIndex={-1} className="lists__section-title">{children}</span>;
}

function mutedSubtitle(muted: MutedTopic) {
  if (!muted.until) return "No end date";
  return muted.active ? `Until ${dayLabel(muted.until)}` : `Ended ${dayLabel(muted.until)}. Amara can bring this up again.`;
}

/** Chat & Agents › Lists: Amara's follow-ups (~/.hermes/amara), which she and the app both change. */
const FIRST_GLANCE = 4;

/** Round 6 (mock-up 21): a due chip for every open row: overdue, today, the day, or someday. */
const shortDay = (iso: string) => new Date(`${iso}T12:00:00+09:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" });
function DueChip({ due, today }: { due: string | null; today: string }) {
  const st = dueState(due, today);
  return <span className="td-due" data-kind={st === "overdue" ? "over" : st === "today" ? "today" : "later"}>{st === "overdue" ? "● Overdue" : st === "today" ? "● Due today" : st === "later" ? shortDay(due as string) : "Someday"}</span>;
}

export function ListsField({ refreshSignal, variant }: { refreshSignal?: number; /** Round 6: Today's one-card To-dos (mock-up 21). */ variant?: "today" }) {
  const [lists, setLists] = useState<FollowupLists | null>(null);
  const [loadError, setLoadError] = useState<FollowupErrorKind | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState<string | null>(null);
  /** The app's own line after an add. Cleared by the next action. */
  const [ack, setAck] = useState<string | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  // Drafts live here rather than in the rows, so a row Amara closes keeps its edit on screen.
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ target: FocusTarget } | null>(null);
  const loadSeq = useRef(0);
  const openHeading = useRef<HTMLSpanElement>(null);
  const doneHeading = useRef<HTMLSpanElement>(null);
  const mutedHeading = useRef<HTMLSpanElement>(null);

  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    return listFollowups().then((next) => {
      if (seq !== loadSeq.current) return;
      setLists(next);
      setLoadError(null);
      // design-1111v: Needs you today points at overdue and due-today items; it re-reads from this.
      window.dispatchEvent(new CustomEvent(TODOS_EVENT, { detail: next }));
    }, (error: unknown) => {
      if (seq !== loadSeq.current) return;
      const kind = followupErrorKind(error);
      console.warn(`[lists] read failed: ${kind}`);
      setLoadError(kind);
    });
  }, []);

  const refresh = useCallback(() => { void load(); }, [load]);
  useEffect(() => { void load(); }, [load, refreshSignal]);
  useWindowFocus(refresh);

  // Runs after the refreshed rows commit. A removed row's button is gone, so focus would fall to <body>.
  useEffect(() => {
    if (!focusRequest) return;
    const { target } = focusRequest;
    if (typeof target === "object") (document.getElementById(target.elementId) ?? openHeading.current)?.focus();
    else if (document.activeElement === document.body || document.activeElement === null) ({ open: openHeading, done: doneHeading, muted: mutedHeading })[target].current?.focus();
  }, [focusRequest]);

  const setEdit = (id: number, change: Partial<Edit>) => setEdits((all) => (all[id] ? { ...all, [id]: { ...all[id], ...change } } : all));
  const closeEdit = (id: number) => setEdits((all) => { const rest = { ...all }; delete rest[id]; return rest; });

  // What the backend stored is what shows, even if the re-read that follows fails.
  const showSaved = (saved: FollowupItem) => setLists((all) => all && {
    ...all,
    open: all.open.some((item) => item.id === saved.id) ? all.open.map((item) => (item.id === saved.id ? saved : item)) : saved.done ? all.open : [...all.open, saved],
    recentlyDone: all.recentlyDone.map((item) => (item.id === saved.id ? saved : item)),
  });
  const showSavedTopic = (saved: MutedTopic) => setLists((all) => all && {
    ...all,
    muted: all.muted.some((row) => row.topic.toLowerCase() === saved.topic.toLowerCase())
      ? all.muted.map((row) => (row.topic.toLowerCase() === saved.topic.toLowerCase() ? saved : row))
      : [...all.muted, saved],
  });

  const retry = async () => {
    setPending((keys) => [...keys, "load"]);
    await load();
    setPending((keys) => keys.filter((key) => key !== "load"));
  };

  const runAction = async (key: string, work: () => Promise<unknown>, success: string, focus: FocusTarget, goneIsFine = false) => {
    setActionError(null);
    setNote(null);
    setAck(null);
    setPending((keys) => [...keys, key]);
    let failed = false;
    try {
      await work();
      setStatus(success);
    } catch (error) {
      const kind = followupErrorKind(error);
      console.warn(`[lists] change failed: ${kind}`);
      if (goneIsFine && kind === "not_found") setStatus("That was already gone.");
      else { failed = true; setActionError(FOLLOWUP_ERROR_COPY[kind]); }
    }
    setPending((keys) => keys.filter((other) => other !== key));
    setConfirm(null);
    await load();
    if (!failed) setFocusRequest({ target: focus });
  };

  const addItem = async (draft: ItemDraft) => {
    const input = { text: draft.text.trim(), due: draft.due || undefined, next: draft.next.trim() || undefined, nudge: draft.nudge };
    let saved: FollowupItem;
    try {
      saved = await addFollowupItem(input);
    } catch (error) {
      await load();
      return FOLLOWUP_ERROR_COPY[followupErrorKind(error)];
    }
    setAdding(false);
    showSaved(saved);
    setNote(changedBySave(input, saved) ? CLEANED_NOTE : null);
    // Whether Telegram Amara is switched on is only worth saying when the person asked for a reminder.
    const telegramOn = saved.nudge
      ? await invokeBound<{ nudges?: { telegram?: boolean } }>("proactive_settings_get").then((s) => (typeof s?.nudges?.telegram === "boolean" ? s.nudges.telegram : null), () => null)
      : null;
    const line = addedAck(saved, telegramOn);
    setAck(line);
    await load();
    setFocusRequest({ target: { elementId: "lists-add" } });
    return null;
  };

  const addTopic = async (topic: string, until: string) => {
    let saved: MutedTopic;
    try {
      saved = await addMutedTopic(topic, until || undefined);
    } catch (error) {
      await load();
      return FOLLOWUP_ERROR_COPY[followupErrorKind(error)];
    }
    showSavedTopic(saved);
    setNote(saved.topic === topic ? null : CLEANED_NOTE);
    setStatus(`Amara won't mention ${saved.topic}.`);
    await load();
    return null;
  };

  const saveEdit = async (edit: Edit, state: EditState, incompleteDate: boolean) => {
    const { base, draft } = edit;
    const errors: FieldErrors = { text: textError(draft.text), next: nextError(draft.next), due: incompleteDate ? INCOMPLETE_DATE : undefined };
    if (hasErrors(errors)) { setEdit(base.id, { errors }); return; }
    const patch = itemPatch(base, draft);
    const leaveTo = { target: { elementId: `lists-edit-${base.id}` } };
    if (state !== "gone" && Object.keys(patch).length === 0) { closeEdit(base.id); setFocusRequest(leaveTo); return; }
    setEdit(base.id, { saving: true, errors: {} });
    setNote(null);
    const input = { text: draft.text.trim(), due: isIsoDay(draft.due) ? draft.due : undefined, next: draft.next.trim() || undefined, nudge: draft.nudge };
    let saved: FollowupItem;
    try {
      saved = await (state === "gone" ? addFollowupItem(input) : updateFollowupItem(base.id, patch));
    } catch (error) {
      const kind = followupErrorKind(error);
      console.warn(`[lists] save failed: ${kind}`);
      setEdit(base.id, { saving: false, errors: { form: FOLLOWUP_ERROR_COPY[kind] } });
      await load();
      return;
    }
    closeEdit(base.id);
    showSaved(saved);
    setNote(changedBySave(state === "gone" ? input : patch, saved) ? CLEANED_NOTE : null);
    setStatus("Saved.");
    await load();
    setFocusRequest(leaveTo);
  };

  const confirmed = () => {
    if (!confirm) return;
    if (confirm.kind === "item") void runAction("confirm", () => deleteFollowupItem(confirm.item.id), "Deleted.", confirm.section, true);
    else void runAction("confirm", () => deleteMutedTopic(confirm.topic), `Amara can mention ${confirm.topic} again.`, "muted", true);
  };

  const isPending = (key: string) => pending.includes(key);
  const banners = [...new Set([loadError ? FOLLOWUP_ERROR_COPY[loadError] : null, actionError].filter((text): text is string => !!text))];
  const count = lists?.open.length ?? 0;
  const [quick, setQuick] = useState("");
  const today6 = variant === "today";
  const header = today6 ? null : <PageHero title="To-dos" statement={!lists ? "Keeping track" : count === 0 ? "Nothing open" : `${count} open`} detail="Your personal to-dos. Amara updates these too. Enterprise work lives in Enterprise › Tasks." />;
  const live = <p className="ui-visually-hidden" role="status">{status}</p>;

  if (!lists) {
    return (
      <div className={today6 ? "td-card lists" : "lists page-inset"} data-modern="" data-variant={today6 ? "today" : undefined}>
        {today6 ? <div className="td-hd"><h2 className="td-h2l">To-dos</h2></div> : header}
        {live}
        {loadError
          ? <Card title="Lists unavailable"><div className="lists__unavailable" role="alert"><p>{FOLLOWUP_ERROR_COPY[loadError]}</p><Button size="small" loading={isPending("load")} onClick={() => { void retry(); }}>Try again</Button></div></Card>
          : <Card title="Open"><p className="lists__empty" role="status">Loading lists…</p></Card>}
      </div>
    );
  }

  const stateOf = (edit: Edit): EditState => {
    const open = lists.open.find((item) => item.id === edit.base.id);
    if (open) return sameContent(open, edit.base) ? "same" : "changed";
    return lists.recentlyDone.some((item) => item.id === edit.base.id) ? "done" : "gone";
  };
  const openIds = new Set(lists.open.map((item) => item.id));
  // An item that left Open while being edited stays in its place until the edit is saved or cancelled.
  const openRows = [...lists.open, ...Object.values(edits).filter((edit) => !openIds.has(edit.base.id)).map((edit) => edit.base)];
  const doneRows = lists.recentlyDone.filter((item) => !edits[item.id]);
  const today = todayIso();
  const later = openRows.slice(FIRST_GLANCE);

  const openRow = (item: FollowupItem) => {
    const edit = edits[item.id];
    if (edit) {
      const state = stateOf(edit);
      return <ItemEditor key={item.id} edit={edit} state={state}
        onChange={(change) => setEdit(item.id, { draft: { ...edit.draft, ...change } })}
        onSave={(incompleteDate) => { void saveEdit(edit, state, incompleteDate); }}
        onCancel={() => { closeEdit(item.id); setFocusRequest({ target: { elementId: `lists-edit-${item.id}` } }); }} />;
    }
    const due = dueState(item.due, today);
    return (
      <ListRow key={item.id} className="lists__row" title={item.text} subtitle={<ItemMeta item={item} />}
        value={due === "overdue" || due === "today" ? <Badge tone={DUE_BADGE[due].tone}>{DUE_BADGE[due].label}</Badge> : undefined}
        accessory={<>
          <Button size="small" variant="secondary" aria-label={`Done: ${item.text}`} loading={isPending(`done:${item.id}`)} onClick={() => { void runAction(`done:${item.id}`, () => markFollowupDone(item.id), "Marked done.", "open"); }}>Done</Button>
          <Button id={`lists-edit-${item.id}`} size="small" variant="secondary" aria-label={`Edit: ${item.text}`} onClick={() => setEdits((all) => ({ ...all, [item.id]: { base: item, draft: draftFrom(item), errors: {}, saving: false } }))}>Edit</Button>
          <Button size="small" variant="plain" aria-label={`Delete: ${item.text}`} onClick={() => setConfirm({ kind: "item", item, section: "open" })}>Delete</Button>
        </>} />
    );
  };

  const quietCards = (
    <>
      <Card title={<SectionTitle headingRef={doneHeading}>Done recently</SectionTitle>}>
        <p className="lists__description">Finished in the last 30 days.</p>
        {doneRows.length > 0
          ? (
            <InsetGroup aria-label="Done recently">
              {doneRows.map((item) => (
                <ListRow key={item.id} className="lists__row" title={item.text} subtitle={item.done ? `Done ${dayLabel(item.done)}` : "Done"}
                  accessory={<>
                    <Button size="small" variant="secondary" aria-label={`Reopen: ${item.text}`} loading={isPending(`reopen:${item.id}`)} onClick={() => { void runAction(`reopen:${item.id}`, () => reopenFollowupItem(item.id), "Reopened.", "done"); }}>Reopen</Button>
                    <Button size="small" variant="plain" aria-label={`Delete: ${item.text}`} onClick={() => setConfirm({ kind: "item", item, section: "done" })}>Delete</Button>
                  </>} />
              ))}
            </InsetGroup>
          )
          : <p className="lists__empty">Nothing done in the last 30 days.</p>}
      </Card>

      <Card title={<SectionTitle headingRef={mutedHeading}>Not mentioning</SectionTitle>}>
        <p className="lists__description">Topics Amara won't bring up. With no date, that lasts until you remove it.</p>
        {lists.muted.length > 0
          ? (
            <InsetGroup aria-label="Not mentioning">
              {lists.muted.map((muted) => (
                <ListRow key={muted.topic} className="lists__row" title={muted.topic} subtitle={mutedSubtitle(muted)}
                  accessory={<Button size="small" variant="plain" aria-label={`Remove: ${muted.topic}`} onClick={() => setConfirm({ kind: "muted", topic: muted.topic })}>Remove</Button>} />
              ))}
            </InsetGroup>
          )
          : <p className="lists__empty">No muted topics. Amara can bring up anything.</p>}
        <AddTopicForm onAdd={addTopic} />
      </Card>
    </>
  );
  const dialog = (
      <Dialog open={confirm !== null} title={confirm?.kind === "muted" ? "Remove this topic?" : "Delete this item?"}
        confirmLabel={confirm?.kind === "muted" ? "Remove" : "Delete"} destructive busy={isPending("confirm")}
        onConfirm={confirmed} onCancel={() => setConfirm(null)}>
        {confirm?.kind === "item" && `“${confirm.item.text}” will be gone from Amara's list. This can't be undone.`}
        {confirm?.kind === "muted" && `Amara will be able to bring up “${confirm.topic}” again.`}
      </Dialog>
  );
  if (today6) {
    const quietCount = later.length + doneRows.length + lists.muted.length;
    const todayRow = (item: FollowupItem) => {
      if (edits[item.id]) return openRow(item);
      return (
        <li key={item.id} className="td-todo">
          <button type="button" className="td-todo__box" aria-label={`Done: ${item.text}`} disabled={isPending(`done:${item.id}`)} onClick={() => { void runAction(`done:${item.id}`, () => markFollowupDone(item.id), "Marked done.", "open"); }} />
          <span className="td-todo__t"><b>{item.text}</b><span className="td-s"><ItemMeta item={item} /></span></span>
          <span className="td-todo__end">
            <span className="td-todo__acts">
              <Button id={`lists-edit-${item.id}`} size="small" variant="plain" aria-label={`Edit: ${item.text}`} onClick={() => setEdits((all) => ({ ...all, [item.id]: { base: item, draft: draftFrom(item), errors: {}, saving: false } }))}>Edit</Button>
              <Button size="small" variant="plain" aria-label={`Delete: ${item.text}`} onClick={() => setConfirm({ kind: "item", item, section: "open" })}>Delete</Button>
            </span>
            <DueChip due={item.due} today={today} />
          </span>
        </li>
      );
    };
    return (
      <section className="td-card lists" aria-labelledby="td-todos" data-variant="today">
        {live}
        <div className="td-hd"><span className="td-row"><h2 id="td-todos" className="td-h2l">To-dos</h2><span className="td-k">· {count} open</span></span><span className="td-k">Amara updates these too · Enterprise work lives in Enterprise › Tasks</span></div>
        {banners.map((text) => <div key={text} className="lists__banner" role="alert"><p>{text}</p>{loadError && text === FOLLOWUP_ERROR_COPY[loadError] && <Button size="small" loading={isPending("load")} onClick={() => { void retry(); }}>Try again</Button>}</div>)}
        {note && <p className="lists__notice" role="status">{note}</p>}
        {ack && <p className="lists__ack" role="status">{ack}</p>}
        {adding ? <AddItemForm initialText={quick} onAdd={async (d) => { const r = await addItem(d); if (!r) setQuick(""); return r; }} onCancel={() => { setAdding(false); setFocusRequest({ target: { elementId: "lists-add" } }); }} />
          : <form className="td-add" onSubmit={(e) => { e.preventDefault(); setAdding(true); }}>
            <input id="td-quick" className="td-input" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Add a to-do — “call the bank Friday” works" aria-label="Add a to-do" />
            <Button id="lists-add" type="submit" variant="primary" aria-label="Add item">Add</Button>
          </form>}
        <h2 className="sr-only"><SectionTitle headingRef={openHeading}>Open</SectionTitle></h2>
        {openRows.length > 0
          ? <ul className="td-todos" aria-label="Open items">{openRows.slice(0, FIRST_GLANCE).map(todayRow)}</ul>
          : <p className="lists__empty">Nothing open. Amara isn&apos;t following up on anything.</p>}
        <More label={`Done and not mentioning (${quietCount})`}>
          {later.length > 0 && <ul className="td-todos" aria-label="More open items">{later.map(todayRow)}</ul>}
          {quietCards}
        </More>
        {dialog}
      </section>
    );
  }

  return (
    <div className="lists page-inset">
      {header}
      {live}
      {banners.map((text) => (
        <div key={text} className="lists__banner" role="alert">
          <p>{text}{loadError && text === FOLLOWUP_ERROR_COPY[loadError] ? " This is the last version that loaded." : ""}</p>
          {loadError && text === FOLLOWUP_ERROR_COPY[loadError] && <Button size="small" loading={isPending("load")} onClick={() => { void retry(); }}>Try again</Button>}
        </div>
      ))}
      {note && <p className="lists__notice" role="status">{note}</p>}
      {ack && <p className="lists__ack" role="status">{ack}</p>}

      <Card title={<SectionTitle headingRef={openHeading}>Open</SectionTitle>}
        accessory={!adding && <Button id="lists-add" size="small" variant="secondary" onClick={() => setAdding(true)}>Add item</Button>}>
                {adding && <AddItemForm onAdd={addItem} onCancel={() => { setAdding(false); setFocusRequest({ target: { elementId: "lists-add" } }); }} />}
        {openRows.length > 0
          ? <InsetGroup aria-label="Open items">{openRows.slice(0, FIRST_GLANCE).map(openRow)}</InsetGroup>
          : <p className="lists__empty">Nothing open. Amara isn't following up on anything.</p>}
      </Card>

      <More label={later.length > 0 ? `${later.length} more, done and not mentioning` : "Done and not mentioning"}>
      {later.length > 0 && <InsetGroup title="More open" aria-label="More open items">{later.map(openRow)}</InsetGroup>}
      {quietCards}
      </More>

      {dialog}
    </div>
  );
}
