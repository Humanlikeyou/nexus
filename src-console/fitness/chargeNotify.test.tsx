import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { ChargeReasons } from "./MorePages";
import { latestCurrent, pointsWord, skinWord } from "./chargeReasons";
import { checkOnce } from "./healthNotifier";
import { NOTIF_KEY, notifPrefs, notifyTargets, type Alert } from "./noopPagesModel";

const route = (h: Record<string, unknown>) => (cmd: string) => (cmd in h ? Promise.resolve(typeof h[cmd] === "function" ? (h[cmd] as () => unknown)() : h[cmd]) : Promise.reject("unknown"));
beforeEach(() => { invoke.mockReset(); localStorage.clear(); vi.spyOn(console, "warn").mockImplementation(() => {}); });

const driver = { label: "Heart-rate variability", deltaPoints: 12, valueText: "62 ms", baselineText: "55 ms baseline", verdict: "above baseline, supporting recovery" };
const day = (d: string, current: boolean, extra: Record<string, unknown> = {}) => ({ day: d, recovery: 71.4, confidence: "solid", source: "computed", drivers: [driver], skinTempRel: { deviationC: 0.24, tier: "typical" }, windowDays: 21, current, ...extra });

describe("Charge reasons", () => {
  it("words and the newest day that still explains the score", () => {
    expect([pointsWord(12), pointsWord(-1), pointsWord(0)]).toEqual(["+12 points", "−1 point", "±0 points"]);
    expect(skinWord({ deviationC: -0.31, tier: "cooler" })).toBe("Skin temperature −0.3 °C vs your normal (cooler)");
    expect(skinWord(null)).toBeNull();
    expect(latestCurrent([day("2026-12-02", false), day("2026-12-01", true)] as never)?.day).toBe("2026-12-01");
  });
  it("shows the drivers, the confidence and the last fill-in, and can fill in again", async () => {
    let filled = 0;
    invoke.mockImplementation(route({
      noop_charge_detail: { days: [day("2026-12-02", false, { recovery: 40 }), day("2026-12-01", true)], last: { ok: true, stored: 21, skipped: 0, seconds: 90, error: null, at: 1796169600, jstDay: "2026-12-02" }, running: false },
      noop_charge_backfill: () => { filled++; return { ok: true, stored: 21, skipped: 2, seconds: 300, error: null, at: 1796173200, jstDay: "2026-12-02" }; },
    }));
    render(<ChargeReasons />);
    expect(await screen.findByText("Why Charge was 71% on 2026-12-01")).toBeInTheDocument();
    expect(screen.getByText("Reliable")).toBeInTheDocument();
    expect(screen.getByText("+12 points")).toBeInTheDocument();
    expect(screen.getByText(/62 ms · 55 ms baseline · above baseline/)).toBeInTheDocument();
    expect(screen.getByText(/Skin temperature \+0.2 °C/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Last filled in 2 Dec 2026, 09:00 JST · 21 days");
    fireEvent.click(screen.getByRole("button", { name: /Fill in reasons/ }));
    expect(await screen.findByText("Filled in 21 days.")).toBeInTheDocument();
    expect(filled).toBe(1);
  });
  it("says how reasons arrive when there are none", async () => {
    invoke.mockImplementation(route({ noop_charge_detail: { days: [], last: null, running: false } }));
    render(<ChargeReasons />);
    expect(await screen.findByText(/No Charge reasons yet/)).toBeInTheDocument();
  });
});

const a = (id: string): Alert => ({ id, tone: "neutral", title: id, body: id });
describe("Mac notifications", () => {
  it("rules: per-kind switches, the Mac switch, and worn-only for notices about you", () => {
    const p = notifPrefs(null);
    expect(p.system && p.onlyWorn).toBe(true);
    const all = [a("batteryFull"), a("windDown"), a("water")];
    expect(notifyTargets(all, p, true).map((x) => x.id)).toEqual(["batteryFull", "windDown", "water"]);
    expect(notifyTargets(all, p, false).map((x) => x.id)).toEqual(["batteryFull"]);
    expect(notifyTargets(all, p, null).map((x) => x.id)).toEqual(["batteryFull"]);
    expect(notifyTargets(all, { ...p, onlyWorn: false }, false).map((x) => x.id)).toEqual(["batteryFull", "windDown", "water"]);
    expect(notifyTargets(all, { ...p, water: false }, true).map((x) => x.id)).toEqual(["batteryFull", "windDown"]);
    expect(notifyTargets(all, { ...p, system: false }, true)).toEqual([]);
  });
  it("one check sends what passes the rules through health_notify", async () => {
    const sent: string[] = [];
    invoke.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "health_notify") { sent.push(String(args?.id)); return Promise.resolve(true); }
      return route({
        noop_battery_history: [{ ts: 1, soc: 100, charging: true }],
        noop_strap_worn: { worn: false, lastHrTs: 1 },
        noop_intake_log: [],
      })(cmd);
    });
    const out = await checkOnce();
    expect(out.map((x) => x.id)).toEqual(["batteryFull"]);
    expect(sent).toEqual(["batteryFull"]);
  });
  it("sends nothing when Mac notifications are off", async () => {
    localStorage.setItem(NOTIF_KEY, JSON.stringify({ system: false }));
    invoke.mockImplementation(route({ noop_battery_history: [{ ts: 1, soc: 100, charging: true }] }));
    expect(await checkOnce()).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });
});
