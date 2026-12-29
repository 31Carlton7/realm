import { describe, expect, it } from "vitest";
import { COLOR_LOOKS, GUARD_SPARE, NAME_HALO_SHADE, VEIL_DIM, VEIL_REACH, contrast, luminance, coverFit, ditherColor, guard, pictureAlpha, safeOpacity, veilAlpha, veiled, type GuardSample, type Hush, type TextRun, type Veil } from "./hero-backdrop-color";
import { FRAG, type Rect, type Rgb } from "./hero-backdrop";
import { readTokens } from "../../test-utils/read-styles";

const fill = (w: number, h: number, rgb: [number, number, number]) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i += 4) px.set([...rgb, 255], i);
  return px;
};
const darkened = (px: Uint8ClampedArray, rgb: [number, number, number]) => {
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] !== rgb[0]) n++;
  return n / (px.length / 4);
};

describe("ditherColor", () => {
  it("keeps each cell's colour, at full strength or a step darker", () => {
    const sky: [number, number, number] = [92, 128, 237];
    const px = fill(8, 8, sky);
    ditherColor(px, 8, 8, 0.3);
    const seen = new Set<string>();
    for (let i = 0; i < px.length; i += 4) seen.add(`${px[i]},${px[i + 1]},${px[i + 2]}`);
    expect([...seen].sort()).toEqual(["64,90,166", "92,128,237"].sort());
  });

  it("screens a dark colour more densely than a bright one", () => {
    const cloud: [number, number, number] = [250, 230, 220], sky: [number, number, number] = [92, 128, 237];
    const a = fill(16, 16, cloud), b = fill(16, 16, sky);
    ditherColor(a, 16, 16, 0.3);
    ditherColor(b, 16, 16, 0.3);
    expect(darkened(a, cloud)).toBeLessThan(darkened(b, sky));
    expect(darkened(b, sky)).toBeGreaterThan(0.2);
  });

  it("repeats on a 4×4 tile", () => {
    const px = fill(8, 8, [128, 128, 128]);
    ditherColor(px, 8, 8, 0.3);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      expect(px[(y * 8 + x) * 4]).toBe(px[((y + 4) * 8 + x + 4) * 4]);
    }
  });
});

describe("safeOpacity", () => {
  const ground: [number, number, number] = [1, 1, 1];
  const ink: GuardSample["color"] = [0.1, 0.1, 0.12, 1];
  const art = (rgb: [number, number, number], alpha = 255) => {
    const px = fill(4, 4, rgb);
    for (let i = 3; i < px.length; i += 4) px[i] = alpha;
    return px;
  };

  it("leaves the picture whole when nothing is behind the words", () => {
    expect(safeOpacity([{ pixels: art([0, 0, 0], 0), color: ink, need: 3 }], ground)).toBe(1);
  });

  it("lowers the picture until dark words over a dark patch read at 3:1", () => {
    const o = safeOpacity([{ pixels: art([40, 40, 90]), color: ink, need: 3 }], ground);
    expect(o).toBeGreaterThan(0);
    expect(o).toBeLessThan(1);
    const a = o, bg: [number, number, number] = [1 - a + (40 / 255) * a, 1 - a + (40 / 255) * a, 1 - a + (90 / 255) * a];
    expect(contrast([0.1, 0.1, 0.12], bg)).toBeGreaterThanOrEqual(3 - 0.01);
  });

  it("holds quiet text already under its ratio to the level it has on the plain ground", () => {
    const quiet: GuardSample["color"] = [0.55, 0.55, 0.58, 1];
    const base = contrast([0.55, 0.55, 0.58], ground);
    expect(base).toBeLessThan(4.5);
    expect(safeOpacity([{ pixels: art([255, 255, 255]), color: quiet, need: 4.5 }], ground)).toBe(1);
    expect(safeOpacity([{ pixels: art([200, 150, 220]), color: quiet, need: 4.5 }], ground)).toBeLessThan(0.05);
  });
});

