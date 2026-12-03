import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { readSnapshot } from "../lib/noopSnapshot";
import { intakeToday, jstDay } from "./noopPagesModel";
import { consistencyModel } from "./sleepRound2";

/** What the in-app notices need besides stress and illness. Each read is separate; a failed one leaves its field empty. */
export type AlertExtra = { debtMin: number | null; needMin: number | null; batteryPct: number | null; charging: boolean | null; waterMl: number; wakeMin: number | null; recovery: number | null; effort: number | null; journalToday: boolean | null };
const EMPTY: AlertExtra = { debtMin: null, needMin: null, batteryPct: null, charging: null, waterMl: 0, wakeMin: null, recovery: null, effort: null, journalToday: null };

/** Minutes after 18:00 JST (the consistency axis) → minutes since midnight. */
const fromEvening = (m: number) => (Math.round(m) + 18 * 60) % 1440;

/** Every read at once; a failed one leaves its field empty. Shared by the cards and the Mac notifier. */
export async function readAlertExtra(): Promise<AlertExtra> {
  const x: AlertExtra = { ...EMPTY };
  const step = <T,>(f: () => Promise<T>, put: (v: T) => void) => Promise.resolve().then(f).then(put, () => undefined);
  await Promise.all([
    step(() => bound.whoopSleepDebt(), (d) => { x.debtMin = d.ok ? d.debtMin : null; x.needMin = d.ok ? d.needMin : null; }),
    step(() => bound.noopBatteryHistory(1), (b) => { const last = b[b.length - 1]; if (last) { x.batteryPct = last.soc; x.charging = last.charging; } }),
    step(() => bound.noopIntakeLog(), (rows) => { x.waterMl = intakeToday(rows).waterMl; }),
    step(() => bound.noopSleepWindows(14), (w) => { const m = consistencyModel(w); x.wakeMin = m.usualWakeMin == null ? null : fromEvening(m.usualWakeMin); }),
    step(() => bound.noopJournal(2), (rows) => { x.journalToday = Array.isArray(rows) ? rows.some((r) => r.day === jstDay(new Date())) : null; }),
    step(() => readSnapshot(), (s) => { const t = s?.today; if (t && t.day === jstDay(new Date())) { x.recovery = t.recovery; x.effort = t.strain; } }),
  ]);
  return x;
}

export function useAlertExtra(): AlertExtra {
  const [x, setX] = useState<AlertExtra>(EMPTY);
  useEffect(() => {
    let live = true;
    void readAlertExtra().then((v) => { if (live) setX(v); });
    return () => { live = false; };
  }, []);
  return x;
}

/** Hour and minutes since midnight, Asia/Tokyo. */
export function jstClock(now = new Date()): { hour: number; nowMin: number } {
  const [h, m] = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).split(":").map(Number);
  return { hour: h, nowMin: h * 60 + m };
}
