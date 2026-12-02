import { describe, expect, it, vi } from "vitest";
import { makeLiveRoadmaps } from "./roadmapLive";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("live roadmaps: a failed read is not retried on every render", () => {
  it("waits for the next day (or a reload) after roadmap_get fails, then reads again", async () => {
    let day = "2026-12-02";
    const call = vi.fn(async () => { throw "e2e mock: roadmap_get not mocked"; });
    const notify = vi.fn();
    const a = makeLiveRoadmaps({ call: call as never, today: () => day, notify });
    expect(a.roadmap("g1").state).toBe("unwired");
    await flush();
    expect(call).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    // The notify re-renders the readers; they ask again and must not start another read the same day.
    a.roadmap("g1"); a.roadmap("g1");
    await flush();
    expect(call).toHaveBeenCalledTimes(1);
    day = "2026-12-03";
    a.roadmap("g1");
    await flush();
    expect(call).toHaveBeenCalledTimes(2);
    call.mockResolvedValueOnce(null as never);
    await a.reload("g1");
    expect(a.roadmap("g1").state).toBe("live");
  });
});
