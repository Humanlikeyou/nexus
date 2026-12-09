// NOOP strap automations in Amara (Taisun 2026-12-09, pt438u): the Settings group reads and writes NOOP's own keys.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { AutomationStatus_Serialize, WhoopSyncStatus_Serialize } from "../bindings.gen";
import { StrapAutomationsGroup } from "./StrapAutomationsGroup";
import { parseHHMM, parseMinutes, readAutomation, statusLines } from "./strapAutomationsModel";

const sync = (amaraOwns = true) => ({ state: "live", amaraOwns } as WhoopSyncStatus_Serialize);
const idle: AutomationStatus_Serialize = {
  running: true, worn: null, wristAlerts: true, lastInactivityBuzzAt: null, lastInactivityMinutes: null, lastTapAt: null, lastTapAction: null,
  lastWrist: null, lastWristAt: null, lastLockAt: null, lastLockReason: null, lucidState: "DISABLED", lucidStatus: "Lucid Mode: off", lucidLastCueAt: null,
  wakeFrom: null, wakeBy: null, wakeSamples: 0, wakeTrough: null, wakeFiredAt: null, keepingAwake: false,
};
// Taisun's imported NOOP values.
const taisun = { "notif.masterEnabled": true, "inactivity.enabled": true, "inactivity.activeEndMinutes": 1080, "behavior.autoLockOnWristOff": false, "behavior.doubleTapAction": "" };
const sets = () => invoke.mock.calls.filter(([c]) => c === "noop_settings_set").map(([, a]) => a as { key: string; value: unknown });

beforeEach(() => { invoke.mockReset(); vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("strap automations model", () => {
  it("reads NOOP's keys with NOOP's defaults and ranges", () => {
    expect(readAutomation(null)).toEqual({ wristAlerts: false, inactivity: false, threshold: 45, reNudge: 30, activeHours: true, activeStart: 540, activeEnd: 1020, doubleTap: "none", lockOff: false, lockAway: false });
    const a = readAutomation({ ...taisun, "inactivity.thresholdMinutes": 3, "behavior.doubleTapAction": "runShortcut" });
    expect(a).toMatchObject({ wristAlerts: true, inactivity: true, activeEnd: 1080, threshold: 15, doubleTap: "none" });
  });
  it("parses times and minutes strictly", () => {
    expect(parseHHMM("18:00")).toBe(1080);
    expect(parseHHMM("24:00")).toBeNull();
    expect(parseMinutes("45", 15, 240)).toBe(45);
    expect(parseMinutes("5", 15, 240)).toBeNull();
    expect(parseMinutes("4x", 1, 9)).toBeNull();
  });
  it("status says what happened, in JST", () => {
    expect(statusLines(idle)).toEqual([]);
    const t = Date.parse("2026-12-09T10:42:00+09:00") / 1000;
    expect(statusLines({ ...idle, worn: true, lastTapAt: t, lastTapAction: "locked the Mac", lastLockAt: t, lastLockReason: "double-tap", lastInactivityBuzzAt: t, lastInactivityMinutes: 52 }))
      .toEqual(["Strap on your wrist", "Inactivity buzz at 10:42 after 52 min still", "Double-tap at 10:42: locked the Mac", "Locked the Mac at 10:42 (double-tap)"]);
  });
});

describe("Settings › Strap automations", () => {
  const mock = (settings: Record<string, unknown>) => invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "noop_settings") return settings;
    if (cmd === "strap_automation_status") return idle;
    return null;
  });
  it("shows the real controls with the imported values and saves NOOP's keys", async () => {
    mock(taisun);
    render(<StrapAutomationsGroup sync={sync()} />);
    const alerts = await screen.findByRole("switch", { name: "Wrist alerts" });
    await vi.waitFor(() => expect(alerts).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("switch", { name: "Inactivity buzz" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Active until (24-hour)")).toHaveValue("18:00");
    fireEvent.click(screen.getByRole("switch", { name: "Lock the Mac when the strap comes off" }));
    fireEvent.click(screen.getByRole("switch", { name: "Lock the Mac when you walk away" }));
    fireEvent.change(screen.getByLabelText("Buzz after (minutes still)"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("Buzz again every"), { target: { value: "2" } });
    expect(sets()).toEqual([
      { key: "behavior.autoLockOnWristOff", value: true },
      { key: "behavior.lockOnWalkAway", value: true },
      { key: "inactivity.thresholdMinutes", value: 60 },
    ]);
    expect(screen.getByText("Check this value.")).toBeInTheDocument();
  });
  it("is absent until Amara owns the strap", () => {
    mock(taisun);
    const { container } = render(<StrapAutomationsGroup sync={sync(false)} />);
    expect(container).toBeEmptyDOMElement();
    expect(invoke).not.toHaveBeenCalled();
  });
});
