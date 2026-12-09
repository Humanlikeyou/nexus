import { beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("../bridge", () => ({ loadKv: async (k: string) => kv.store.get(k) ?? null, saveKv: async (k: string, v: string) => { kv.store.set(k, v); } }));
import { loadSoundPrefs, parseSoundPrefs, resetSoundPrefs, saveSoundPrefs, SOUND_PREFS_KEY } from "./feedbackSoundPrefs";

beforeEach(() => { kv.store.clear(); resetSoundPrefs(); });

describe("Feedback sound settings persist (N3 fixes)", () => {
  it("reads anything gracefully: unset means the protocol decides", () => {
    expect(parseSoundPrefs(null)).toEqual({ on: null, volume: null });
    expect(parseSoundPrefs("{broken")).toEqual({ on: null, volume: null });
    expect(parseSoundPrefs(JSON.stringify({ on: true, volume: 3 }))).toEqual({ on: true, volume: 1 });
    expect(parseSoundPrefs({ on: "yes", volume: "loud" })).toEqual({ on: null, volume: null });
  });
  it("a change is saved and comes back in the next app run", async () => {
    saveSoundPrefs({ on: false });
    saveSoundPrefs({ volume: 0.35 });
    await Promise.resolve();
    expect(JSON.parse(kv.store.get(SOUND_PREFS_KEY)!)).toEqual({ on: false, volume: 0.35 });
    resetSoundPrefs(); // a fresh run
    expect(await loadSoundPrefs()).toEqual({ on: false, volume: 0.35 });
  });
});