describe("the picture reaches the pane's bottom edge", () => {
  it("covers the whole pane at any shape, from the top and centred across", () => {
    for (const [w, h] of [[1750, 1100], [600, 1300], [2400, 700]] as const) {
      const fit = coverFit(w, h, 1920, 1080);
      expect(fit.y).toBe(0);
      expect(fit.h).toBeGreaterThanOrEqual(h);
      expect(fit.w).toBeGreaterThanOrEqual(w);
      expect(fit.x).toBeCloseTo((w - fit.w) / 2, 5);
    }
  });

  it("draws the generated looks at full strength all the way down", () => {
    expect(FRAG).toContain("o = vec4(col, 1.0);");
  });
});

describe("pictureAlpha", () => {
  it("runs the whole picture everywhere, under the prompter too, down to the pane's bottom edge", () => {
    // THE mutant: a hole cleared round the card again. Its ground is this picture blurred
    // (`--picture-ground`), and a hole there showed the window's grey through it as a halo (11-17).
    for (const [x, y] of [[500, 200], [500, 360], [188, 360], [50, 420], [50, 2400]] as const) expect(pictureAlpha(x, y)).toBe(1);
  });

  it("lowers the picture under a hush to its level, and only near it", () => {
    const hush = { rect: { x: 300, y: 100, w: 400, h: 40 }, level: 0.3, reach: 40 };
    expect(pictureAlpha(500, 120, [hush])).toBeCloseTo(0.3, 5);
    expect(pictureAlpha(500, 100 - 40, [hush])).toBeCloseTo(1, 5);
    expect(pictureAlpha(50, 120, [hush])).toBe(1);
  });
});

describe("a picture shown as it is", () => {
  const W = 1000, H = 800;
  const look = COLOR_LOOKS["as-is"];
  const card: Rect = { x: 200, y: 400, w: 600, h: 120 };
  // Busy on purpose: saturated colour changing every pixel, bright and dark side by side.
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const busy = Array.from({ length: W * H }, () => [rand() > 0.5 ? 255 : 0, Math.floor(rand() * 256), rand() > 0.5 ? 255 : 20]);
  const under = (rect: Rect, hushes: Hush[]) => {
    const x0 = Math.floor(rect.x), y0 = Math.floor(rect.y), x1 = Math.ceil(rect.x + rect.w), y1 = Math.ceil(rect.y + rect.h);
    const px = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = ((y - y0) * (x1 - x0) + x - x0) * 4;
      px.set([...busy[y * W + x]!, 255 * pictureAlpha(x + 0.5, y + 0.5, hushes)], i);
    }
    return px;
  };
  const worst = (run: TextRun, hushes: Hush[], opacity: number, ground: Rgb) => {
    const p = under(run.rect, hushes);
    let min = Infinity;
    for (let i = 0; i < p.length; i += 4) {
      const a = (p[i + 3]! / 255) * opacity;
      const bg = [0, 1, 2].map((k) => ground[k]! * (1 - a) + (p[i + k]! / 255) * a) as Rgb;
      min = Math.min(min, contrast(run.color.slice(0, 3) as Rgb, bg));
    }
    return min;
  };

  for (const face of [
    { name: "light", ground: [0.98, 0.98, 0.98] as Rgb, ink: [0.1, 0.1, 0.12] as Rgb, quiet: [0.33, 0.33, 0.37] as Rgb },
    { name: "dark", ground: [0.09, 0.09, 0.1] as Rgb, ink: [0.95, 0.95, 0.96] as Rgb, quiet: [0.7, 0.7, 0.74] as Rgb },
  ]) {
    it(`keeps every run of text at its ratio over a busy picture, ${face.name}`, () => {
      expect(look.depth).toBe(0);
      const runs: TextRun[] = [
        { rect: { x: 300, y: 250, w: 400, h: 40 }, color: [...face.ink, 1], need: 3, group: "greeting" },
        { rect: { x: 420, y: 310, w: 160, h: 16 }, color: [...face.quiet, 1], need: 4.5, group: "1" },
      ];
      // Unguarded, the picture would bury the words.
      for (const r of runs) expect(worst(r, [], 1, face.ground)).toBeLessThan(2);
      const { hushes, opacity } = guard(runs, under, face.ground);
      expect(hushes.length).toBeGreaterThan(0);
      for (const r of runs) expect(worst(r, hushes, opacity, face.ground)).toBeGreaterThanOrEqual(r.need);
    });
  }
});

