import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers: Array<(e: { payload: unknown }) => void> = [];
const unlisten = vi.fn();
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (e: { payload: unknown }) => void) => { if (name === "amara://open-route") handlers.push(cb); return Promise.resolve(unlisten); },
}));

import { menuBarRoute, OPEN_ROUTE_EVENT, useMenuBarRoutes } from "./useMenuBarRoutes";
import { TODAY_ROUTE } from "./routes";
// @ts-expect-error vite ?raw import (no ambient type in this project; same as helpCopy.test.tsx)
import menuBarRs from "../../src-tauri/src/commands/menu_bar.rs?raw";
// @ts-expect-error vite ?raw import
import libRs from "../../src-tauri/src/lib.rs?raw";

const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
beforeEach(() => { handlers.length = 0; unlisten.mockReset(); });

describe("Menu bar › Open Fitness / Open Today (NOOP #60)", () => {
  it("maps only the two keys", () => {
    expect(menuBarRoute("fitness")).toEqual({ id: "mindbody", view: "fitness" });
    expect(menuBarRoute("today")).toEqual(TODAY_ROUTE);
    for (const k of ["settings", "", null, 1, { id: "settings" }]) expect(menuBarRoute(k)).toBeNull();
  });

  it("opens the page the menu asked for, ignores anything else, and stops listening on unmount", async () => {
    const navigate = vi.fn();
    const { unmount } = renderHook(() => useMenuBarRoutes(navigate));
    await flush();
    expect(handlers).toHaveLength(1);
    handlers[0]({ payload: "fitness" });
    handlers[0]({ payload: "today" });
    handlers[0]({ payload: "settings" });
    expect(navigate.mock.calls).toEqual([[{ id: "mindbody", view: "fitness" }], [TODAY_ROUTE]]);
    unmount();
    expect(unlisten).toHaveBeenCalled();
  });

  it("matches the Rust side: same event, same keys, one tray icon, no login item", () => {
    const rs = menuBarRs as string, lib = libRs as string;
    expect(rs).toContain(`pub const OPEN_ROUTE_EVENT: &str = "${OPEN_ROUTE_EVENT}";`);
    expect(rs).toContain('pub const ROUTE_KEYS: [&str; 2] = ["fitness", "today"];');
    expect(lib.match(/TrayIconBuilder::with_id\(/g)).toHaveLength(1);
    expect(lib).toContain('"Open Fitness"');
    expect(lib).toContain('"Open Today"');
    expect(rs).not.toMatch(/LaunchAgent\s*::|autostart|login_item|SMAppService/);
  });
});
