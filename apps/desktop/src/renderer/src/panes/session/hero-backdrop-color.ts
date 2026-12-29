/**
 * The picture behind an empty session, kept in its own colours: Zeron's treatment. The image is
 * printed through a 4×4 Bayer screen over 2×2 device-pixel cells, each cell its own colour at full
 * strength or a step darker, so the picture reads as a dotted screen and not as a photograph.
 *
 * Unlike the WebGL looks this never runs a loop. The screened picture is worked out once per
 * (image, face, size) and kept; a move of the prompter only re-lays the mask over the kept bitmap.
 * The picture fills the pane to its bottom edge and runs behind the greeting and under the prompter,
 * whose ground is this picture blurred (styles.css, `--picture-ground`), so nothing is cleared round
 * the card. Under each run of text a contrast guard lowers the picture there, and only there, until
 * the words still read; under the home's group names a light face blurs and darkens it instead. A
 * person's own picture shown as it is takes the same path with no screen, so the guard is the same
 * for it.
 */
import type { EffectChoice } from "@realm/contracts";
import { applyEffect } from "./backdrop-effects";
import type { Rect, Rgb } from "./hero-backdrop";

export type ColorLook = {
  /** Device px per dither cell. */
  cell: number;
  /** How much darker a screened cell is than its colour; 0 shows the picture as it is. */
  depth: number;
};

/** The screened look, and the same picture as it is: one device px a cell and no screen, but the
 *  same contrast guard. */
export const COLOR_LOOKS: Record<"dither-color" | "as-is", ColorLook> = {
  "dither-color": { cell: 2, depth: 0.22 },
  "as-is": { cell: 1, depth: 0 },
};

/** A picture to draw: its URL, and a short key that names it in the cache (a data: URL is megabytes). */
export type Picture = { key: string; url: string };

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Screens `px` (RGBA, one entry per cell) in place. A cell is darkened when its Bayer threshold
 * falls under its coverage, and coverage rises as the colour darkens: a bright cloud keeps nearly
 * every cell, the blue sky round it takes a dot in three or four.
 */
export function ditherColor(px: Uint8ClampedArray, w: number, h: number, depth: number) {
  const keep = 1 - depth;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = (0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!) / 255;
      const cover = 0.04 + 0.6 * (1 - l) ** 1.4;
      if ((BAYER4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16 < cover) {
        px[i] = px[i]! * keep;
        px[i + 1] = px[i + 1]! * keep;
        px[i + 2] = px[i + 2]! * keep;
      }
    }
  }
}

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** `c` with `shade` of its light taken off, in linear light, so its luminance falls by exactly that share. */
export const shaded = (c: Rgb, shade: number): Rgb => (shade ? c.map((v) => encode(linear(v) * (1 - shade))) as Rgb : c);
export const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
export const contrast = (a: Rgb, b: Rgb) => {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

/** A run of text over the picture: the picture's pixels under it (RGBA, as read off the canvas), its
 *  colour with alpha, and the ratio it must hold. */
export type GuardSample = { pixels: Uint8ClampedArray; color: [number, number, number, number]; need: number; halo?: number };

/** What the near-white name ink's halo (`--picture-name-halo`, the on-media shadow once) takes off
 *  the ground's luminance right beside its letters: nine in ten of the pixels one device pixel out
 *  from the ink lose at least this much (0.35 to 0.37 measured on 13px medium text in Chromium at
 *  2x, over greys from dark to light). The live check reads the same pixels. */
export const NAME_HALO_SHADE = 0.34;

/**
 * The highest opacity, up to 1, at which every sample still meets its ratio against the worst
 * pixel behind it, the picture laid over `ground`. A run that misses its ratio on the plain ground
 * already (the chip strip's quiet ink) is held to that level instead: the picture must not make it
 * worse, and cannot make it better.
 */
/** What the guard keeps in hand over a run's ratio, for the 8-bit mask and the canvas's
 *  premultiplied rounding, which tell most on the dark face's deep blues: there a run the model
 *  held at 3.1 measured 2.96 on a capture. */
export const GUARD_SPARE = 0.3;

const over = (c: GuardSample["color"], bg: Rgb): Rgb => [0, 1, 2].map((k) => c[k]! * c[3] + bg[k]! * (1 - c[3])) as Rgb;

/** A sample's ratio against the worst pixel behind it, the picture at `opacity` over `ground`. */
function worstContrast(s: GuardSample, ground: Rgb, opacity: number): number {
  let min = Infinity;
  const p = s.pixels;
  for (let i = 0; i < p.length; i += 4) {
    const a = (p[i + 3]! / 255) * opacity;
    const bg = shaded([0, 1, 2].map((k) => ground[k]! * (1 - a) + (p[i + k]! / 255) * a) as Rgb, s.halo ?? 0);
    min = Math.min(min, contrast(over(s.color, bg), bg));
  }
  return min;
}

/** The least a sample may read at: its ratio with the spare in hand, or, for a run that misses its
 *  ratio on the plain ground already (the chip strip's quiet ink), what it has there. */
const floorOf = (s: GuardSample, ground: Rgb) => Math.min(s.need + GUARD_SPARE, contrast(over(s.color, ground), ground)) - 0.005;

/**
 * The highest opacity, up to 1, at which every sample still meets its ratio against the worst
 * pixel behind it, the picture laid over `ground`. A run that misses its ratio on the plain ground
 * already is held to that level instead: the picture must not make it worse, and cannot make it
 * better.
 */
export function safeOpacity(samples: GuardSample[], ground: Rgb): number {
  const worst = (s: GuardSample, opacity: number) => worstContrast(s, ground, opacity);
  const floors = samples.map((s) => floorOf(s, ground));
  const reads = (opacity: number) => samples.every((s, i) => worst(s, opacity) >= floors[i]!);
  if (reads(1)) return 1;
  // Halve the gap to the opacity that reads, to within a percent.
  let lo = 0, hi = 1;
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2;
    if (reads(mid)) lo = mid; else hi = mid;
  }
  return +lo.toFixed(2);
}

