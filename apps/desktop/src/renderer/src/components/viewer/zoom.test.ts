import { describe, expect, it } from "vitest";
import { centred, clampOffset, fitScale, wheelFactor, zoomAt, type Point } from "./zoom";

/** The picture's own pixel under a point of the canvas, with the picture's top left at `offset`. */
const pixelUnder = (at: Point, offset: Point, scale: number): Point => ({ x: (at.x - offset.x) / scale, y: (at.y - offset.y) / scale });

describe("zooming at the cursor", () => {
  const natural = { w: 2216, h: 1720 };
  const box = { w: 1226, h: 580 };
  const fit = fitScale(natural, box);
  const atFit = centred({ w: natural.w * fit, h: natural.h * fit }, box);

  /** Three wheel notches in round `at`, from fit, as the viewer takes them: one zoom at a time. */
  function notches(at: Point, n = 3) {
    let offset = atFit, scale = fit;
    for (let i = 0; i < n; i++) { const to = scale * 1.25; offset = zoomAt({ at, offset, from: scale, to, natural, box }); scale = to; }
    return { offset, scale };
  }

  it("keeps the pixel under the pointer under it, from fit into a zoom that overflows the stage", () => {
    for (const at of [{ x: 700, y: 300 }, { x: 465, y: 232 }, { x: 900, y: 120 }]) {
      const before = pixelUnder(at, atFit, fit);
      const { offset, scale } = notches(at);
      const after = pixelUnder(at, offset, scale);
      // THE MUTANT: re-centre a picture narrower than the stage — the point slides toward the middle.
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.y).toBeCloseTo(before.y, 6);
    }
  });

  it("comes back to the same pixel zooming out the way it went in", () => {
    const at = { x: 465, y: 232 };
    const before = pixelUnder(at, atFit, fit);
    const zin = notches(at);
    const out = zoomAt({ at, offset: zin.offset, from: zin.scale, to: zin.scale / 1.25, natural, box });
    const after = pixelUnder(at, out, zin.scale / 1.25);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("never lets the picture leave the stage, however far out it is zoomed round a corner", () => {
    const o = zoomAt({ at: { x: 0, y: 0 }, offset: { x: -4000, y: -3000 }, from: 4, to: 0.2, natural, box });
    const size = { w: natural.w * 0.2, h: natural.h * 0.2 };
    expect(o.x + size.w).toBeGreaterThanOrEqual(Math.min(size.w, box.w) / 4);
    expect(o.y + size.h).toBeGreaterThanOrEqual(Math.min(size.h, box.h) / 4);
  });
});

describe("keeping a picture in view", () => {
  const box = { w: 1000, h: 500 };
  it("leaves a picture where it was put while a quarter of it is on the stage", () => {
    expect(clampOffset({ x: -300, y: 10 }, { w: 400, h: 300 }, box)).toEqual({ x: -300, y: 10 });
    expect(clampOffset({ x: -1500, y: -400 }, { w: 2000, h: 1000 }, box)).toEqual({ x: -1500, y: -400 });
  });
  it("pulls it back to a quarter in view when it was pushed further", () => {
    // THE MUTANT: no clamp — a drag throws the picture off the stage and there is nothing to grab.
    expect(clampOffset({ x: -390, y: 480 }, { w: 400, h: 300 }, box)).toEqual({ x: -300, y: 425 });
    expect(clampOffset({ x: 900, y: -990 }, { w: 2000, h: 1000 }, box)).toEqual({ x: 750, y: -875 });
  });
});

describe("how far a wheel zooms", () => {
  it("walks about 1.25× a wheel notch, either way, and follows a pinch closely", () => {
    expect(wheelFactor(-100, false)).toBeCloseTo(Math.exp(0.25));
    expect(wheelFactor(100, false)).toBeCloseTo(Math.exp(-0.25));
    // THE MUTANT: no cap — a fast flick of a free-spinning wheel jumps from fit to 8×.
    expect(wheelFactor(-1000, false)).toBeCloseTo(Math.exp(0.25));
    expect(wheelFactor(-10, true)).toBeCloseTo(Math.exp(0.1));
  });
});
