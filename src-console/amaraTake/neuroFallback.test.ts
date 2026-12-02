// 2026-12-02: the Neuro page has a take even with no session today (a Rust-composed fallback), and the
// numeric take still wins when today's facts exist.
import { describe, expect, it, vi } from "vitest";
import { runTake, type TakeDeps } from "./generate";

function deps(over: Partial<TakeDeps> = {}): TakeDeps & { kvStore: Map<string, string> } {
  const kvStore = new Map<string, string>();
  return {
    kvStore,
    now: () => Date.parse("2026-12-02T01:00:00Z"),
    kv: { load: async (k: string) => kvStore.get(k) ?? null, save: async (k: string, v: string) => { kvStore.set(k, v); } },
    ask: vi.fn(async () => ({ content: "unused", tier: "light" })),
    facts: async () => null,
    ...over,
  } as TakeDeps & { kvStore: Map<string, string> };
}

const fb = (text: string, fp: string) => async () => ({ page: "neuro" as const, day: "2026-12-02", text, cited: [], fingerprint: fp, generatedAt: 0 });

describe("Neuro take fallback", () => {
  it("no facts today: the fallback take is shown, logged once, and no model is asked", async () => {
    const log = vi.fn(async () => undefined);
    const d = deps({ fallback: fb("Stay with what's in front of you a little longer than is comfortable.", "neuro-general:l:a:none"), log });
    const r = await runTake("neuro", d);
    expect(r.state).toBe("live");
    if (r.state === "live") expect(r.value.text).not.toMatch(/Suggestion: /);
    expect(d.ask).not.toHaveBeenCalled();
    await runTake("neuro", d);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("without a fallback (other pages) nothing changes: still unwired", async () => {
    expect((await runTake("fitness", deps())).state).not.toBe("live");
  });

  it("a failed fallback is no take, never a guess", async () => {
    const r = await runTake("neuro", deps({ fallback: async () => { throw new Error("down"); } }));
    expect(r.state).not.toBe("live");
  });
});