type Screened = { bitmap: HTMLCanvasElement; ms: number };
const cache = new Map<string, Screened>();

/** Where an image `iw`×`ih` lands to cover a `w`×`h` box, top to bottom edge: centred across, and
 *  from the top, so the sky's upper edge stays in the window as it narrows. */
export function coverFit(w: number, h: number, iw: number, ih: number, centered = false): Rect {
  const scale = Math.max(w / iw, h / ih);
  return { x: (w - iw * scale) / 2, y: centered ? (h - ih * scale) / 2 : 0, w: iw * scale, h: ih * scale };
}

/** The look an effect other than Dither prints with: one device px a cell, since the effect is its own screen. */
export const effectLook = (look: ColorLook, fx: EffectChoice): ColorLook => (fx === "dither" || look.depth === 0 ? look : { cell: 1, depth: look.depth });

/** The image screened at `w`×`h` device px, cover-fit: worked out the first time and kept after.
 *  An effect other than Dither (on a look `effectLook` gave) replaces the screen; `dpr` sizes it. */
export async function screened(pic: Picture, look: ColorLook, w: number, h: number, centered = false, fx: EffectChoice = "dither", dpr = 1): Promise<Screened & { cached: boolean }> {
  const cols = Math.ceil(w / look.cell), rows = Math.ceil(h / look.cell);
  const effect = look.depth > 0 && fx !== "dither" ? fx : null;
  const key = `${pic.key}|${look.cell}|${look.depth}|${cols}x${rows}|${centered}${effect ? `|${effect}@${dpr}` : ""}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, cached: true };
  const img = new Image();
  img.src = pic.url;
  await img.decode();
  const start = performance.now();
  const bitmap = document.createElement("canvas");
  bitmap.width = cols;
  bitmap.height = rows;
  const g = bitmap.getContext("2d", { willReadFrequently: true })!;
  const fit = coverFit(cols, rows, img.naturalWidth, img.naturalHeight, centered);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, fit.x, fit.y, fit.w, fit.h);
  const data = g.getImageData(0, 0, cols, rows);
  if (effect) data.data.set(applyEffect(data.data, cols, rows, effect, dpr));
  else if (look.depth > 0) ditherColor(data.data, cols, rows, look.depth);
  g.putImageData(data, 0, 0);
  const entry = { bitmap, ms: performance.now() - start };
  // A window resized by hand passes through many sizes; keep the last few, not every one.
  if (cache.size >= 6) cache.delete(cache.keys().next().value!);
  cache.set(key, entry);
  return { ...entry, cached: false };
}

const smoothstep = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How far (x, y) is outside a rounded rect of corner radius `r`, negative inside. */
function outside(x: number, y: number, box: Rect, r: number) {
  const qx = Math.abs(x - (box.x + box.w / 2)) - box.w / 2 + r;
  const qy = Math.abs(y - (box.y + box.h / 2)) - box.h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Where the guard lowers the picture: under `rect` it shows at `level`, rising back to whole
 *  `reach` CSS px outside it. */
export type Hush = { rect: Rect; level: number; reach: number };

/**
 * How much of the picture shows at (x, y), in the pane's CSS px: whole everywhere down to the
 * pane's bottom edge, under the prompter too, and lowered under each `hush`.
 */
export function pictureAlpha(x: number, y: number, hushes: Hush[] = []) {
  let a = 1;
  for (const s of hushes) {
    if (s.level < 1) a *= s.level + (1 - s.level) * smoothstep(0, s.reach, outside(x, y, s.rect, Math.min(s.rect.h / 2, 24)));
  }
  return a;
}

/** Where a light face's guard lays the picture's own blur, a shade darker, under a run, rather than
 *  lowering the picture toward a near-white ground (the owner, 12-28: "light blurs simply don't
 *  work"): whole over the words' `rect`, and gone `reach` CSS px out from them. `dim` is how much
 *  darker it is. */
export type Veil = { rect: Rect; dim: number; reach: number };

/** How dark a veil may be: it starts at `min` and goes only as far as an ink needs, up to `max`,
 *  past which it stops reading as the picture and starts reading as a patch. A name in its halo may
 *  go to `haloed`, since the halo is kept light (the owner, 12-29: "the shadow behind the text is
 *  too strong"), and where that still misses it stays there in near-white rather than falling back
 *  to the picture lowered toward the ground, the white patch. */
export const VEIL_DIM = { min: 0.04, max: 0.16, haloed: 0.24 };

/** How far out from a name's words its veil fades to nothing, in CSS px: far enough that no edge
 *  reads where the dither stops, short enough that one name's veil does not run into the next down
 *  a column (Sky Canyon, 12-29). */
export const VEIL_REACH = 48;

/** How dark a veil under `members` in the other pole may go. */
const capOf = (members: TextRun[]) => (members.every((m) => m.halo) ? VEIL_DIM.haloed : VEIL_DIM.max);

/** How much of a veil covers (x, y), in the pane's CSS px. */
export const veilAlpha = (x: number, y: number, v: Veil) => 1 - smoothstep(0, v.reach, outside(x, y, v.rect, 0));

/** A pixel of the picture as it lands under the veils: `pic` at (x, y), and where a veil covers it,
 *  `soft` (the same pixel of the blurred picture) a shade darker, laid over it in the veil's order. */
export function veiled(pic: Rgb, soft: Rgb, x: number, y: number, veils: Veil[]): Rgb {
  let c = pic;
  for (const v of veils) {
    const a = veilAlpha(x, y, v);
    if (a > 0) c = c.map((k, i) => k * (1 - a) + soft[i]! * (1 - v.dim) * a) as Rgb;
  }
  return c;
}

/** `pictureAlpha` over the pane at a quarter of its CSS size: the mask has no edge sharper than
 *  that, so scaling it up loses nothing. */
const MASK_SCALE = 1 / 4;
function mask(alpha: (x: number, y: number) => number, w: number, h: number) {
  const m = document.createElement("canvas");
  m.width = Math.ceil(w * MASK_SCALE);
  m.height = Math.ceil(h * MASK_SCALE);
  const g = m.getContext("2d")!;
  const data = g.createImageData(m.width, m.height);
  for (let j = 0; j < m.height; j++) {
    for (let i = 0; i < m.width; i++) {
      data.data[(j * m.width + i) * 4 + 3] = 255 * alpha((i + 0.5) / MASK_SCALE, (j + 0.5) / MASK_SCALE);
    }
  }
  g.putImageData(data, 0, 0);
  return m;
}

/** A run of text the picture could sit behind. Runs that share a `group` (the greeting's words) are
 *  lowered together, under one box, so the picture thins evenly behind the whole line. `flip` is the
 *  ink the run may take instead (the theme's other pole, or near-white for a group name), when the
 *  picture would otherwise have to come down under it, and `flipHalo` what the dark halo that ink
 *  wears takes off the ground beside its letters. `full` is a stronger ink of the run's own pole (the
 *  theme's body ink for a name in its quiet ink). A run that takes a `veil` (the home's group names,
 *  never the greeting) stands, in a light face, on the picture blurred and a shade darker rather than
 *  on the picture lowered toward the ground; in a dark face the veil is not drawn. `halo` is the
 *  halo the run wears as it is judged. */
export type TextRun = { rect: Rect; color: GuardSample["color"]; need: number; group: string; flip?: GuardSample["color"]; flipHalo?: number;
  full?: GuardSample["color"]; veil?: boolean; halo?: number };

export type ColorRender = { screenMs: number; composeMs: number; cached: boolean; opacity: number; hushes: Hush[]; veils: Veil[]; flipped: string[]; full: string[];
  /** Per group, the worst ratio the guard expects its ink to hold and the lightest ground it expects
   *  under it (luminance, before any halo), for a live check to hold against what it measures. */
  reads: Record<string, { ratio: number; lightest: number }> };

const union = (rects: Rect[]): Rect => {
  const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w)), y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** How far a hush reaches past its text before the picture is whole again, in CSS px: wide, so the
 *  greeting sits on a softened picture rather than in a cleared patch. */
export const HUSH_REACH = 160;

/** The picture as it will land under `rect`, one RGBA entry per cell: its colour under the veils,
 *  its alpha the hushes' mask. */
export type Under = (rect: Rect, hushes: Hush[], veils: Veil[]) => Uint8ClampedArray | null;

/**
 * The contrast guard: per group of runs, how far the picture must come down under it for every run
 * to keep its ratio against its worst pixel, and the opacity of the whole canvas if a run still
 * misses with those in.
 *
 * In a light face a group that takes a veil and reads on the bare picture in one of its inks (its
 * own, its `full`, then its other pole) takes that ink and no veil. Otherwise it is never lowered
 * toward the ground while a veil can carry it: under it the picture is blurred and darkened by the
 * least `dim` at which one of its inks holds, in order: its own ink, then its `full` ink, both on
 * the least dim, then its other pole (in its halo, if it wears one) from the least dim up to
 * `VEIL_DIM.max`, or `VEIL_DIM.haloed` in a halo.
 * A name in its halo stays in it at that cap where none holds; only a group without one has the
 * picture lowered under the veil, as far as its own ink needs.
 */
export function guard(runs: TextRun[], under: Under, ground: Rgb): { hushes: Hush[]; veils: Veil[]; opacity: number; flipped: string[]; full: string[];
  reads: ColorRender["reads"] } {
  const sample = (members: TextRun[], hushes: Hush[], veils: Veil[] = []) => members.flatMap((r) => {
    const pixels = under(r.rect, hushes, veils);
    return pixels ? [{ pixels, color: r.color, need: r.need, ...(r.halo ? { halo: r.halo } : {}) }] : [];
  });
  const light = luminance(ground) > 0.5;
  const groups = new Map<string, TextRun[]>();
  for (const r of runs) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  // What each group stands on and in which ink, in the pane's order, which is the order they are drawn in.
  type Pick = { members: TextRun[]; own: TextRun[]; full: TextRun[] | null; rect: Rect; ink: "own" | "full" | "flip"; veil?: Veil; hush?: Hush };
  const picks = new Map<string, Pick>();
  // Every group's hush and veil, with group `g`'s swapped for `swap`.
  const layers = (g?: string, swap: Partial<Pick> = {}) => {
    const hushes: Hush[] = [], veils: Veil[] = [];
    for (const [k, p] of picks) {
      const q = k === g ? { ...p, ...swap } : p;
      if (q.hush) hushes.push(q.hush);
      if (q.veil) veils.push(q.veil);
    }
    return { hushes, veils };
  };
  const holds = (ms: TextRun[], { hushes, veils }: ReturnType<typeof layers>, opacity: number, full: boolean) => sample(ms, hushes, veils)
    .every((s) => worstContrast(s, ground, opacity) >= (full ? s.need + GUARD_SPARE : floorOf(s, ground)));
  for (const [group, members] of groups) {
    const level = safeOpacity(sample(members, []), ground);
    const rect = union(members.map((m) => m.rect));
    const full = members.every((m) => m.full) ? members.map((m) => ({ ...m, color: m.full! })) : null;
    const pick: Pick = { members, own: members, full, rect, ink: "own" };
    picks.set(group, pick);
    if (level >= 1) continue;
    // The other pole is held to the run's full ratio, since on the plain ground it would not read at all.
    const other = members.every((m) => m.flip) ? members.map((m) => ({ ...m, color: m.flip!, halo: m.flipHalo })) : null;
    if (light && members.every((m) => m.veil)) {
      if (full && holds(full, { hushes: [], veils: [] }, 1, false)) {
        Object.assign(pick, { ink: "full", members: full });
        continue;
      }
      if (other && holds(other, { hushes: [], veils: [] }, 1, true)) {
        Object.assign(pick, { ink: "flip", members: other });
        continue;
      }
      const veil = (dim: number): Veil => ({ rect, dim, reach: VEIL_REACH });
      pick.veil = veil(VEIL_DIM.min);
      if (holds(members, { hushes: [], veils: [pick.veil] }, 1, false)) continue;
      if (full && holds(full, { hushes: [], veils: [pick.veil] }, 1, false)) {
        Object.assign(pick, { ink: "full", members: full });
        continue;
      }
      // Darker helps only the light pole, so it is tried a percent at a time from the least.
      const cap = other ? Math.round(capOf(other) * 100) : 0;
      for (let pct = VEIL_DIM.min * 100; other && pct <= cap; pct++) {
        if (!holds(other, { hushes: [], veils: [veil(pct / 100)] }, 1, true)) continue;
        Object.assign(pick, { veil: veil(pct / 100), ink: "flip", members: other });
        break;
      }
      if (pick.ink === "own" && other && capOf(other) === VEIL_DIM.haloed) Object.assign(pick, { veil: veil(cap / 100), ink: "flip", members: other });
      if (pick.ink === "own") pick.hush = { rect, level: safeOpacity(sample(members, [], [pick.veil]), ground), reach: HUSH_REACH };
      continue;
    }
    if (other && sample(other, []).every((s) => worstContrast(s, ground, 1) >= s.need + GUARD_SPARE)) {
      Object.assign(pick, { ink: "flip", members: other });
      continue;
    }
    pick.hush = { rect, level, reach: HUSH_REACH };
  }
  const opacityOf = () => {
    const { hushes, veils } = layers();
    return hushes.length || veils.length ? safeOpacity(sample([...picks.values()].flatMap((p) => p.members), hushes, veils), ground) : 1;
  };
  // Each veiled group was judged alone, but a neighbour's veil and hush reach under it too (a hush
  // lowering the picture toward the ground beside a name in the ground's colour washes it out), so
  // each is judged again with all of them in, until none moves: a flipped name darkens its veil, or
  // past the cap stays there in its halo, or without one gives the flip up; a name in its full ink gives that up where it no longer holds;
  // and a name in its own ink lowers the picture further. A flipped name's veil only darkens, a hush
  // only lowers and an ink only steps back (flip, full, own), so this ends.
  for (let moved = true; moved;) {
    moved = false;
    for (const [group, p] of picks) {
      // A name that read bare takes the least veil once a neighbour's veil or hush stops it reading.
      if (!p.veil && light && p.ink !== "own" && p.members.every((m) => m.veil) && !holds(p.members, layers(), opacityOf(), p.ink === "flip")) {
        p.veil = { rect: p.rect, dim: VEIL_DIM.min, reach: VEIL_REACH };
        moved = true;
      }
      if (!p.veil) continue;
      if (p.ink === "flip") {
        const opacity = opacityOf();
        const at = (dim: number) => holds(p.members, layers(group, { veil: { ...p.veil!, dim } }), opacity, true);
        if (at(p.veil.dim)) continue;
        const cap = Math.round(capOf(p.members) * 100);
        let pct = Math.round(p.veil.dim * 100) + 1;
        while (pct <= cap && !at(pct / 100)) pct++;
        if (pct <= cap) { p.veil = { ...p.veil, dim: pct / 100 }; moved = true; continue; }
        // A name in its halo stays in it at the cap, short of its ratio, rather than stand on a white patch.
        if (capOf(p.members) === VEIL_DIM.haloed) {
          if (Math.round(p.veil.dim * 100) < cap) { p.veil = { ...p.veil, dim: cap / 100 }; moved = true; }
          continue;
        }
        moved = true;
        p.veil = { ...p.veil, dim: VEIL_DIM.min };
        if (p.full && holds(p.full, layers(group, { veil: p.veil }), opacityOf(), false)) {
          Object.assign(p, { ink: "full", members: p.full });
          continue;
        }
        Object.assign(p, { ink: "own", members: p.own });
      } else if (p.ink === "full") {
        if (holds(p.members, layers(group), opacityOf(), false)) continue;
        moved = true;
        Object.assign(p, { ink: "own", members: p.own });
      }
      const { hushes, veils } = layers(group, { hush: undefined });
      const level = safeOpacity(sample(p.members, hushes, veils), ground);
      if (level < (p.hush?.level ?? 1)) { p.hush = { rect: p.rect, level, reach: HUSH_REACH }; moved = true; }
    }
  }
  const inked = (ink: Pick["ink"]) => [...picks].filter(([, p]) => p.ink === ink).map(([g]) => g);
  const opacity = opacityOf();
  const all = layers();
  const reads: ColorRender["reads"] = {};
  for (const [g, p] of picks) {
    const samples = sample(p.members, all.hushes, all.veils);
    let lightest = 0;
    for (const s of samples) {
      for (let i = 0; i < s.pixels.length; i += 4) {
        const a = (s.pixels[i + 3]! / 255) * opacity;
        lightest = Math.max(lightest, luminance([0, 1, 2].map((k) => ground[k]! * (1 - a) + (s.pixels[i + k]! / 255) * a) as Rgb));
      }
    }
    reads[g] = { ratio: +Math.min(...samples.map((s) => worstContrast(s, ground, opacity))).toFixed(2), lightest: +lightest.toFixed(3) };
  }
  return { ...all, opacity, flipped: inked("flip"), full: inked("full"), reads };
}

/**
 * Lays the screened picture onto `canvas` at `w`×`h` device px, down the pane, veiled and hushed under
 * the text. The canvas keeps its last frame until the new one is ready, and a paint that `stale`
 * says was overtaken while the picture was screened leaves it alone. The guard works the veils and
 * hushes out first, from the screened cells, their blur (`blur` CSS px, the prompter's own) and
 * `pictureAlpha`, rather than by reading the canvas back: per group of runs `texts` returns, what
 * must lie under it for every run to keep its ratio against its worst pixel. The canvas's own
 * opacity is the backstop if a run still misses with them in.
 */
export async function paintColorBackdrop(canvas: HTMLCanvasElement, w: number, h: number, printLook: ColorLook, pic: Picture,
  dpr: number, ground: Rgb, blur: number, texts: () => TextRun[], stale: () => boolean, fx: EffectChoice = "dither"): Promise<ColorRender | null> {
  if (!w || !h) return null;
  const look = effectLook(printLook, fx);
  const art = await screened(pic, look, w, h, true, fx, dpr);
  if (stale()) return null;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const start = performance.now();
  const cells = art.bitmap.getContext("2d", { willReadFrequently: true })!;
  const css = look.cell / dpr;
  // The cells blurred, worked out the first time a veil is asked about.
  let soft: CanvasRenderingContext2D | null = null;
  const softCells = () => {
    if (soft) return soft;
    const c = document.createElement("canvas");
    c.width = art.bitmap.width;
    c.height = art.bitmap.height;
    soft = c.getContext("2d", { willReadFrequently: true })!;
    soft.filter = `blur(${blur / css}px)`;
    soft.drawImage(art.bitmap, 0, 0);
    return soft;
  };
  const under: Under = (rect, hushes, veils) => {
    const c0 = Math.max(0, Math.floor(rect.x / css)), r0 = Math.max(0, Math.floor(rect.y / css));
    const c1 = Math.min(art.bitmap.width, Math.ceil((rect.x + rect.w) / css)), r1 = Math.min(art.bitmap.height, Math.ceil((rect.y + rect.h) / css));
    if (c1 <= c0 || r1 <= r0) return null;
    const px = cells.getImageData(c0, r0, c1 - c0, r1 - r0).data;
    const sp = veils.length ? softCells().getImageData(c0, r0, c1 - c0, r1 - r0).data : null;
    for (let j = r0; j < r1; j++) {
      for (let i = c0; i < c1; i++) {
        const k = ((j - r0) * (c1 - c0) + i - c0) * 4;
        const x = (i + 0.5) * css, y = (j + 0.5) * css;
        if (sp) px.set(veiled([px[k]!, px[k + 1]!, px[k + 2]!], [sp[k]!, sp[k + 1]!, sp[k + 2]!], x, y, veils), k);
        px[k + 3] = 255 * pictureAlpha(x, y, hushes);
      }
    }
    return px;
  };
  const { hushes, veils, opacity, flipped, full, reads } = guard(texts(), under, ground);
  const g = canvas.getContext("2d")!;
  g.save();
  g.clearRect(0, 0, w, h);
  g.imageSmoothingEnabled = false;
  g.drawImage(art.bitmap, 0, 0, art.bitmap.width * look.cell, art.bitmap.height * look.cell);
  g.imageSmoothingEnabled = true;
  // Each veil over its words and out to its reach: the blurred cells, darkened by its dim, through its feather.
  for (const v of veils) {
    const x0 = Math.max(0, v.rect.x - v.reach), y0 = Math.max(0, v.rect.y - v.reach);
    const x1 = Math.min(w / dpr, v.rect.x + v.rect.w + v.reach), y1 = Math.min(h / dpr, v.rect.y + v.rect.h + v.reach);
    if (x1 <= x0 || y1 <= y0) continue;
    const layer = document.createElement("canvas");
    layer.width = Math.ceil((x1 - x0) * dpr);
    layer.height = Math.ceil((y1 - y0) * dpr);
    const lg = layer.getContext("2d")!;
    lg.drawImage(softCells().canvas, -x0 * dpr, -y0 * dpr, art.bitmap.width * look.cell, art.bitmap.height * look.cell);
    lg.globalCompositeOperation = "source-atop";
    lg.fillStyle = `rgb(0 0 0 / ${v.dim})`;
    lg.fillRect(0, 0, layer.width, layer.height);
    lg.globalCompositeOperation = "destination-in";
    lg.drawImage(mask((x, y) => veilAlpha(x + x0, y + y0, v), x1 - x0, y1 - y0), 0, 0, layer.width, layer.height);
    g.drawImage(layer, x0 * dpr, y0 * dpr);
  }
  g.globalCompositeOperation = "destination-in";
  g.drawImage(mask((x, y) => pictureAlpha(x, y, hushes), w / dpr, h / dpr), 0, 0, w, h);
  g.restore();
  canvas.style.opacity = String(opacity);
  return { screenMs: art.ms, composeMs: performance.now() - start, cached: art.cached, opacity, hushes, veils, flipped, full, reads };
}
