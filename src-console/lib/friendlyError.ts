/**
 * Raw backend error text never reaches the screen: it can hold paths, ids, status codes or stack words. The detail
 * goes to the console for whoever is debugging. The person sees a plain sentence: a declined approval says so, a
 * backend refusal that is already a short plain sentence passes through, and anything else becomes `message`.
 */
export const GENERIC_ERROR = "That didn't work. Try again in a moment.";

export const NOT_ALLOWED = "That permission is off for this business.";

const text = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "").trim();
/** A short sentence written for people: capitalised, ends in a full stop, no codes, paths or brackets. */
const PLAIN = /^[A-Z][^_/\\()[\]{}<>:=\n]{3,140}[.!?]$/;
const TECHNICAL = /\b(error|exception|errno|panic|stack|undefined|null|timeout|refused|0x[0-9a-f]+)\b/i;

export function friendlyError(e: unknown, message: string = GENERIC_ERROR, where = "action"): string {
  console.warn(`[amara] ${where} failed:`, e);
  const t = text(e);
  if (/^(declined|denied|cancelled|canceled)\b/i.test(t)) return "Cancelled in the approval dialog. Nothing was changed.";
  if (/^not permitted/i.test(t)) return NOT_ALLOWED;
  if (PLAIN.test(t) && !TECHNICAL.test(t)) return t;
  return message;
}
