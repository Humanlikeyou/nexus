/** N6: plays the Mindscape pad while `active` (the Mindscape view in a training stage with sound on). */
import { useEffect, useRef } from "react";
import { createMindscapeAudio, type MindscapeAudio, type MindscapeInput } from "./sound";

export function useMindscapeSound(active: boolean, input: MindscapeInput | null, volume: number, create: () => MindscapeAudio = createMindscapeAudio) {
  const audio = useRef<MindscapeAudio | null>(null);
  const make = useRef(create);
  useEffect(() => {
    if (!active) return;
    const a = make.current();
    a.start();
    audio.current = a;
    return () => { a.stop(); if (audio.current === a) audio.current = null; };
  }, [active]);
  // Four updates a second is plenty (the spec's 4 Hz); a reward edge always goes through.
  const lastAt = useRef(0);
  useEffect(() => {
    if (!active || !input) return;
    const now = performance.now();
    if (now - lastAt.current < 250 && !input.rewardEdge) return;
    lastAt.current = now;
    audio.current?.update(input, now / 1000, volume);
  }, [active, input, volume]);
}
