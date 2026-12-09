// Breathe › Resonance › Find my pace (NOOP's breathing-pace test): Breathe paces each candidate for 2 minutes on
// the orb and the strap while Amara keeps live beats streaming, then NOOP's ResonanceEngine (Rust) scores the
// heart-rate swing per pace and keeps the winner as biofeedback.resonanceBpm. Needs the strap on Amara.
import { useEffect, useRef, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { friendlyError } from "../lib/friendlyError";
import { PACE_TEST, paceTestStep, paceWindows, strapAct, sweepLine, type PaceTestKind } from "./strapControl";

export type PaceTest = {
  running: boolean;
  kind: PaceTestKind | null;
  index: number;
  left: number;
  total: number;
  line: string | null;
  locked: { bpm: number; at: number | null } | null;
  start: (k: PaceTestKind) => void;
  cancel: () => void;
};

/** The pace Find my pace locked (NOOP's biofeedback.resonanceBpm, 4–8 a minute), or null before the first test.
 *  Neuro › Biofeedback reads the same value (Neuro redesign N2), so the pace is found in one place only. */
export async function readResonancePace(): Promise<{ bpm: number; at: number | null } | null> {
  try {
    const v = ((await bound.noopSettings()) as Record<string, unknown> | null) ?? {};
    const bpm = v["biofeedback.resonanceBpm"];
    if (typeof bpm !== "number" || bpm < 4 || bpm > 8) return null;
    const at = v["biofeedback.resonanceLockedAt"];
    return { bpm, at: typeof at === "number" ? at : null };
  } catch {
    return null;
  }
}

/** readResonancePace as a hook: null until read (and when no pace was found yet). */
export function useResonancePace(): { bpm: number; at: number | null } | null {
  const [pace, setPace] = useState<{ bpm: number; at: number | null } | null>(null);
  useEffect(() => { let live = true; void readResonancePace().then((p) => { if (live) setPace(p); }); return () => { live = false; }; }, []);
  return pace;
}

export function usePaceTest({ onPace, onEnd }: { onPace: (bpm: number) => void; onEnd: () => void }): PaceTest {
  const [test, setTest] = useState<{ kind: PaceTestKind; startMs: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [line, setLine] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ bpm: number; at: number | null } | null>(null);
  const cb = useRef({ onPace, onEnd });
  useEffect(() => { cb.current = { onPace, onEnd }; }, [onPace, onEnd]);

  useEffect(() => {
    let live = true;
    void readResonancePace().then((p) => {
      if (live && p) { setLocked(p); cb.current.onPace(p.bpm); }
    });
    return () => { live = false; };
  }, []);

  const lastIndex = useRef(0);
  useEffect(() => {
    if (!test) return undefined;
    const paces = PACE_TEST[test.kind];
    const lease = () => void strapAct({ kind: "liveStream", seconds: 60 }).catch(() => undefined);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      const windows = paceWindows(Math.floor(test.startMs / 1000), paces);
      setTest(null);
      cb.current.onEnd();
      void strapAct({ kind: "stopLiveStream" }).catch(() => undefined);
      setLine("Scoring your pace…");
      void bound.whoopResonanceSweep(windows).then((r) => {
        setLine(sweepLine(r));
        if (r.didLock && r.lockedBpm != null) { setLocked({ bpm: r.lockedBpm, at: Math.floor(Date.now() / 1000) }); cb.current.onPace(r.lockedBpm); }
      }, (e) => setLine(friendlyError(e, "The pace test couldn't be scored. Your earlier pace is kept.", "resonance sweep")));
    };
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const st = paceTestStep((t - test.startMs) / 1000, paces.length);
      if (st.done) { finish(); return; }
      if (st.index !== lastIndex.current) { lastIndex.current = st.index; cb.current.onPace(paces[st.index]); }
    };
    lease();
    const tm = window.setInterval(tick, 1000);
    const l = window.setInterval(lease, 30_000);
    return () => { window.clearInterval(tm); window.clearInterval(l); };
  }, [test]);

  const paces = test ? PACE_TEST[test.kind] : null;
  const step = test && paces ? paceTestStep((now - test.startMs) / 1000, paces.length) : null;

  return {
    running: test != null,
    kind: test?.kind ?? null,
    index: step?.index ?? 0,
    left: step?.left ?? PACE_TEST.secondsPerPace,
    total: paces?.length ?? 0,
    line,
    locked,
    start: (k) => { const t = Date.now(); lastIndex.current = 0; setLine(null); setNow(t); setTest({ kind: k, startMs: t }); cb.current.onPace(PACE_TEST[k][0]); },
    cancel: () => { if (!test) return; setTest(null); void strapAct({ kind: "stopLiveStream" }).catch(() => undefined); setLine("Pace test stopped. Nothing was saved."); },
  };
}
