// NOOP #60: the menu-bar icon's "Open Fitness" / "Open Today" items (src-tauri commands/menu_bar.rs) emit
// `amara://open-route` with one key. Only these two keys open a page; anything else is ignored.
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { TODAY_ROUTE, type Route } from "./routes";

export const OPEN_ROUTE_EVENT = "amara://open-route";

export function menuBarRoute(key: unknown): Route | null {
  if (key === "fitness") return { id: "mindbody", view: "fitness" };
  if (key === "today") return TODAY_ROUTE;
  return null;
}

export function useMenuBarRoutes(navigate: (route: Route) => void) {
  useEffect(() => {
    let off: (() => void) | null = null;
    let live = true;
    void Promise.resolve()
      .then(() => listen<unknown>(OPEN_ROUTE_EVENT, ({ payload }) => { const r = menuBarRoute(payload); if (r) navigate(r); }))
      .then((un) => { if (live) off = un; else un(); }, () => undefined);
    return () => { live = false; off?.(); };
  }, [navigate]);
}
