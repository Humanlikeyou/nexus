/**
 * N3 fixes: the Feedback soundscape's master volume and on/off, kept in settings (the app's key-value store), so
 * a session starts the way the last one was left. Separate from feedbackSound.ts, which stays free of the bridge
 * (the node test runner imports it through training.ts).
 */
import { loadKv, saveKv } from "../bridge";

export const SOUND_PREFS_KEY = "neuro.sound";
/** `null` = never chosen: the protocol decides (sound on for eyes-closed goals; its saved volume, else 70 %). */
export type SoundPrefs = { on: boolean | null; volume: number | null };
export const DEFAULT_SOUND_PREFS: SoundPrefs = { on: null, volume: null };

export function parseSoundPrefs(raw: unknown): SoundPrefs {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return { ...DEFAULT_SOUND_PREFS }; } }
  if (!v || typeof v !== "object") return { ...DEFAULT_SOUND_PREFS };
  const o = v as Record<string, unknown>;
  const volume = typeof o.volume === "number" && Number.isFinite(o.volume) ? Math.min(1, Math.max(0, o.volume)) : DEFAULT_SOUND_PREFS.volume;
  return { on: typeof o.on === "boolean" ? o.on : null, volume };
}

let memo: SoundPrefs | null = null;
export const peekSoundPrefs = () => memo;
export async function loadSoundPrefs(): Promise<SoundPrefs> {
  if (memo) return memo;
  try { memo = parseSoundPrefs(await loadKv(SOUND_PREFS_KEY)); } catch { memo = { ...DEFAULT_SOUND_PREFS }; }
  return memo;
}
export function saveSoundPrefs(patch: Partial<SoundPrefs>): SoundPrefs {
  memo = parseSoundPrefs({ ...(memo ?? DEFAULT_SOUND_PREFS), ...patch });
  void saveKv(SOUND_PREFS_KEY, JSON.stringify(memo)).catch(() => undefined);
  return memo;
}
/** Tests only. */
export function resetSoundPrefs() { memo = null; }
