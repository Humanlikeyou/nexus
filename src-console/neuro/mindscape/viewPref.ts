/** N6: the Feedback live screen's "View: Classic / Mindscape", kept in settings (kv "neuro.view"). */
import { loadKv, saveKv } from "../../bridge";

export type FeedbackView = "classic" | "mindscape";
export const VIEW_KEY = "neuro.view";
let memo: FeedbackView | null = null;
export const parseView = (raw: unknown): FeedbackView => (raw === "mindscape" ? "mindscape" : "classic");
export const peekView = () => memo;
export async function loadView(): Promise<FeedbackView> {
  if (memo) return memo;
  try { memo = parseView(await loadKv(VIEW_KEY)); } catch { memo = "classic"; }
  return memo;
}
export function saveView(v: FeedbackView) { memo = v; void saveKv(VIEW_KEY, v).catch(() => undefined); }
/** Tests only. */
export function resetView() { memo = null; }
