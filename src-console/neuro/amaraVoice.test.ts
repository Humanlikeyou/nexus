import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("../bridge", () => ({ loadKv: async (k: string) => kv.store.get(k) ?? null, saveKv: async () => undefined }));
import { resetVoice, speakLine, VOICE_LINES } from "./amaraVoice";
import { loadSoundPrefs, resetSoundPrefs } from "./feedbackSoundPrefs";

const played: string[] = [];
class FakeAudio { volume = 1; constructor(public src: string) {} play() { played.push(this.src); return Promise.resolve(); } pause() {} }
beforeEach(() => { played.length = 0; kv.store.clear(); resetSoundPrefs(); resetVoice(); vi.stubGlobal("Audio", FakeAudio); });
afterEach(() => vi.unstubAllGlobals());

describe("Amara speaks the calibration steps", () => {
  it("plays the rendered line in her voice, fetching each line once", async () => {
    const call = vi.fn(async () => "UklGRg==") as unknown as Parameters<typeof speakLine>[1];
    expect(await speakLine("calibration_closed", call)).toBe(true);
    expect(await speakLine("calibration_closed", call)).toBe(true);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("neuro_voice_line", { line: "calibration_closed" });
    expect(played).toEqual(["data:audio/wav;base64,UklGRg==", "data:audio/wav;base64,UklGRg=="]);
  });
  it("stays silent when Sound is off, when the line isn't rendered, or when reading it fails", async () => {
    kv.store.set("neuro.sound", JSON.stringify({ on: false, volume: null }));
    await loadSoundPrefs();
    expect(await speakLine("calibration_open", vi.fn(async () => "UklGRg==") as never)).toBe(false);
    resetSoundPrefs(); kv.store.clear();
    expect(await speakLine("calibration_open", vi.fn(async () => null) as never)).toBe(false);
    resetVoice();
    expect(await speakLine("calibration_done", vi.fn(async () => { throw new Error("no"); }) as never)).toBe(false);
    expect(played).toEqual([]);
  });
  it("the lines carry the Muse-style guidance in Amara's own words", () => {
    expect(VOICE_LINES.calibration_open).toMatch(/listening to your brain signals.*let your mind flow naturally/);
    expect(VOICE_LINES.calibration_closed).toMatch(/close your eyes.*deep breath/);
  });
});