/* The greeting stands on the picture with no surface of its own (the owner, 12-04), so over a picture
   the opposite of the ground it takes the ground's colour instead, before the picture is brought down
   under it. THE mutants: the flip never tried (a bright sky dimmed toward a dark ground under light
   words), or taken where it does not read (dark words on a night sky with the theme's ink in reach). */
describe("the greeting's ink", () => {
  const ground: Rgb = [0.11, 0.11, 0.12];
  const ink: GuardSample["color"] = [0.95, 0.95, 0.96, 1];
  const flip: GuardSample["color"] = [...ground, 1];
  const flat = (rgb: [number, number, number]) => () => {
    const px = new Uint8ClampedArray(40 * 4);
    for (let i = 0; i < px.length; i += 4) px.set([...rgb, 255], i);
    return px;
  };
  // Black and white side by side: one pixel buries each ink.
  const stripes = () => {
    const px = new Uint8ClampedArray(40 * 4);
    for (let i = 0; i < px.length; i += 4) px.set([...(i % 8 ? [250, 250, 250] : [5, 5, 5]), 255], i);
    return px;
  };
  const line: TextRun = { rect: { x: 0, y: 0, w: 40, h: 1 }, color: ink, need: 3, group: "greeting", flip };

  it("takes the ground's colour over a bright picture, and leaves the picture whole", () => {
    expect(guard([line], flat([230, 236, 245]), ground)).toEqual({ hushes: [], veils: [], opacity: 1, flipped: ["greeting"], full: [], reads: expect.any(Object) });
  });

  it("keeps the theme's ink over a dark picture", () => {
    expect(guard([line], flat([20, 24, 40]), ground)).toEqual({ hushes: [], veils: [], opacity: 1, flipped: [], full: [], reads: expect.any(Object) });
  });

  it("keeps the theme's ink and brings the picture down where neither ink reads", () => {
    const { hushes, flipped } = guard([line], stripes, ground);
    expect(flipped).toEqual([]);
    expect(hushes).toHaveLength(1);
  });

  it("never flips a run that has no other ink", () => {
    const { hushes, flipped } = guard([{ ...line, flip: undefined }], flat([230, 236, 245]), ground);
    expect(flipped).toEqual([]);
    expect(hushes).toHaveLength(1);
  });
});

/* The home's group names, in a light face, stand on the picture's own blur a shade darker rather than
   on the picture lowered toward a near-white ground, which read as a white patch (the owner, 12-28:
   "I want a very very subtle darkened blur, light blurs simply don't work"). THE mutants: the veil
   lightening instead of darkening, and an ink taken without measuring it on the veil. */
