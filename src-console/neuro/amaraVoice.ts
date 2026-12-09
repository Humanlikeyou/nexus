/**
 * Amara speaks the calibration steps (2026-12-09, Taisun: "like the Muse app does"). The Muse app's narration says
 * Muse "is now listening to your brain signals. Relax, and let your mind flow naturally" (as reported by a user;
 * Muse's own guides: let your mind wander during the one-minute calibration). These are Amara's own lines with
 * that same guidance, pre-rendered in her voice (scripts/render-probe-cues.py) and read by `neuro_voice_line`.
 * Silent when Sound is off, when a line hasn't been rendered, or where audio can't play.
 */
import { invokeBound } from "../bridge";
import { peekSoundPrefs } from "./feedbackSoundPrefs";

export const VOICE_LINES = {
  calibration_open: "I'm listening to your brain signals now. Relax, rest your eyes on one point, and let your mind flow naturally.",
  calibration_closed: "Now close your eyes and take a slow, deep breath. I'm still listening. Let your mind flow naturally.",
  calibration_done: "That's it. You can open your eyes.",
} as const;
export type VoiceLine = keyof typeof VOICE_LINES;

const cache = new Map<VoiceLine, string | null>();
let current: HTMLAudioElement | null = null;

/** Plays one line in Amara's voice (stopping any line still playing). Resolves true when it started. */
export async function speakLine(line: VoiceLine, call?: typeof invokeBound): Promise<boolean> {
  if (peekSoundPrefs()?.on === false) return false;
  let url = cache.get(line);
  if (url === undefined) {
    try { const b64 = await (call ?? invokeBound)<string | null>("neuro_voice_line", { line }); url = b64 ? `data:audio/wav;base64,${b64}` : null; } catch { url = null; }
    cache.set(line, url);
  }
  if (!url || typeof Audio === "undefined") return false;
  try {
    current?.pause();
    const a = new Audio(url);
    a.volume = 0.9;
    current = a;
    await a.play();
    return true;
  } catch { return false; }
}

/** Tests only. */
export function resetVoice() { cache.clear(); current = null; }
