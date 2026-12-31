import { describe, expect, it, vi } from "vitest";
import markUrl from "../assets/realm-mark.svg";
import { markCells, markCellsFrom } from "./mark-cells";

describe("the opening's mark", () => {
  it("loads the same generated flat logo as onboarding", async () => {
    const image = { src: "", naturalWidth: 40, naturalHeight: 48, decode: async () => {} };
    const drawImage = vi.fn();
    const getImageData = () => ({ data: new Uint8ClampedArray(20 * 24 * 4) });
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage, getImageData } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("Image", class { constructor() { return image; } });
    try {
      const mark = await markCells(20);
      expect(image.src).toBe(markUrl);
      expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 20, 24);
      expect([mark.w, mark.h]).toEqual([20, 24]);
    } finally {
      context.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("reads one ink from the centre and leaves the doorway and thin edges clear", () => {
    const rgba = Uint8ClampedArray.from([
      0, 0, 0, 0, 79, 140, 245, 127, 79, 140, 245, 128,
      79, 140, 245, 200, 79, 140, 245, 255, 0, 0, 0, 0,
    ]);
    const m = markCellsFrom(rgba, 3, 2);
    expect(Array.from(m.xy)).toEqual([2, 0, 0, 1, 1, 1]);
    expect(m.ink).toEqual([79 / 255, 140 / 255, 245 / 255]);
    expect([m.w, m.h]).toEqual([3, 2]);
  });
});