describe("the veil under a group name", () => {
  const light: Rgb = [0.98, 0.98, 0.98];
  const quiet: GuardSample["color"] = [0.3, 0.3, 0.33, 1];
  const name: TextRun = { rect: { x: 100, y: 100, w: 120, h: 16 }, color: quiet, need: 4.5, group: "picture:0", flip: [...light, 1], veil: true };
  /** A picture of one-pixel stripes, two colours, whose blur is their mean. */
  const striped = (a: Rgb, b: Rgb) => {
    const soft = a.map((v, i) => (v + b[i]!) / 2) as Rgb;
    const at = (x: number, y: number, hushes: Hush[], veils: Veil[]) =>
      [...veiled(x % 2 ? a : b, soft, x + 0.5, y + 0.5, veils), 255 * pictureAlpha(x + 0.5, y + 0.5, hushes)];
    const under = (rect: Rect, hushes: Hush[], veils: Veil[]) => {
      const px: number[] = [];
      for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) px.push(...at(x, y, hushes, veils));
      return new Uint8ClampedArray(px);
    };
    return { soft, under };
  };
  /** The worst ratio of `ink` over what lands under the run, the canvas at `opacity` over `ground`. */
  const worst = (under: ReturnType<typeof striped>["under"], ink: GuardSample["color"], r: ReturnType<typeof guard>, ground = light) => {
    const p = under(name.rect, r.hushes, r.veils);
    let min = Infinity;
    for (let i = 0; i < p.length; i += 4) {
      const a = (p[i + 3]! / 255) * r.opacity;
      const bg = [0, 1, 2].map((k) => ground[k]! * (1 - a) + (p[i + k]! / 255) * a) as Rgb;
      min = Math.min(min, contrast(ink.slice(0, 3) as Rgb, bg));
    }
    return min;
  };

  /* At 160px the veils joined into a dark smear down Sky Canyon's left column, and cut off at a box
     24px out they stood behind each name as a blurred sticker (@review, 12-29). THE mutant: the reach
     doubled. */
  it("is whole over the words and gone a reach out from them, with nothing past it", () => {
    const pic = striped([250, 250, 250], [170, 170, 170]);
    const [v] = guard([name], pic.under, light).veils;
    expect(v!.rect).toEqual(name.rect);
    const { x, y, w, h } = name.rect;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      for (const [px, py] of [[x + t * w, y], [x + t * w, y + h], [x, y + t * h], [x + w, y + t * h]]) expect(veilAlpha(px!, py!, v!)).toBe(1);
      for (const out of [VEIL_REACH, VEIL_REACH + 8]) {
        for (const [px, py] of [[x + t * w, y - out], [x + t * w, y + h + out], [x - out, y + t * h], [x + w + out, y + t * h]]) {
          expect(veilAlpha(px!, py!, v!)).toBe(0);
        }
      }
      // Half way out it is still there, fading.
      expect(veilAlpha(x + t * w, y + h + VEIL_REACH / 2, v!)).toBeGreaterThan(0);
      expect(veilAlpha(x + t * w, y + h + VEIL_REACH / 2, v!)).toBeLessThan(1);
    }
    expect(VEIL_REACH).toBe(48);
  });

  /* #1555: no blur behind words that already read. THE mutant: the bare picture never tried. */
  it("lays no veil under a name that reads on the bare picture in its other ink", () => {
    const pic = striped([40, 40, 40], [70, 70, 70]);
    const r = guard([name], pic.under, light);
    expect(r.veils).toEqual([]);
    expect(r.hushes).toEqual([]);
    expect(r.flipped).toEqual(["picture:0"]);
    expect(r.opacity).toBe(1);
  });

  it("darkens and blurs the picture under a name the theme's ink reads on, and never lowers it", () => {
    const pic = striped([250, 250, 250], [170, 170, 170]);
    const r = guard([name], pic.under, light);
    expect(r.hushes).toEqual([]);
    expect(r.flipped).toEqual([]);
    expect(r.opacity).toBe(1);
    const { x, y, w, h } = name.rect;
    expect(r.veils).toEqual([{ rect: name.rect, dim: VEIL_DIM.min, reach: VEIL_REACH }]);
    const p = pic.under(name.rect, r.hushes, r.veils);
    for (let i = 0; i < p.length; i += 4) {
      // The blur, not the stripes, and darker than the blur: never toward the ground.
      expect(p[i]).toBe(Math.round(pic.soft[0] * (1 - VEIL_DIM.min)));
      expect(p[i]!).toBeLessThan(pic.soft[0]);
      expect(p[i + 3]).toBe(255);
    }
    expect(worst(pic.under, quiet, r)).toBeGreaterThanOrEqual(name.need + GUARD_SPARE - 0.01);
  });

  it("darkens only as far as the ground's colour needs, where the theme's ink cannot read", () => {
    const pic = striped([100, 100, 100], [140, 140, 140]);
    const r = guard([name], pic.under, light);
    expect(r.flipped).toEqual(["picture:0"]);
    expect(r.hushes).toEqual([]);
    expect(r.veils).toHaveLength(1);
    const dim = r.veils[0]!.dim;
    expect(dim).toBeGreaterThan(VEIL_DIM.min);
    expect(dim).toBeLessThanOrEqual(VEIL_DIM.max);
    expect(worst(pic.under, name.flip!, r)).toBeGreaterThanOrEqual(name.need + GUARD_SPARE - 0.01);
    // A percent lighter and it would not have read.
    expect(worst(pic.under, name.flip!, { ...r, veils: [{ ...r.veils[0]!, dim: dim - 0.01 }] })).toBeLessThan(name.need + GUARD_SPARE);
  });

  it("goes no darker than its cap, and lowers the picture under the veil where neither ink reads by then", () => {
    const pic = striped([130, 130, 130], [170, 170, 170]);
    const r = guard([name], pic.under, light);
    expect(r.flipped).toEqual([]);
    expect(r.veils.map((v) => v.dim)).toEqual([VEIL_DIM.min]);
    expect(r.hushes).toHaveLength(1);
    expect(r.hushes[0]!.level).toBeLessThan(1);
    expect(worst(pic.under, quiet, r)).toBeGreaterThanOrEqual(name.need);
  });

  it("lays no veil in a dark face, which lowers the picture toward its ground as before", () => {
    const dark: Rgb = [0.09, 0.09, 0.1];
    const ink: GuardSample["color"] = [0.7, 0.7, 0.74, 1];
    const pic = striped([250, 250, 250], [120, 120, 120]);
    const run: TextRun = { ...name, color: ink, flip: undefined };
    const r = guard([run], pic.under, dark);
    expect(r).toEqual(guard([{ ...run, veil: undefined }], pic.under, dark));
    expect(r.veils).toEqual([]);
    expect(r.hushes).toHaveLength(1);
  });

  /* The default wave picture in a light face (live run 52434991177): "Needs your OK" took the ground's
     colour on a dark patch, but the hush under "Working on it" 140 px below washed it to 3.94. THE
     mutant: each name judged alone. */
  it("holds a name in the ground's colour with its neighbour's hush and veil in", () => {
    // Dark above y 160, mid grey below: the upper name flips, the lower one needs the picture lowered.
    const top: Rgb = [125, 125, 128], low: Rgb = [140, 140, 140];
    const under = (rect: Rect, hushes: Hush[], veils: Veil[]) => {
      const px: number[] = [];
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) {
          const c = y < 160 ? top : low;
          px.push(...veiled(c, c, x + 0.5, y + 0.5, veils), 255 * pictureAlpha(x + 0.5, y + 0.5, hushes));
        }
      }
      return new Uint8ClampedArray(px);
    };
    const upper: TextRun = { ...name, rect: { x: 100, y: 100, w: 120, h: 16 }, group: "picture:0" };
    const lower: TextRun = { ...name, rect: { x: 100, y: 240, w: 120, h: 16 }, group: "picture:1" };
    const alone = guard([upper], under, light);
    expect(alone.flipped).toEqual(["picture:0"]);
    const r = guard([upper, lower], under, light);
    expect(r.hushes.map((h) => h.rect)).toContainEqual(lower.rect);
    const ink = r.flipped.includes("picture:0") ? upper.flip! : upper.color;
    const p = under(upper.rect, r.hushes, r.veils);
    let min = Infinity;
    for (let i = 0; i < p.length; i += 4) {
      const a = (p[i + 3]! / 255) * r.opacity;
      min = Math.min(min, contrast(ink.slice(0, 3) as Rgb, [0, 1, 2].map((k) => light[k]! * (1 - a) + (p[i + k]! / 255) * a) as Rgb));
    }
    expect(min).toBeGreaterThanOrEqual(upper.need + GUARD_SPARE - 0.01);
    for (const v of r.veils) expect(v.dim).toBeLessThanOrEqual(VEIL_DIM.max);
  });

  /* The names over Sky Canyon and the wave sit on mid-tone picture, too light for near-white on a 16%
     veil and too dark for the body ink, and fell back to the lowering the owner rejected as a white
     patch. Near-white in a dark halo round its letters reads there; a pale picture takes the body ink.
     THE mutants: the halo left out of the estimate, and the body ink never tried. */
  const named: TextRun = { ...name, color: [0.42, 0.43, 0.46, 1], full: [0.22, 0.23, 0.26, 1], flip: [1, 1, 1, 1], flipHalo: NAME_HALO_SHADE };
  /** The worst ratio of `ink` over what lands under the run with `shade` of its luminance taken off, as a halo does. */
  const haloed = (under: ReturnType<typeof striped>["under"], ink: GuardSample["color"], r: ReturnType<typeof guard>, shade: number) => {
    const p = under(named.rect, r.hushes, r.veils);
    let min = Infinity;
    for (let i = 0; i < p.length; i += 4) {
      const a = (p[i + 3]! / 255) * r.opacity;
      const bg = [0, 1, 2].map((k) => light[k]! * (1 - a) + (p[i + k]! / 255) * a) as Rgb;
      const inkL = luminance(ink.slice(0, 3) as Rgb), bgL = luminance(bg) * (1 - shade);
      min = Math.min(min, (Math.max(inkL, bgL) + 0.05) / (Math.min(inkL, bgL) + 0.05));
    }
    return min;
  };

  it("gives a name on a mid-tone picture near-white in its halo on the veil, not a lowering", () => {
    const pic = striped([140, 140, 140], [150, 150, 150]);
    const r = guard([named], pic.under, light);
    expect(r.flipped).toEqual(["picture:0"]);
    expect(r.full).toEqual([]);
    expect(r.hushes).toEqual([]);
    expect(r.opacity).toBe(1);
    expect(r.veils[0]!.dim).toBeLessThanOrEqual(VEIL_DIM.max);
    expect(haloed(pic.under, named.flip!, r, NAME_HALO_SHADE)).toBeGreaterThanOrEqual(named.need + GUARD_SPARE - 0.01);
    // Without its halo the same name has nothing that reads, and the picture comes down.
    const bare = guard([{ ...named, flipHalo: undefined }], pic.under, light);
    expect(bare.flipped).toEqual([]);
    expect(bare.hushes).toHaveLength(1);
  });

  /* The halo's share is of the ground's luminance, as it was measured; taken off the encoded values it
     counted for far more, and Sky Canyon's names took a 4% veil that measured 3.8 (live run 52472117171). */
  it("darkens a haloed name's veil as far as its luminance needs, no less", () => {
    // Dark on the left, light on the right, the blur the same as the picture: no one ink of the name's own pole reads over both.
    const under = (rect: Rect, hushes: Hush[], veils: Veil[]) => {
      const px: number[] = [];
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) {
          const c: Rgb = x < rect.x + rect.w / 2 ? [120, 120, 120] : [170, 170, 170];
          px.push(...veiled(c, c, x + 0.5, y + 0.5, veils), 255 * pictureAlpha(x + 0.5, y + 0.5, hushes));
        }
      }
      return new Uint8ClampedArray(px);
    };
    const r = guard([named], under, light);
    expect(r.flipped).toEqual(["picture:0"]);
    const dim = r.veils[0]!.dim;
    expect(dim).toBeGreaterThan(VEIL_DIM.min);
    expect(haloed(under, named.flip!, r, NAME_HALO_SHADE)).toBeGreaterThanOrEqual(named.need + GUARD_SPARE - 0.01);
    expect(haloed(under, named.flip!, { ...r, veils: [{ ...r.veils[0]!, dim: dim - 0.01 }] }, NAME_HALO_SHADE)).toBeLessThan(named.need + GUARD_SPARE);
  });

  /* The owner, 12-29: "The shadow behind the text is too strong, it can be more subtle." The halo is
     the on-media shadow once, which the guard counts as about a third of the ground's luminance (it
     counted 0.7 for three), so the darkened blur under the name carries more of the work. */
  it("lays the name's halo once and counts it as the one shadow measured", () => {
    const halo = /--picture-name-halo:\s*([^;]+);/.exec(readTokens())?.[1];
    expect(halo?.trim()).toBe("var(--on-media-halo)");
    expect(NAME_HALO_SHADE).toBeGreaterThanOrEqual(0.3);
    expect(NAME_HALO_SHADE).toBeLessThanOrEqual(0.36);
  });

  it("lets a haloed name's veil darken past the plain cap, only as far as it needs", () => {
    const pic = striped([165, 165, 165], [175, 175, 175]);
    const r = guard([named], pic.under, light);
    expect(r.flipped).toEqual(["picture:0"]);
    expect(r.hushes).toEqual([]);
    const dim = r.veils[0]!.dim;
    expect(dim).toBeGreaterThan(VEIL_DIM.max);
    expect(dim).toBeLessThanOrEqual(VEIL_DIM.haloed);
    expect(haloed(pic.under, named.flip!, r, NAME_HALO_SHADE)).toBeGreaterThanOrEqual(named.need + GUARD_SPARE - 0.01);
    expect(haloed(pic.under, named.flip!, { ...r, veils: [{ ...r.veils[0]!, dim: dim - 0.01 }] }, NAME_HALO_SHADE)).toBeLessThan(named.need + GUARD_SPARE);
  });

  /* Sky Canyon's bright band is too light for near-white in the lighter halo even at the cap; the name
     stays there, short of its ratio, rather than on the picture lowered toward the ground. */
  it("keeps a haloed name near-white at the cap where nothing holds, with no lowering", () => {
    // Too dark on the left for either dark ink, too light on the right for near-white at the cap.
    const pic = { under: (rect: Rect, hushes: Hush[], veils: Veil[]) => {
      const px: number[] = [];
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) {
          const c: Rgb = x < rect.x + rect.w / 2 ? [120, 120, 120] : [235, 235, 235];
          px.push(...veiled(c, c, x + 0.5, y + 0.5, veils), 255 * pictureAlpha(x + 0.5, y + 0.5, hushes));
        }
      }
      return new Uint8ClampedArray(px);
    } };
    const r = guard([named], pic.under, light);
    expect(r.flipped).toEqual(["picture:0"]);
    expect(r.hushes).toEqual([]);
    expect(r.veils.map((v) => v.dim)).toEqual([VEIL_DIM.haloed]);
    expect(r.reads["picture:0"]!.ratio).toBeLessThan(named.need);
    // The greeting's other pole wears no halo: it keeps the plain cap and is lowered where nothing holds.
    const greeting: TextRun = { ...name, color: [0.42, 0.43, 0.46, 1], group: "greeting" };
    const g = guard([greeting], pic.under, light);
    expect(g.flipped).toEqual([]);
    expect(g.hushes).toHaveLength(1);
    for (const v of g.veils) expect(v.dim).toBeLessThanOrEqual(VEIL_DIM.max);
  });

  it("gives a name on a pale picture the body ink, and no veil where that reads bare", () => {
    const pic = striped([215, 215, 215], [235, 235, 235]);
    const r = guard([named], pic.under, light);
    expect(r.full).toEqual(["picture:0"]);
    expect(r.flipped).toEqual([]);
    expect(r.hushes).toEqual([]);
    expect(r.veils).toEqual([]);
    expect(haloed(pic.under, named.full!, r, 0)).toBeGreaterThanOrEqual(named.need + GUARD_SPARE - 0.01);
    expect(haloed(pic.under, named.color, r, 0)).toBeLessThan(named.need);
  });

  it("lays the same veil under the greeting in a light face", () => {
    const pic = striped([250, 250, 250], [100, 100, 100]);
    const greeting: TextRun = { ...name, color: [0.1, 0.1, 0.12, 1], need: 3, group: "greeting" };
    const r = guard([greeting], pic.under, light);
    expect(r.veils.map((v) => v.dim)).toEqual([VEIL_DIM.min]);
    expect(r.hushes).toEqual([]);
  });
});
