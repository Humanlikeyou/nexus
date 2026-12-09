/**
 * Neuro redesign N5: the Progress section's four series over the last 7, 30 or 90 days. Pure, from what was saved:
 * calibration reports (alpha peak, "clear" fits only), each session's training summary (calm time, birds, clean
 * time) and the Heart / Breath records (calm time, birds, and the PPG HRV estimates). Nothing is interpolated or
 * invented: a session without a value is left out of that series.
 */
import type { CalibrationReport } from "../bindings.gen";
import type { RecordedSession } from "../types";
import type { BioRecord } from "./bio/engine";

export type ProgressRange = 7 | 30 | 90;
export const PROGRESS_RANGES: ProgressRange[] = [7, 30, 90];
export type Point = { at: number; value: number };
export type SessionPoint = { at: number; calmMin: number | null; birds: number | null };

const DAY = 86_400_000;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const atOf = (iso: string | null | undefined) => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? t : null; };
/** Inside the window: from `days` days before `now` up to `now`. */
export const inWindow = (at: number, now: number, days: ProgressRange) => at <= now && now - at <= days * DAY;
const byTime = <T extends { at: number }>(xs: T[]) => xs.sort((a, b) => a.at - b.at);

/** Individual alpha peak (Hz) per calibration: eyes closed first, else eyes open, and only a "clear" fooof-lite fit. */
export function alphaPeakSeries(reports: CalibrationReport[], now: number, days: ProgressRange): Point[] {
  const out: Point[] = [];
  for (const r of reports) {
    const at = atOf(r.createdAt);
    if (at == null || !inWindow(at, now, days)) continue;
    const conds = r.conditions ?? [];
    const pick = ["eyes_closed", "eyes_open"].map((c) => conds.find((x) => x.condition === c)?.features ?? null)
      .find((f) => f != null && finite(f.alphaPeakHz) && f.alphaPeakClear === true);
    if (pick && finite(pick.alphaPeakHz)) out.push({ at, value: pick.alphaPeakHz });
  }
  return byTime(out);
}

/** Calm time (minutes) and birds per session: Brain sessions from their summary, Heart / Breath from their record. */
export function calmBirdsSeries(sessions: RecordedSession[], bio: BioRecord[], now: number, days: ProgressRange): SessionPoint[] {
  const out: SessionPoint[] = [];
  for (const s of sessions) {
    const d = s.detail, at = atOf(s.start);
    if (!d || at == null || !inWindow(at, now, days)) continue;
    const calm = finite(d.calm_seconds) ? d.calm_seconds / 60 : null, birds = finite(d.birds) ? d.birds : null;
    if (calm != null || birds != null) out.push({ at, calmMin: calm, birds });
  }
  for (const b of bio) {
    const at = atOf(b.at);
    if (at == null || !inWindow(at, now, days)) continue;
    // Older records have birds but no calm time; that is shown as birds only.
    out.push({ at, calmMin: finite(b.calmSeconds) ? b.calmSeconds / 60 : null, birds: finite(b.birds) ? b.birds : null });
  }
  return byTime(out);
}

/** Clean-time % (usable signal while training) per Brain session. */
export function cleanSeries(sessions: RecordedSession[], now: number, days: ProgressRange): Point[] {
  const out: Point[] = [];
  for (const s of sessions) {
    const at = atOf(s.start), v = s.detail?.clean_pct;
    if (at != null && finite(v) && inWindow(at, now, days)) out.push({ at, value: v });
  }
  return byTime(out);
}

/** HRV RMSSD (ms) and coherence (0–1) per Heart / Breath session, from Muse forehead PPG: estimates. */
export function ppgHeartSeries(bio: BioRecord[], now: number, days: ProgressRange): { rmssdMs: Point[]; coherence: Point[] } {
  const r: Point[] = [], c: Point[] = [];
  for (const b of bio) {
    const at = atOf(b.at), e = b.ppgEstimate;
    if (at == null || !e || !inWindow(at, now, days)) continue;
    if (finite(e.rmssdMs)) r.push({ at, value: e.rmssdMs });
    if (finite(e.coherence)) c.push({ at, value: e.coherence });
  }
  // Only regroups what bioMetric.ts saved; no HRV is computed here.
  const sortedR = byTime(r), sortedC = byTime(c);
  return { rmssdMs: sortedR, coherence: sortedC };
}

/** The latest value and its change since the first in the window (null with fewer than two points). */
export function trend(points: Point[]): { latest: number | null; change: number | null; n: number } {
  if (!points.length) return { latest: null, change: null, n: 0 };
  const latest = points[points.length - 1].value;
  return { latest, change: points.length >= 2 ? latest - points[0].value : null, n: points.length };
}
