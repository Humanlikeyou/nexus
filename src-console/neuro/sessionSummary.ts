/**
 * Neuro redesign N4: one saved session as the Sessions rail card and the session detail read it. Pure: it maps
 * what was saved (the recording, the session file's training summary `detail`, a Heart / Breath record, a
 * Hemi-Sync link, calibration reports) and never invents a value. Older records simply have fewer fields:
 * pre-N3 Body / stillness, heart-rate-goal and resonance records, raw recordings and Hemi-Sync sessions all map.
 */
import type { CalibrationReport, SessionDetail } from "../bindings.gen";
import type { RecordedSession } from "../types";
import type { BioRecord } from "./bio/engine";
import { feedbackProtocol } from "./feedbackProtocols";
import type { RecordingListItem } from "./recordings";

export type SessionMode = "brain" | "heart" | "breath" | "body" | "resonance" | "hemisync" | "record";
export const MODE_LABEL: Record<SessionMode, string> = {
  brain: "Feedback · Brain", heart: "Feedback · Heart", breath: "Feedback · Breath",
  body: "Feedback · Body (older)", resonance: "Feedback · Resonance (older)", hemisync: "Hemi-Sync", record: "Just record",
};

export type Artifacts = { jaw: number; blink: number; motion: number; unit: "events" | "seconds held" };
export type SessionCard = {
  id: string; startedAt: string; durationSecs: number;
  mode: SessionMode; modeLabel: string;
  protocolName: string | null;
  birds: number | null; calmSeconds: number | null;
  /** Clean (usable-signal) share of the training time, 0–100. */
  cleanPct: number | null;
  /** Score per point over the session, 0–100 (null where no valid tick), and the share in target per point. */
  score: Array<number | null>; inTarget: Array<number | null>;
  scoreKind: "protocol" | "calm" | null;
  avgScore: number | null;
  artifacts: Artifacts | null;
  relaxationBaseline: number | null; alphaRatio: number | null;
  /** Heart / Breath only, from Muse forehead PPG: estimates. */
  ppg: { rmssdMs: number | null; coherence: number | null } | null;
  /** Older heart-rate-goal and Body records. */
  goalHr: number | null; hrStart: number | null; hrEnd: number | null; goodPct: number | null;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nz = (v: unknown) => (finite(v) ? v : null);

function artifactsOf(d: SessionDetail | null | undefined): Artifacts | null {
  if (!d) return null;
  const ev = d.artifact_events ?? {}, held = d.held_seconds ?? {};
  if (Object.keys(ev).length) return { jaw: ev.jaw ?? 0, blink: ev.blink ?? 0, motion: ev.movement ?? 0, unit: "events" };
  if (["jaw", "blink", "movement"].some((k) => finite(held[k]))) return { jaw: held.jaw ?? 0, blink: held.blink ?? 0, motion: held.movement ?? 0, unit: "seconds held" };
  return null;
}

/** The PPG estimate exactly as bioMetric.ts saved it (no HRV is computed here), with any non-number dropped to null. */
function savedEstimate(e: BioRecord["ppgEstimate"]): SessionCard["ppg"] {
  if (!e || typeof e !== "object") return null;
  const out: NonNullable<SessionCard["ppg"]> = { rmssdMs: null, coherence: null };
  for (const k of ["rmssdMs", "coherence"] as const) out[k] = nz(e[k]);
  return out;
}

/** Mode from what was saved: a Hemi-Sync link, a Heart / Breath (or older) record, a training summary, or none. */
export function modeOf(item: Pick<RecordingListItem, "protocol">, detail: SessionDetail | null | undefined, bio: BioRecord | null | undefined, hemisync: boolean): SessionMode {
  if (hemisync) return "hemisync";
  if (bio) {
    const m = bio.mode as string;
    return m === "heart" || m === "breath" || m === "body" || m === "resonance" ? m : "heart";
  }
  if (detail || item.protocol) return "brain";
  return "record";
}

export function sessionCard(item: RecordingListItem, session: Pick<RecordedSession, "detail"> | null | undefined, bio: BioRecord | null | undefined, hemi: { title?: string | null } | null | undefined): SessionCard {
  const d = session?.detail ?? null;
  const mode = modeOf(item, d, bio, !!hemi);
  const score = d?.score ?? [];
  const valid = score.filter(finite);
  const bioProto = bio?.protocol ? feedbackProtocol(bio.protocol)?.name ?? null : null;
  const protocolName = mode === "hemisync" ? hemi?.title ?? null
    : bio ? bioProto ?? (bio.goalHr != null ? "Heart-rate goal" : mode === "body" ? "Stillness" : null)
      : d?.protocol_name ?? item.protocol ?? null;
  return {
    id: item.id, startedAt: item.startedAt, durationSecs: item.durationSecs, mode, modeLabel: MODE_LABEL[mode], protocolName,
    birds: d?.birds ?? (bio ? bio.birds : null),
    calmSeconds: nz(d?.calm_seconds) ?? nz(bio?.calmSeconds),
    cleanPct: nz(d?.clean_pct),
    score, inTarget: d?.in_target ?? [], scoreKind: d && score.length ? (d.score_kind === "protocol" ? "protocol" : "calm") : null,
    avgScore: valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : item.avgCalm != null ? Math.round(item.avgCalm) : null,
    artifacts: artifactsOf(d),
    relaxationBaseline: nz(d?.relaxation_baseline), alphaRatio: nz(d?.alpha_eyes_closed_ratio),
    ppg: (mode === "heart" || mode === "breath") ? savedEstimate(bio?.ppgEstimate) : null,
    goalHr: nz(bio?.goalHr), hrStart: nz(bio?.hrStart), hrEnd: nz(bio?.hrEnd), goodPct: nz(bio?.goodPct),
  };
}

/** "2 min 15 s", "45 s". */
export const calmText = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
/** The card's short facts, only those it has: "3 birds · 2 min 15 s calm · 92% clean". */
export function cardFacts(c: SessionCard): string[] {
  return [
    c.birds != null ? `${c.birds} bird${c.birds === 1 ? "" : "s"}` : null,
    c.calmSeconds != null ? `${calmText(c.calmSeconds)} calm` : null,
    c.cleanPct != null ? `${Math.round(c.cleanPct)}% clean` : null,
  ].filter((x): x is string => !!x);
}

/** SVG path of the score (0–100) across `w` × `h`; gaps break the line. Empty when there are under 2 points. */
export function sparkPath(score: Array<number | null>, w: number, h: number): string {
  const n = score.length;
  if (n < 2 || score.filter(finite).length < 2) return "";
  let d = "", pen = false;
  score.forEach((v, i) => {
    if (!finite(v)) { pen = false; return; }
    const x = (i / (n - 1)) * w, y = h - (Math.min(100, Math.max(0, v)) / 100) * h;
    d += `${pen ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  });
  return d;
}

/** Runs of points at least half in the target: the calm zones the chart shades, as [first, last] indexes. */
export function calmZones(inTarget: Array<number | null>, min = 0.5): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  inTarget.forEach((v, i) => {
    const on = finite(v) && v >= min;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { out.push([start, i - 1]); start = -1; }
  });
  if (start >= 0) out.push([start, inTarget.length - 1]);
  return out;
}

/**
 * The calibration that belongs to a session: a pre-session recording finished within `windowMin` minutes before
 * it started (the newest one). Its alpha peak counts only when it is fooof-lite's "clear" fit.
 */
export function calibrationFor(startedAt: string, reports: CalibrationReport[], windowMin = 30) {
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return null;
  const near = reports
    .filter((r) => r.kind === "pre_meditation" && Number.isFinite(Date.parse(r.createdAt ?? "")))
    .filter((r) => { const t = Date.parse(r.createdAt ?? ""); return t <= start + 60_000 && start - t <= windowMin * 60_000; })
    .sort((a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""))[0];
  if (!near) return null;
  const conds = near.conditions ?? [];
  const cond = (c: string) => conds.find((x) => x.condition === c)?.features ?? null;
  const open = cond("eyes_open"), closed = cond("eyes_closed");
  const peak = [closed, open].find((f) => f?.alphaPeakHz != null && f.alphaPeakClear === true) ?? null;
  return {
    at: near.createdAt ?? "",
    alphaOpen: nz(open?.relBands?.alpha), alphaClosed: nz(closed?.relBands?.alpha),
    alphaPeakHz: peak ? nz(peak.alphaPeakHz) : null,
    epochs: conds.reduce((n, c) => n + (c.epochsAccepted ?? 0), 0),
  };
}
