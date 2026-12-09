/**
 * Neuro redesign N6: the Mindscape postcard. While the Mindscape view is up it can capture the scene; when it
 * closes (session end, or back to Classic) it keeps one last still, and once the session is saved that still is
 * stored with it in app data (`neuro_postcard_save`, <data>/neuro/postcards/<session id>.png). The Muse recording
 * itself is never touched.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { invokeBound } from "../../bridge";

export const POSTCARD_WIDTH = 1200;
type Pending = { blob: Promise<Blob | null>; at: number; url: string | null };
let pending: Pending | null = null;
/** The postcard just saved with a session (Done shows it). */
let shown: { sessionId: string; url: string } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Draws a WebGL canvas (with its drawing buffer kept) into a 1200 px wide PNG. */
export function captureCanvas(gl: HTMLCanvasElement, width = POSTCARD_WIDTH): Promise<Blob | null> {
  try {
    const w = gl.width || 0, h = gl.height || 0;
    if (!w || !h) return Promise.resolve(null);
    const c = document.createElement("canvas");
    c.width = width; c.height = Math.max(1, Math.round((width * h) / w));
    const g = c.getContext("2d");
    if (!g) return Promise.resolve(null);
    g.drawImage(gl, 0, 0, c.width, c.height);
    return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/png"));
  } catch { return Promise.resolve(null); }
}

export const postcards = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Keeps the newest still (the last scene wins). */
  keep(blob: Promise<Blob | null>, at = Date.now()) { pending = { blob, at, url: null }; emit(); },
  hasPending: () => pending != null,
  /** Stores the kept still with the saved session; false when there was none or it couldn't be stored. */
  async saveFor(sessionId: string, call: typeof invokeBound = invokeBound): Promise<boolean> {
    const p = pending;
    if (!p) return false;
    pending = null;
    const blob = await p.blob;
    if (!blob) return false;
    try {
      const b64 = await blobToBase64(blob);
      await call("neuro_postcard_save", { sessionId, pngBase64: b64 });
      shown = { sessionId, url: `data:image/png;base64,${b64}` };
      emit();
      return true;
    } catch { return false; }
  },
  shown: () => shown,
  dismiss() { if (shown) { shown = null; emit(); } },
  /** Tests only. */
  reset() { pending = null; shown = null; },
};

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The postcard just saved (for Done), or null. */
export function useShownPostcard() {
  return useSyncExternalStore(postcards.subscribe, postcards.shown, postcards.shown);
}

/** A saved session's postcard as a data URL (the Session detail slot), or null. */
export function useSessionPostcard(sessionId: string | null): string | null {
  const [state, setState] = useState<{ id: string; url: string | null } | null>(null);
  const justShown = useShownPostcard();
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    invokeBound<string | null>("neuro_postcard_get", { sessionId }).then((b64) => { if (alive) setState({ id: sessionId, url: b64 ? `data:image/png;base64,${b64}` : null }); }, () => { if (alive) setState({ id: sessionId, url: null }); });
    return () => { alive = false; };
  }, [sessionId, justShown]);
  return state?.id === sessionId ? state.url : null;
}
