import { describe, expect, it } from "vitest";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as helpCopy.test.tsx)
import css from "./modern.css?raw";
// @ts-expect-error vite ?raw import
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

describe("modern pass, round 2 (decision 0074)", () => {
  it("the six approved pages carry data-modern, and only on their root", () => {
    expect(today as string).toContain('<div className="home" data-state="ready" data-modern="">');
    expect(crews as string).toContain('className="crews page-inset" data-modern=""');
    expect(smart as string).toContain('className="smart-home page-inset d18-page" data-modern=""');
    expect(biz as string).toContain('<div className="biz page-inset cc-page" data-modern="">');
    expect((biz as string).match(/data-modern/g)).toHaveLength(1);
    expect(settings as string).toContain('<div className="settings" data-modern="">');
    expect(voice as string).toContain('className="voice page-inset" data-modern=""');
  });

  it("is loaded after the glass layer, scoped to data-modern, and leaves Amara's take and Today's one thing alone", () => {
    const m = main as string;
    expect(m.indexOf('import "./styles/modern.css"')).toBeGreaterThan(m.indexOf('import "./styles/glass-apply.css"'));
    const rules = (css as string).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toMatch(/\.take\b|\.t-rec\b|\.t-block\b/);
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    for (const sel of rules.split("}").map((r) => r.split("{")[0].trim()).filter(Boolean)) {
      if (sel.startsWith(".body-today__bar") || sel.startsWith(".v-pair")) continue;
      expect(sel).toMatch(/\[data-modern\]/);
    }
  });

  it("Today shows recovery as a bar (Meter), not a ring; a Smart home device that's on is marked for the sand tile", () => {
    expect(today as string).not.toMatch(/<Ring\b/);
    expect(today as string).toContain('<Meter value={recovery} label="Recovery"');
    expect(smart as string).toContain('className="smart-home__device" data-on={d.state === "on" || undefined}');
  });
});
