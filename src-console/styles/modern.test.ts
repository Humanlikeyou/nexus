import { describe, expect, it } from "vitest";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as helpCopy.test.tsx)
import today from "../screens/TerranceScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import crews from "../screens/CrewsScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import smart from "../screens/SmartHomeScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import biz from "../screens/BusinessPanels.tsx?raw";
// @ts-expect-error vite ?raw import
import settings from "../screens/SettingsScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import voice from "../screens/VoiceScreen.tsx?raw";
// @ts-expect-error vite ?raw import
import main from "../main.tsx?raw";
// @ts-expect-error vite ?raw import
import start from "../screens/EnterpriseStart.tsx?raw";

describe("modern pass, round 2 (decision 0074)", () => {
  it("the six approved pages carry data-modern, and only on their root", () => {
    expect(today as string).toContain('<div className="home td" data-state="ready" data-modern="">');
    expect(crews as string).toContain('className="crews page-inset" data-modern=""');
    expect(smart as string).toContain('className="smart-home page-inset d18-page" data-modern=""');
    expect(biz as string).toContain('<div className="biz page-inset cc-page" data-modern="">');
    expect((biz as string).match(/data-modern/g)).toHaveLength(1);
    expect(settings as string).toContain('<div className="settings" data-modern="">');
    expect(voice as string).toContain('className="voice page-inset" data-modern=""');
  });

  it("is loaded after the glass layer (its rules are checked in test/design/modern.test.ts)", () => {
    const m = main as string;
    expect(m.indexOf('import "./styles/modern.css"')).toBeGreaterThan(m.indexOf('import "./styles/glass-apply.css"'));
  });

  it("bolder pass (decision 0075): New run beside Runs, glance tiles on General and Enterprise, the to-do add bar", () => {
    expect(crews as string).toContain('<div className="crews__runrow">');
    expect(crews as string).not.toMatch(/<More label="New run"/);
    expect(settings as string).toContain('aria-label="Status at a glance"');
    expect(biz as string).toContain('<ul className="cc-strip biz__glance" aria-label="At a glance">');
    expect(today as string).toContain('data-modern=""');
  });

  it("Today shows recovery as a bar (Meter), not a ring; a Smart home device that's on is marked for the sand tile", () => {
    expect(today as string).not.toMatch(/<Ring\b/);
    expect(today as string).toContain('<Meter value={recovery} label="Recovery"');
    expect(smart as string).toContain('className="smart-home__device" data-on={d.state === "on" || undefined}');
  });

  it("built to the mock-ups (decision 0076): Today in two columns, Enterprise calls beside ventures, Voice unfolded, Allow Claude in view, scene pills", () => {
    // Round 6 (mock-up 21, decision 0083): Needs you | Your body, then the heart card, then To-dos | Check-in.
    expect(today as string).toMatch(/<NeedsYouToday[\s\S]*Your body today[\s\S]*<HrTodayCard[\s\S]*\{todos\}[\s\S]*<CheckInSection/);
    expect(start as string).toMatch(/<div className="v-col">[\s\S]*Needs your call[\s\S]*<LedgerHistory[\s\S]*Your ventures/);
    expect(start as string).toContain('className="v-venture" data-testid={`venture-row-${v.id}`}');
    expect(biz as string).toContain("Net · 30 days");
    expect(voice as string).toContain('<div className="voice__pair">');
    expect(voice as string).not.toContain("Her voice, process and recent turns");
    const s2 = settings as string;
    expect(s2.indexOf("<AllowClaudeGroup />")).toBeLessThan(s2.indexOf('<More label="Connections and diagnostics"'));
    expect(smart as string).toContain("data-group={g.id}");
  });
});
