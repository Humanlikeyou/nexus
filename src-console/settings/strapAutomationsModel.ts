// Strap automations (NOOP AutomationsView): the settings Amara's strap link reads, with NOOP's keys, defaults and
// ranges (src-tauri/src/commands/whoop/automations.rs `settings_from` mirrors these), plus the status wording.
import type { AutomationStatus_Serialize } from "../bindings.gen";

export const KEYS = {
  wristAlerts: "notif.masterEnabled",
  inactivity: "inactivity.enabled",
  threshold: "inactivity.thresholdMinutes",
  reNudge: "inactivity.reNudgeMinutes",
  activeHours: "inactivity.activeHoursEnabled",
  activeStart: "inactivity.activeStartMinutes",
  activeEnd: "inactivity.activeEndMinutes",
  doubleTap: "behavior.doubleTapAction",
  lockOff: "behavior.autoLockOnWristOff",
  lockAway: "behavior.lockOnWalkAway",
} as const;

export type Automation = {
  wristAlerts: boolean; inactivity: boolean; threshold: number; reNudge: number;
  activeHours: boolean; activeStart: number; activeEnd: number; doubleTap: TapAction; lockOff: boolean; lockAway: boolean;
};

export type TapAction = "none" | "buzzBack" | "hapticClock" | "markMoment" | "lockScreen";
/** NOOP's double-tap choices Amara does. NOOP's sleep mark and Shortcuts aren't in Amara and read as Nothing. */
export const DOUBLE_TAP_OPTIONS: { value: TapAction; label: string }[] = [
  { value: "none", label: "Nothing" },
  { value: "buzzBack", label: "Buzz back" },
  { value: "hapticClock", label: "Buzz the time" },
  { value: "markMoment", label: "Mark a moment" },
  { value: "lockScreen", label: "Lock the Mac" },
];

export const RANGES = { threshold: [15, 240], reNudge: [5, 240] } as const;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

export function readAutomation(s: Record<string, unknown> | null): Automation {
  const b = (k: string, d: boolean) => (typeof s?.[k] === "boolean" ? (s[k] as boolean) : d);
  const n = (k: string, d: number, lo: number, hi: number) => (typeof s?.[k] === "number" && Number.isFinite(s[k]) ? clamp(s[k] as number, lo, hi) : d);
  const tap = s?.[KEYS.doubleTap];
  return {
    wristAlerts: b(KEYS.wristAlerts, false),
    inactivity: b(KEYS.inactivity, false),
    threshold: n(KEYS.threshold, 45, ...RANGES.threshold),
    reNudge: n(KEYS.reNudge, 30, ...RANGES.reNudge),
    activeHours: b(KEYS.activeHours, true),
    activeStart: n(KEYS.activeStart, 540, 0, 1439),
    activeEnd: n(KEYS.activeEnd, 1020, 0, 1439),
    doubleTap: DOUBLE_TAP_OPTIONS.some((o) => o.value === tap) ? (tap as TapAction) : "none",
    lockOff: b(KEYS.lockOff, false),
    lockAway: b(KEYS.lockAway, false),
  };
}

export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** "07:30" → 450 minutes after midnight, or null. */
export function parseHHMM(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  return h > 23 || mi > 59 ? null : h * 60 + mi;
}
/** Whole minutes inside [lo, hi], or null. */
export function parseMinutes(t: string, lo: number, hi: number): number | null {
  if (!/^\d{1,3}$/.test(t.trim())) return null;
  const n = Number(t);
  return n >= lo && n <= hi ? n : null;
}

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" });

/** What the automations did lately, newest facts only; empty when nothing has happened yet. */
export function statusLines(st: AutomationStatus_Serialize | null): string[] {
  if (!st) return [];
  const out: string[] = [];
  if (st.worn != null) out.push(st.worn ? "Strap on your wrist" : `Strap off your wrist${st.lastWristAt ? ` since ${clock(st.lastWristAt)}` : ""}`);
  if (st.lastInactivityBuzzAt) out.push(`Inactivity buzz at ${clock(st.lastInactivityBuzzAt)}${st.lastInactivityMinutes ? ` after ${st.lastInactivityMinutes} min still` : ""}`);
  if (st.lastTapAt && st.lastTapAction) out.push(`Double-tap at ${clock(st.lastTapAt)}: ${st.lastTapAction}`);
  if (st.lastLockAt) out.push(`Locked the Mac at ${clock(st.lastLockAt)}${st.lastLockReason ? ` (${st.lastLockReason})` : ""}`);
  return out;
}
