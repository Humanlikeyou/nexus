/**
 * N3: plays the Feedback soundscape (Brain) from the training state: the rain level, the duck on a jaw clench,
 * and a bird each time the count goes up. Plain Web Audio through bio/soundscape.ts; no sound files.
 */
import { useEffect, useMemo, useRef } from "react";
import { createSoundscape } from "./bio/soundscape";
import type { Scape } from "./bio/engine";
import type { TrainingState } from "./training";

export function useFeedbackSoundscape(sound: TrainingState["sound"], active: boolean, volume: number, scape: Scape = "rain") {
  const player = useMemo(() => createSoundscape(), []);
  const playing = useRef(false);
  const birds = useRef(0);
  useEffect(() => {
    if (active && !playing.current) {
      playing.current = true;
      birds.current = sound?.birds ?? 0;
      try { player.setVolume(volume); player.start(scape); } catch { /* no audio here: the light still works */ }
    } else if (!active && playing.current) {
      playing.current = false;
      try { player.stop(); } catch { /* nothing playing */ }
    }
  }, [active, player, scape, volume, sound?.birds]);
  useEffect(() => { try { player.setVolume(volume); } catch { /* no audio */ } }, [player, volume]);
  useEffect(() => {
    if (!active || !sound) return;
    try {
      player.set(sound.level, null);
      player.setDuck(sound.duck);
      if (sound.birds > birds.current) player.reward();
    } catch { /* no audio */ }
    birds.current = sound.birds;
  }, [active, player, sound]);
  useEffect(() => () => { try { player.stop(); } catch { /* nothing playing */ } }, [player]);
}
