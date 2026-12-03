/**
 * design-1202: the health notices as macOS notifications, while Amara is open. Every 15 minutes (first
 * check 90 s after launch) it reads the same inputs as Data & app › Notifications, applies the per-notice
 * switches, "Also send them as Mac notifications" and "Only when the strap is worn", and hands what's left
 * to `health_notify`, which shows each kind at most once per Tokyo day. Nothing is scheduled with the
 * system and nothing runs while Amara is closed.
 */
import { commands as bound } from "../bindings.gen";
import { readAlertExtra, jstClock } from "./alertInputs";
import { CUES_SEEN_KEY, cueNotice, LUCID_SETTINGS, settingValue } from "./lucidModel";
import { illnessModel, inAppAlerts, NOTIF_KEY, notifPrefs, notifyTargets, stressModel, type Alert } from "./noopPagesModel";

export const FIRST_CHECK_MS = 90_000;
export const EVERY_MS = 15 * 60_000;

async function orNull<T>(f: () => Promise<T>): Promise<T | null> { try { return await f(); } catch { return null; } }

/** One check: returns the notices handed to the Mac (the Rust side may still skip one already sent today). */
export async function checkOnce(): Promise<Alert[]> {
  const prefs = notifPrefs(typeof localStorage === "undefined" ? null : localStorage.getItem(NOTIF_KEY));
  if (!prefs.system) return [];
  const [stress, illness, extra, worn] = await Promise.all([
    orNull(async () => stressModel(await bound.whoopStress(null))),
    orNull(async () => illnessModel(await bound.whoopIllness())),
    readAlertExtra(),
    orNull(() => bound.noopStrapWorn()),
  ]);
  const alerts = inAppAlerts({ stress, illness, ...extra, ...jstClock() });
  const out = notifyTargets(alerts, prefs, worn?.worn ?? null);
  for (const a of out) await bound.healthNotify(a.id, a.title, a.body).catch(() => false);
  // Lucid: one Mac notice when the Lucid log records new cues (lucidDream.notifyOnCue; the first read sets the baseline).
  const lucid = await orNull(() => bound.noopLucidSummary());
  if (lucid && typeof localStorage !== "undefined") {
    const settings = await orNull(() => bound.noopSettings());
    const notifyOn = settingValue(settings as Record<string, unknown> | null, LUCID_SETTINGS.find((s) => s.key === "lucidDream.notifyOnCue")!) as boolean;
    const raw = localStorage.getItem(CUES_SEEN_KEY);
    const c = cueNotice(lucid.cuesSent, raw == null ? null : Number(raw), notifyOn);
    localStorage.setItem(CUES_SEEN_KEY, String(c.seen));
    if (c.notify) {
      const a: Alert = { id: "lucid-cue", tone: "neutral", title: "Lucid cue recorded", body: `${c.newCues} new ${c.newCues === 1 ? "cue" : "cues"} in the Lucid log.` };
      await bound.healthNotify(a.id, a.title, a.body).catch(() => false);
      out.push(a);
    }
  }
  return out;
}

/** Starts the in-app loop; returns a stop function. */
export function startHealthNotifier(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    if (stopped) return;
    void checkOnce().catch(() => []).finally(() => { if (!stopped) timer = setTimeout(tick, EVERY_MS); });
  };
  timer = setTimeout(tick, FIRST_CHECK_MS);
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
