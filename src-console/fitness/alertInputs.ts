import { useEffect, useState } from "react";
import { commands as bound } from "../bindings.gen";
import { readSnapshot } from "../lib/noopSnapshot";
import { intakeToday, jstDay } from "./noopPagesModel";
import { consistencyModel } from "./sleepRound2";

/** What the in-app notices need besides stress and illness. Each read is separate; a failed one leaves its field empty. */
export type AlertExtra = { debtMin: number | null; needMin: number | null; batteryPct: number | null; charging: boolean | null; waterMl: number; wakeMin: number | null; recovery: number | null; effort: number | null };
const EMPTY: AlertExtra = { debtMin: null, needMin: null, batteryPct: null, charging: null, waterMl: 0, wakeMin: null, recovery: null, effort: null };

/** Minutes after 18:00 JST (the consistency axis) → minutes since midnight. */
const fromEvening = (m: number) => (Math.round(m) + 18 * 60) % 1440;

export function useAlertExtra(): AlertExtra {
  const [x, setX] = useState<AlertExtra>(EMPTY);
  useEffect(() => {
    let live = true;
    const put = (p: Partial<AlertExtra>) => { if (live) setX((e) => ({ ...e, ...p })); };
    void Promise.resolve().then(() => bound.whoopSleepDebt()).then((d) => put({ debtMin: d.ok ? d.debtMin : null, needMin: d.ok ? d.needMin : null }), () => undefined);
    void Promise.resolve().then(() => bound.noopBatteryHistory(1)).then((b) => { const last = b[b.length - 1]; if (last) put({ batteryPct: last.soc, charging: last.charging }); }, () => undefined);
    void Promise.resolve().then(() => bound.noopIntakeLog()).then((rows) => put({ waterMl: intakeToday(rows).waterMl }), () => undefined);
    void Promise.resolve().then(() => bound.noopSleepWindows(14)).then((w) => { const m = consistencyModel(w); put({ wakeMin: m.usualWakeMin == null ? null : fromEvening(m.usualWakeMin) }); }, () => undefined);
    void Promise.resolve().then(() => readSnapshot()).then((s) => { const t = s?.today; if (t && t.day === jstDay(new Date())) put({ recovery: t.recovery, effort: t.strain }); }, () => undefined);
    return () => { live = false; };
  }, []);
  return x;
}

/** Hour and minutes since midnight, Asia/Tokyo. */
export function jstClock(now = new Date()): { hour: number; nowMin: number } {
  const [h, m] = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }).split(":").map(Number);
  return { hour: h, nowMin: h * 60 + m };
}
