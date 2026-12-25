import { describe, expect, it } from "vitest";
import { FRAG, THREAD_LOOK, wallLevels, wallTones } from "./wall-gl";
import type { Rgb } from "./hero-backdrop";

const hex = (h: string): Rgb => [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255) as Rgb;

// Expected values are what redesigns/wallpaper/effect.js works out for the same inputs.
describe("wallTones", () => {
  it("takes the canvas's hue at the ink's lightness, `lift` of the way from the canvas (dark)", () => {
    const t = wallTones(hex("#1c1d1f"), hex("#f2f3f4"), 0.24);
    expect(t.bg).toEqual([28, 29, 31]);
    t.far.forEach((v, i) => expect(v).toBeCloseTo([79.12, 80.36, 82.6][i]!, 5));
    expect(t.invert).toBe(false);
  });
  it("lets a light canvas take its tone from the picture's shadows", () => {
    const t = wallTones(hex("#f6f6f4"), hex("#1a1b1d"), 0.14);
    t.far.forEach((v, i) => expect(v).toBeCloseTo([215.34, 215.34, 213.48][i]!, 5));
    expect(t.invert).toBe(true);
  });
  it("keeps a tinted canvas's hue", () => {
    const t = wallTones(hex("#202a3a"), hex("#e8edf5"), 0.24);
    t.far.forEach((v, i) => expect(v).toBeCloseTo([78.08, 89.04, 105.28][i]!, 5));
  });
});

describe("wallLevels", () => {
  it("is the 2nd and 98th percentile of luma, a bin apart at least", () => {
    const px = new Uint8ClampedArray(4000);
    for (let n = 0; n < 1000; n++) { const v = Math.round(((n * n) % 997) / 997 * 255); px.set([v, v, v, 255], n * 4); }
    expect(wallLevels(px)).toEqual([4, 249]);
    expect(wallLevels(new Uint8ClampedArray(16).fill(90))).toEqual([90, 91]);
  });
});

describe("THREAD_LOOK", () => {
  it("is 13-session-wallpaper's THREAD, with no fade, to the bottom edge (the owner, 12-17), a step darker in dark (12-25): lift 0.2 dark, 0.14 light, contrast 1.8, 1 px cells", () => {
    expect(THREAD_LOOK.dark).toEqual({ lift: 0.2, contrast: 1.8, cell: 1 });
    expect(THREAD_LOOK.light).toEqual({ lift: 0.14, contrast: 1.8, cell: 1 });
  });
  it("draws every row at full strength: the shader has no vertical fade (the owner, 12-17)", () => {
    // THE MUTANT: the fade put back, so the dots thin out and are gone halfway down the pane.
    expect(FRAG).not.toMatch(/u_fade|smoothstep|t0 \* t0/);
  });
});
