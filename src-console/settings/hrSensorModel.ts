// Settings › Health data › Other heart-rate monitors (NOOP #23, decision 0072): the words and rules for one
// standard Bluetooth heart-rate sensor next to the WHOOP strap. Pure, so the card stays thin and tested.
import type { HrSensorStatus_Serialize } from "../bindings.gen";

export type SensorStatus = Pick<HrSensorStatus_Serialize, "state" | "reason" | "saved" | "connectedName" | "bpm" | "at" | "rrMs" | "batteryPct" | "contact" | "keeping">;

/** A reading older than this isn't shown as live. */
export const SENSOR_FRESH_S = 5;
/** Poll fast while something is happening; no polling while idle (actions refresh the card). */
export const SENSOR_POLL_MS = 2000;

export const HR_SENSOR_FOOTER =
  "For a standard Bluetooth heart-rate monitor, such as a chest strap, an armband or a watch that broadcasts heart rate. Amara only reads it and connects only when you press Connect. The WHOOP strap isn't listed here; it has its own section above.";
export const HR_SENSOR_EMPTY = "No sensor yet. Wear it or press its button so it wakes, then use Find.";

export const sensorActive = (s: Pick<SensorStatus, "state"> | null | undefined) => !!s && ["scanning", "connecting", "live"].includes(s.state);

export function liveBpm(s: SensorStatus | null | undefined, now: number): number | null {
  if (!s || s.state !== "live" || s.bpm == null || s.at == null) return null;
  const age = now - s.at;
  return age >= -5 && age <= SENSOR_FRESH_S ? s.bpm : null;
}

/** One line for the sensor row: what it's doing right now. */
export function sensorLine(s: SensorStatus | null | undefined, now: number): string {
  if (!s) return "Checking…";
  const bpm = liveBpm(s, now);
  switch (s.state) {
    case "scanning": return "Looking for sensors nearby…";
    case "connecting": return "Connecting…";
    case "live": return bpm != null ? `${bpm} bpm, live` : "Connected. Waiting for a reading…";
    case "error": return s.reason ?? "The sensor disconnected.";
    default: return s.saved ? "Not connected" : HR_SENSOR_EMPTY;
  }
}

export function contactLabel(c: string | null | undefined): string | null {
  if (c === "detected") return "On skin";
  if (c === "notDetected") return "Not touching skin. Check the fit.";
  return null;
}

/** The connected sensor's figures, only those it actually sent. */
export function sensorFacts(s: SensorStatus | null | undefined): { label: string; value: string }[] {
  if (!s || s.state !== "live") return [];
  const out: { label: string; value: string }[] = [];
  const rr = s.rrMs ?? [];
  if (rr.length) out.push({ label: "Beat to beat", value: `${rr[rr.length - 1]} ms` });
  if (s.batteryPct != null) out.push({ label: "Battery", value: `${s.batteryPct}%` });
  const contact = contactLabel(s.contact);
  if (contact) out.push({ label: "Contact", value: contact });
  out.push({ label: "Kept in Amara's health store", value: s.keeping ? "Yes, separate from the WHOOP" : "No (import NOOP history first)" });
  return out;
}

export function signalLabel(rssi: number | null | undefined): string {
  if (rssi == null) return "Signal unknown";
  if (rssi >= -60) return "Close by";
  if (rssi >= -80) return "Nearby";
  return "Far away";
}

/** The pill on the device card (modern pass, decision 0073). */
export function sensorStatus(s: Pick<SensorStatus, "state" | "saved"> | null | undefined): { label: string; tone: "ok" | "wait" | "off" } {
  switch (s?.state) {
    case "live": return { label: "Connected · live", tone: "ok" };
    case "connecting": return { label: "Connecting", tone: "wait" };
    case "scanning": return { label: "Looking", tone: "wait" };
    case "error": return { label: "Couldn't connect", tone: "wait" };
    default: return { label: s?.saved ? "Not connected" : "None yet", tone: "off" };
  }
}
