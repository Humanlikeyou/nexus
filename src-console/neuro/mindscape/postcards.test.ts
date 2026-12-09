import { beforeEach, describe, expect, it, vi } from "vitest";
import { blobToBase64, postcards } from "./postcards";

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], { type: "image/png" });
beforeEach(() => postcards.reset());

describe("Mindscape postcard (N6)", () => {
  it("the last still is stored with the saved session, as base64 PNG, once", async () => {
    const call = vi.fn(async () => true) as unknown as Parameters<typeof postcards.saveFor>[1];
    postcards.keep(Promise.resolve(png()));
    postcards.keep(Promise.resolve(png()));
    expect(postcards.hasPending()).toBe(true);
    expect(await postcards.saveFor("sess-1", call)).toBe(true);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("neuro_postcard_save", { sessionId: "sess-1", pngBase64: "iVBORwECAw==" });
    expect(postcards.shown()).toEqual({ sessionId: "sess-1", url: "data:image/png;base64,iVBORwECAw==" });
    expect(postcards.hasPending()).toBe(false);
    expect(await postcards.saveFor("sess-1", call)).toBe(false);
    postcards.dismiss();
    expect(postcards.shown()).toBeNull();
  });
  it("nothing kept, a failed capture or a failed save stores nothing and shows nothing", async () => {
    const call = vi.fn(async () => { throw new Error("disk"); }) as unknown as Parameters<typeof postcards.saveFor>[1];
    expect(await postcards.saveFor("s", call)).toBe(false);
    postcards.keep(Promise.resolve(null));
    expect(await postcards.saveFor("s", call)).toBe(false);
    postcards.keep(Promise.resolve(png()));
    expect(await postcards.saveFor("s", call)).toBe(false);
    expect(postcards.shown()).toBeNull();
  });
  it("base64 of a large blob is exact", async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251);
    const b64 = await blobToBase64(new Blob([bytes]));
    expect(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).toEqual(bytes);
  });
});
