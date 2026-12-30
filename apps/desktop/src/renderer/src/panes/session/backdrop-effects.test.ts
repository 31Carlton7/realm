import { describe, expect, it } from "vitest";
import { EFFECT_CHOICES, effectChoice, type BackgroundImage } from "@realm/contracts";
import { EFFECT_SIZE, HALFTONE_DEPTH, RIB_LINE, applyEffect, type Effect } from "./backdrop-effects";
import { resolveBackdrop, type GalleryLook } from "./backdrop-gallery";

/** A picture with every hue and tone in it: red across, green down, blue in waves. */
function picture(w: number, h: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px.set([Math.round((x / (w - 1)) * 255), Math.round((y / (h - 1)) * 255), Math.round(128 + 100 * Math.sin(x / 7)), 255], i);
    }
  }
  return px;
}

const W = 320, H = 200;
const SRC = picture(W, H);

function stats(px: Uint8ClampedArray) {
  const lo = [255, 255, 255], hi = [0, 0, 0], sum = [0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      lo[c] = Math.min(lo[c]!, px[i + c]!);
      hi[c] = Math.max(hi[c]!, px[i + c]!);
      sum[c]! += px[i + c]!;
    }
  }
  return { lo, hi, mean: sum.map((s) => s / (px.length / 4) / 255) };
}

/** How far an effect may move the picture's mean colour, per channel, of full scale. Halftone moves it
 *  most, its gaps being darker: 0.03 to 0.06 on Ridges and Wave. */
const MEAN_SHIFT = 0.075;
/** The most an effect darkens a colour. */
const DARKER: Record<Effect, number> = { halftone: HALFTONE_DEPTH, pixel: 0, smoke: 0, ribbed: RIB_LINE };
const EFFECTS = EFFECT_CHOICES.filter((e): e is Effect => e !== "dither");

describe("background effects keep the picture's colours", () => {
  for (const fx of EFFECTS) {
    for (const dpr of [1, 2]) {
      it(`${fx} at ${dpr}x adds no colour the picture lacked, and moves its mean by under ${MEAN_SHIFT}`, () => {
        const out = applyEffect(SRC, W, H, fx, dpr);
        const a = stats(SRC), b = stats(out);
        for (let c = 0; c < 3; c++) {
          expect(b.lo[c]).toBeGreaterThanOrEqual(Math.floor(a.lo[c]! * (1 - DARKER[fx])));
          expect(b.hi[c]).toBeLessThanOrEqual(a.hi[c]!);
          expect(Math.abs(b.mean[c]! - a.mean[c]!)).toBeLessThan(MEAN_SHIFT);
        }
        // And it does something: an effect that returned the picture would pass the checks above.
        expect(out).not.toEqual(SRC);
      });
    }
  }

  for (const fx of ["halftone", "ribbed"] as const) {
    it(`${fx} shades a colour with itself, not with another colour of the picture`, () => {
      // A peach picture with a navy strip down its left: no gap or rib edge over the peach may turn navy.
      const peach = [232, 214, 204], navy = [30, 34, 70], px = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < px.length; i += 4) px.set([...((i / 4) % W < 8 ? navy : peach), 255], i);
      const out = applyEffect(px, W, H, fx, 1);
      let least = 1;
      for (let y = 0; y < H; y++) {
        for (let x = 80; x < W; x++) {
          const i = (y * W + x) * 4, kept = out[i]! / peach[0]!;
          least = Math.min(least, kept);
          for (let c = 1; c < 3; c++) expect(Math.abs(out[i + c]! - peach[c]! * kept)).toBeLessThan(1.5);
        }
      }
      expect(least).toBeCloseTo(1 - DARKER[fx], 2);
    });
  }

  it("averages the picture under each pixel cell, with no dither inside", () => {
    const out = applyEffect(SRC, W, H, "pixel", 1);
    const p = EFFECT_SIZE.pixel;
    const cell = (x: number, y: number) => Array.from(out.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
    expect(cell(p + 3, p + 5)).toEqual(cell(2 * p - 1, 2 * p - 1));
    expect(cell(p, p)).not.toEqual(cell(2 * p, p));
  });

  it("sizes a cell in CSS px, so it is twice the device px at 2x", () => {
    const out = applyEffect(SRC, W, H, "pixel", 2);
    const at = (x: number) => out[x * 4];
    expect(at(2 * EFFECT_SIZE.pixel - 1)).toBe(at(0));
    expect(at(2 * EFFECT_SIZE.pixel)).not.toBe(at(0));
  });

  it("draws smoke the same every time", () => {
    expect(applyEffect(SRC, W, H, "smoke", 1)).toEqual(applyEffect(SRC, W, H, "smoke", 1));
  });
});

