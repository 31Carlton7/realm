import { describe, expect, it } from "vitest";
import { anchoredScroll, isNotch, wheelFactor, wheelIntent, type Size } from "./zoom";

/** The picture's own pixel under a point of the scroller's box, at a scale and a scroll — what a
 *  person sees under the pointer. The picture is centred in a canvas at least the box's size. */
function pixelUnder(at: { x: number; y: number }, scroll: { left: number; top: number }, natural: Size, box: Size, scale: number) {
  const margin = (axis: "w" | "h") => Math.max(0, (box[axis] - natural[axis] * scale) / 2);
  return { x: (scroll.left + at.x - margin("w")) / scale, y: (scroll.top + at.y - margin("h")) / scale };
}

describe("zooming at the cursor", () => {
  const natural = { w: 2216, h: 1720 };
  const box = { w: 1226, h: 580 };

  it("keeps the pixel under the pointer under it, from fit (with margins) into a zoom that pans", () => {
    // Fit is 580/1720: the picture is narrower than the box, so it has a margin either side.
    const from = 580 / 1720, to = from * 1.25 * 1.25 * 1.25;
    const at = { x: 800, y: 300 };
    const scroll = { left: 0, top: 0 };
    const before = pixelUnder(at, scroll, natural, box, from);
    const next = anchoredScroll({ at, scroll, natural, box, from, to });
    const after = pixelUnder(at, next, natural, box, to);
    // THE MUTANT: leave out the margin term — the picture jumps sideways by the margin on the first notch.
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("keeps it there zooming out of a scrolled picture too", () => {
    const at = { x: 900, y: 100 }, scroll = { left: 1400, top: 600 };
    const before = pixelUnder(at, scroll, natural, box, 1);
    const next = anchoredScroll({ at, scroll, natural, box, from: 1, to: 0.8 });
    const after = pixelUnder(at, next, natural, box, 0.8);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("never scrolls past the start", () => {
    // Zooming out near the top left would want a negative scroll; the scroller stops at 0.
    const s = anchoredScroll({ at: { x: 10, y: 10 }, scroll: { left: 5, top: 5 }, natural, box, from: 1, to: 0.5 });
    expect(s.left).toBeGreaterThanOrEqual(0);
    expect(s.top).toBeGreaterThanOrEqual(0);
  });
});

describe("what a wheel asks for", () => {
  const wheel = (o: Partial<Parameters<typeof wheelIntent>[0]>) => ({ ctrlKey: false, metaKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, ...o });

  it("zooms for a pinch, for ⌘-scroll and for a mouse's notch", () => {
    expect(wheelIntent(wheel({ ctrlKey: true, deltaY: -3 }))).toBe("zoom");
    expect(wheelIntent(wheel({ metaKey: true, deltaY: 12, wheelDeltaY: -36 }))).toBe("zoom");
    expect(wheelIntent(wheel({ deltaY: -100, wheelDeltaY: 120 }))).toBe("zoom");
    expect(wheelIntent(wheel({ deltaMode: 1, deltaY: 3 }))).toBe("zoom");
  });

  it("pans for two fingers on a trackpad, even one whose delta happens to come to 120", () => {
    expect(wheelIntent(wheel({ deltaY: 7.5, wheelDeltaY: -22.5 }))).toBe("pan");
    expect(wheelIntent(wheel({ deltaX: 4, deltaY: -40, wheelDeltaY: 120 }))).toBe("pan");
    // THE MUTANT: drop the −3× test — a trackpad flick of 40 zooms instead of panning.
    expect(wheelIntent(wheel({ deltaY: -40, wheelDeltaY: 120 }))).toBe("pan");
    expect(isNotch(wheel({ deltaY: -40, wheelDeltaY: 120 }))).toBe(false);
  });

  it("walks 1.25× a notch, and follows a pinch smoothly", () => {
    expect(wheelFactor(-100, true)).toBeCloseTo(1.25);
    expect(wheelFactor(100, true)).toBeCloseTo(0.8);
    expect(wheelFactor(-300, true)).toBeCloseTo(1.25 ** 3);
    expect(wheelFactor(-10, false)).toBeCloseTo(Math.exp(0.1));
  });
});
