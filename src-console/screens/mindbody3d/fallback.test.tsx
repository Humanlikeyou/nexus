import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReadinessDrivers } from "./ReadinessGfx";
import { METRICS, metricReading } from "../../lib/mindBodyDeep";
import * as shared from "./shared";

const days = Array.from({ length: 10 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, value: 50 + i }));
const items = () => [metricReading(METRICS.recovery, days, "2026-11-10")];

afterEach(() => { shared.resetGfxSupportForTests(null); vi.restoreAllMocks(); });

describe("WebGL fallbacks", () => {
  it("jsdom has no WebGL2: the readiness drivers keep their plain delta bars", () => {
    const { container } = render(<ReadinessDrivers items={items()} />);
    expect(container.querySelector(".mb-delta")).not.toBeNull();
    expect(container.querySelector("canvas")).toBeNull();
  });
  it("falls back to the plain list when three or the context fails to load", async () => {
    shared.resetGfxSupportForTests(true);
    vi.spyOn(shared, "acquireShared").mockResolvedValue(null);
    const { container } = render(<ReadinessDrivers items={items()} />);
    await vi.waitFor(() => expect(container.querySelector(".mb-driversgfx")).toBeNull());
    expect(container.querySelector(".mb-drivers")).not.toBeNull();
    expect(container.querySelector("canvas")).toBeNull();
  });
  it("shows a canvas while WebGL is working, and releases on unmount", async () => {
    shared.resetGfxSupportForTests(true);
    const acquire = vi.spyOn(shared, "acquireShared").mockResolvedValue({ lost: true } as never);
    const release = vi.spyOn(shared, "releaseShared").mockImplementation(() => undefined);
    const { container, unmount } = render(<ReadinessDrivers items={items()} />);
    expect(container.querySelector("canvas")).not.toBeNull();
    await vi.waitFor(() => expect(acquire).toHaveBeenCalled());
    unmount();
    await vi.waitFor(() => expect(release).toHaveBeenCalled());
  });
});