describe("the Effect setting", () => {
  it("reads an unknown or unset value as Dither", () => {
    expect(effectChoice(undefined)).toBe("dither");
    expect(effectChoice("glitter")).toBe("dither");
    expect(effectChoice(3)).toBe("dither");
    for (const e of EFFECT_CHOICES) expect(effectChoice(e)).toBe(e);
  });
});

const look = (id: string, over: Partial<GalleryLook> = {}): GalleryLook => ({
  id, name: id, mood: "", light: `${id}-l.jpg`, dark: `${id}-d.jpg`, effect: "dither-color", motion: false, loop: null, credit: "", ...over,
});
const LOOKS: GalleryLook[] = [
  look("wave"),
  look("haze", { effect: "dither", motion: true }),
  look("reef", { motion: true, loop: { light: { video: "r.mp4", poster: "r.jpg" }, dark: null } }),
];
const mine = (over: Partial<BackgroundImage> = {}): BackgroundImage => ({
  id: "1", name: "Mine", added: 0, effect: "dither-color", asIs: false, width: 10, height: 10, loop: null, ...over,
});

describe("a backdrop under an effect", () => {
  it("is exactly today's under Dither: the same key, print and loop", () => {
    for (const pref of ["wave", "haze", "reef"]) {
      expect(resolveBackdrop(pref, "s", true, [], LOOKS, "dither")).toEqual(resolveBackdrop(pref, "s", true, [], LOOKS));
    }
    expect(resolveBackdrop("wave", "s", false, [], LOOKS)?.key).toBe("wave");
    expect(resolveBackdrop("mine:1", "s", false, [mine()], LOOKS)?.key).toBe("mine:1:dither-color");
  });

  it("carries the effect in its key, so choosing one redraws", () => {
    const keys = EFFECT_CHOICES.map((fx) => resolveBackdrop("wave", "s", false, [], LOOKS, fx)?.key);
    expect(new Set(keys).size).toBe(EFFECT_CHOICES.length);
    expect(resolveBackdrop("mine:1", "s", false, [mine()], LOOKS, "smoke")?.key).not.toBe("mine:1:dither-color");
  });

  it("leaves a picture of your own shown as it is alone", () => {
    const asIs = [mine({ asIs: true, loop: "mp4" })];
    for (const fx of EFFECT_CHOICES) {
      expect(resolveBackdrop("mine:1", "s", true, asIs, LOOKS, fx)).toEqual(resolveBackdrop("mine:1", "s", true, asIs, LOOKS));
    }
  });

  it("prints a two-tone look's halftone under Halftone, and keeps a colour look in colour", () => {
    expect(resolveBackdrop("haze", "s", false, [], LOOKS, "halftone")).toMatchObject({ effect: "halftone", fx: "halftone" });
    expect(resolveBackdrop("wave", "s", false, [], LOOKS, "halftone")).toMatchObject({ effect: "dither-color", fx: "halftone" });
  });

  it("holds a loop's still under any effect but Dither, and a drift's under Smoke", () => {
    expect(resolveBackdrop("reef", "s", true, [], LOOKS)?.loop).not.toBeNull();
    expect(resolveBackdrop("reef", "s", true, [], LOOKS, "pixel")?.loop).toBeNull();
    expect(resolveBackdrop("mine:1", "s", true, [mine({ loop: "mp4" })], LOOKS, "ribbed")?.loop).toBeNull();
    expect(resolveBackdrop("haze", "s", true, [], LOOKS, "pixel")?.moves).toBe(true);
    expect(resolveBackdrop("haze", "s", true, [], LOOKS, "smoke")?.moves).toBe(false);
  });
});
