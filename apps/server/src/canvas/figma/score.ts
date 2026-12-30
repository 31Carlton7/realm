import type { Rgba } from "./png";
import type { FigmaNode } from "./types";

/*
 * How close our drawing of a component is to Figma's own picture of it, by spike X5's four-part rule.
 * It stays Editable only if all four hold; otherwise it comes in as Figma's picture. Fitted on X5's
 * 42 marked renders.
 */

/** The largest patch of differing pixels outside text, in CSS px². A corner radius 6 px off is 6.2. */
export const OTHER_REGION_MAX = 5;
/** The largest patch of differing pixels inside text, in CSS px². A paragraph that rewraps is 40. */
export const TEXT_REGION_MAX = 20;
/** How much darker or lighter any text box may be, in percent of Figma's ink. 300 more weight is 16 or more. */
export const INK_CHANGE_MAX = 12;
/** How far any text box may sit from Figma's, in CSS px. */
export const TEXT_OFFSET_MAX = 1;

/** How far two channels may be apart, of 255, and still be the same colour. */
const SAME_COLOUR = 40;
/** Device pixels an edge may move and still match: forgives anti-aliasing, not a 1 CSS px move at scale 2. */
const SHIFT = 1;
/** Device pixels searched each way for where a text box sits. */
const TEXT_SEARCH = 8;
/** Device pixels added round a text box, for ascenders and anti-aliasing. */
const TEXT_PAD = 4;
/** Ink below this, in grey levels summed over a box, is too little text to weigh. */
const INK_FLOOR = 255 * 8;

const VECTOR_TYPES = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "LINE", "REGULAR_POLYGON"]);

/** A text box in CSS px from the picture's top left: Figma's render bounds, not the node's box. */
export type TextBox = { node: string; text: string; x: number; y: number; width: number; height: number };

export type Score = {
  kind: "editable" | "picture";
  /** Largest differing patch outside text, CSS px². Null when the pictures could not be compared. */
  other: number | null;
  /** Largest differing patch inside text, CSS px². */
  text: number | null;
  /** The text box whose ink changed most, in percent. */
  ink: number | null;
  /** The text box that sits furthest from Figma's, in CSS px. */
  offset: number | null;
  why: string;
};

/**
 * The text a picture of `root` holds as live text, boxed from the root's render bounds. Hidden nodes,
 * vectors, and whatever came in as a picture island (`islands`, by node id: text in a font Realm
 * cannot draw is one) hold none.
 */
export function textBoxesOf(root: FigmaNode, islands: ReadonlySet<string> = new Set()): TextBox[] {
  const origin = root.absoluteRenderBounds ?? root.absoluteBoundingBox;
  if (!origin) return [];
  const out: TextBox[] = [];
  const walk = (n: FigmaNode) => {
    if (n.visible === false || islands.has(n.id) || VECTOR_TYPES.has(n.type)) return;
    if (n.type === "TEXT") {
      const b = n.absoluteBoundingBox;
      if (b) out.push({ node: n.id, text: (n.characters ?? "").slice(0, 20), x: b.x - origin.x, y: b.y - origin.y, width: b.width, height: b.height });
      return;
    }
    for (const c of n.children ?? []) walk(c);
  };
  walk(root);
  return out;
}

/** A picture laid on white, as RGB and as each pixel's three channels summed (a grey level, times three). */
type Flat = { width: number; height: number; rgb: Uint8Array; grey: Uint16Array };

function onWhite(p: Rgba): Flat {
  const n = p.width * p.height;
  const rgb = new Uint8Array(n * 3);
  const grey = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const a = p.data[i * 4 + 3]!;
    let s = 0;
    for (let k = 0; k < 3; k++) {
      const v = a === 255 ? p.data[i * 4 + k]! : Math.round((p.data[i * 4 + k]! * a + 255 * (255 - a)) / 255);
      rgb[i * 3 + k] = v;
      s += v;
    }
    grey[i] = s;
  }
  return { width: p.width, height: p.height, rgb, grey };
}

