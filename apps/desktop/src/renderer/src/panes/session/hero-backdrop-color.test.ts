import { describe, expect, it } from "vitest";
import { COLOR_LOOKS, contrast, coverFit, ditherColor, guard, pictureAlpha, safeOpacity, type GuardSample, type Hush, type TextRun } from "./hero-backdrop-color";
import { FRAG, type Rect, type Rgb } from "./hero-backdrop";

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
    expect(guard([line], flat([230, 236, 245]), ground)).toEqual({ hushes: [], opacity: 1, flipped: ["greeting"] });
  });

  it("keeps the theme's ink over a dark picture", () => {
    expect(guard([line], flat([20, 24, 40]), ground)).toEqual({ hushes: [], opacity: 1, flipped: [] });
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