/** Marks in `diff` every pixel of `a` with no pixel of `b` within SHIFT device px of the same colour. */
function markUnmatched(a: Flat, b: Flat, diff: Uint8Array): void {
  const { width: w, height: h } = a;
  const same = (i: number, j: number) =>
    Math.abs(a.rgb[i]! - b.rgb[j]!) <= SAME_COLOUR && Math.abs(a.rgb[i + 1]! - b.rgb[j + 1]!) <= SAME_COLOUR && Math.abs(a.rgb[i + 2]! - b.rgb[j + 2]!) <= SAME_COLOUR;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (diff[p] || same(p * 3, p * 3)) continue;
      let found = false;
      for (let dy = -SHIFT; dy <= SHIFT && !found; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -SHIFT; dx <= SHIFT; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          if (same(p * 3, (yy * w + xx) * 3)) { found = true; break; }
        }
      }
      if (!found) diff[p] = 1;
    }
  }
}

/** Pixels in the largest 8-connected patch of `diff` whose `mask` equals `inside`. */
function largestPatch(diff: Uint8Array, mask: Uint8Array, inside: number, w: number, h: number): number {
  const seen = new Uint8Array(diff.length);
  const stack = new Int32Array(diff.length);
  let best = 0;
  for (let start = 0; start < diff.length; start++) {
    if (!diff[start] || seen[start] || mask[start] !== inside) continue;
    let top = 0, count = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const p = stack[--top]!;
      count++;
      const x = p % w, y = (p - x) / w;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const q = yy * w + xx;
          if (diff[q] && !seen[q] && mask[q] === inside) { seen[q] = 1; stack[top++] = q; }
        }
      }
    }
    if (count > best) best = count;
  }
  return best;
}

/** Where our text box sits against Figma's, in device px: the shift that best lines up their ink. Null with too little ink to tell. */
function textShift(f: Flat, o: Flat, x0: number, y0: number, x1: number, y1: number): [number, number] | null {
  const m = TEXT_SEARCH, w = f.width;
  x0 = Math.max(x0, m); y0 = Math.max(y0, m); x1 = Math.min(x1, w - m); y1 = Math.min(y1, f.height - m);
  if (x1 <= x0 || y1 <= y0) return null;
  let ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink += 765 - f.grey[y * w + x]!;
  if (ink < 255 * 4 * 3) return null;
  let best = Infinity, at: [number, number] = [0, 0];
  for (let dy = -m; dy <= m; dy++) {
    for (let dx = -m; dx <= m; dx++) {
      let e = 0;
      for (let y = y0; y < y1 && e < best; y++) {
        const fr = y * w, or = (y + dy) * w + dx;
        for (let x = x0; x < x1; x++) e += Math.abs(f.grey[fr + x]! - o.grey[or + x]!);
      }
      if (e < best) { best = e; at = [dx, dy]; }
    }
  }
  return at;
}

/**
 * How much ink a text box holds, on whichever side of its background the text sits: grey levels
 * below the median for dark text on a light ground, or above it for light text on a dark ground.
 * `side` is picked from Figma's box and reused on ours so both are weighed the same way.
 */
function inkOf(p: Flat, x0: number, y0: number, x1: number, y1: number, side?: "dark" | "light"): { ink: number; side: "dark" | "light" } {
  const values: number[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) values.push(p.grey[y * p.width + x]!);
  if (!values.length) return { ink: 0, side: side ?? "dark" };
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  const median = values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  let dark = 0, light = 0;
  for (const v of values) {
    if (v < median) dark += median - v;
    else if (v > median) light += v - median;
  }
  const picked = side ?? (light > dark ? "light" : "dark");
  return { ink: picked === "light" ? light : dark, side: picked };
}

/** `v` to `places` decimals, an exact half to the even neighbour, as X5's Python rounded. */
function fixed(v: number, places: number): number {
  const k = 10 ** places, n = v * k, down = Math.floor(n);
  const r = n - down === 0.5 ? (down % 2 ? down + 1 : down) : Math.round(n);
  return r / k;
}
const quote = (s: string) => `“${s.trim() || "…"}”`;

/**
 * Our picture of a component against Figma's, both at `scale` device px a CSS px and the same size,
 * with the text boxes `textBoxesOf` gives. A picture of another size is a Picture, with its reason.
 */
export function scorePictures(ours: Rgba, figma: Rgba, o: { scale: number; texts: readonly TextBox[] }): Score {
  if (ours.width !== figma.width || ours.height !== figma.height) {
    return {
      kind: "picture", other: null, text: null, ink: null, offset: null,
      why: `Our picture is ${ours.width} × ${ours.height} and Figma's is ${figma.width} × ${figma.height}.`,
    };
  }
  const { width: w, height: h } = figma;
  const scale = o.scale;
  const f = onWhite(figma), u = onWhite(ours);
  const diff = new Uint8Array(w * h);
  markUnmatched(f, u, diff);
  markUnmatched(u, f, diff);

  const textMask = new Uint8Array(w * h);
  let worstInk: { change: number; ratio: number; text: string } | null = null;
  let worstShift: { px: number; text: string } | null = null;
  for (const t of o.texts) {
    const x0 = Math.trunc(t.x * scale) - TEXT_PAD, y0 = Math.trunc(t.y * scale) - TEXT_PAD;
    const x1 = Math.trunc((t.x + t.width) * scale) + TEXT_PAD, y1 = Math.trunc((t.y + t.height) * scale) + TEXT_PAD;
    const cx0 = Math.max(x0, 0), cy0 = Math.max(y0, 0), cx1 = Math.min(x1, w), cy1 = Math.min(y1, h);
    for (let y = cy0; y < cy1; y++) textMask.fill(1, y * w + cx0, y * w + Math.max(cx0, cx1));
    const fi = inkOf(f, cx0, cy0, cx1, cy1);
    if (fi.ink > INK_FLOOR * 3) {
      const ratio = fixed(inkOf(u, cx0, cy0, cx1, cy1, fi.side).ink / fi.ink, 3);
      const change = Math.abs(ratio - 1) * 100;
      if (!worstInk || change > worstInk.change) worstInk = { change, ratio, text: t.text };
    }
    const shift = textShift(f, u, x0, y0, x1, y1);
    if (shift) {
      const px = Math.hypot(shift[0] / scale, shift[1] / scale);
      if (!worstShift || px > worstShift.px) worstShift = { px, text: t.text };
    }
  }

  const other = fixed(largestPatch(diff, textMask, 0, w, h) / scale ** 2, 1);
  const text = fixed(largestPatch(diff, textMask, 1, w, h) / scale ** 2, 1);
  const ink = worstInk ? fixed(worstInk.change, 1) : 0;
  const offset = worstShift ? fixed(worstShift.px, 2) : 0;

  const misses: string[] = [];
  if (other > OTHER_REGION_MAX) misses.push(`a shape differs over ${other} px² (${OTHER_REGION_MAX} allowed)`);
  if (text > TEXT_REGION_MAX) misses.push(`text differs over ${text} px² (${TEXT_REGION_MAX} allowed)`);
  if (ink > INK_CHANGE_MAX && worstInk) misses.push(`${quote(worstInk.text)} is ${ink}% ${worstInk.ratio > 1 ? "heavier" : "lighter"} (${INK_CHANGE_MAX}% allowed)`);
  if (offset > TEXT_OFFSET_MAX && worstShift) misses.push(`${quote(worstShift.text)} sits ${offset} px off (${TEXT_OFFSET_MAX} px allowed)`);
  const why = misses.length
    ? `It does not look like Figma's: ${misses.join("; ")}.`
    : "It looks like Figma's.";
  return { kind: misses.length ? "picture" : "editable", other, text, ink, offset, why };
}
