/**
 * The effects a background can be printed through besides its dither (Settings ▸ Appearance ▸ Effect):
 * halftone dots, large pixel cells, smoke and ribbed glass. Each only moves, averages or samples the
 * picture's own colours, so it adds no hue, tint or glow. A halftone's gaps and a rib's edge are the
 * colour already there a step darker, as the dither's cells are, never another colour of the picture.
 *
 * The colour-kept print runs here on the CPU, once per picture, size and effect, and the contrast
 * guard runs over its result as it does over the dither. The two-tone prints (the empty session's
 * shader and the wallpaper behind chats and pages) run the same maths in GLSL (`EFFECT_GLSL`), mapped
 * onto the theme's tones there.
 */
import type { EffectChoice } from "@realm/contracts";

/** The effects that replace the dither. */
export type Effect = Exclude<EffectChoice, "dither">;

/** Each effect's size in CSS px, so it looks the same at 1x and 2x and in a narrow pane: the halftone
 *  screen's pitch, a pixel's side, the smoke's billow and its reach, and a rib's width. */
export const EFFECT_SIZE = { halftone: 7, pixel: 20, smoke: 220, smokeReach: 48, rib: 36 } as const;

/** How much darker a halftone's gap is than the colour round it. */
export const HALFTONE_DEPTH = 0.34;
/** How many rib widths of the picture each rib shows, squeezed sideways. */
export const RIB_SPREAD = 2.4;
/** How much darker a rib grows toward its right edge, and the fine line between ribs. */
export const RIB_SHADE = 0.14;
export const RIB_LINE = 0.24;
/** The same two in a two-tone print, as a share of the way between its tones. */
const TONE_RIB_SHADE = 0.3;
const TONE_RIB_LINE = 0.45;

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** A seeded hash of a lattice point to 0..1, so smoke is the same every time it is drawn. */
function hash(x: number, y: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + 1013) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xffffff) / 16777216;
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  const top = a + (b - a) * ux;
  return top + (c + (d - c) * ux - top) * uy;
}

/** Four octaves of noise, 0..1. */
export function fbm(x: number, y: number): number {
  let sum = 0, amp = 0.5;
  for (let i = 0; i < 4; i++) {
    sum += amp * noise(x, y);
    x = x * 2 + 17.3;
    y = y * 2 + 5.1;
    amp *= 0.5;
  }
  return sum / 0.9375;
}

/** Where smoke takes the pixel at (x, y) from, in device px: the noise warped by itself, so edges
 *  billow rather than wave. */
export function smokeShift(x: number, y: number, dpr: number): [number, number] {
  const s = EFFECT_SIZE.smoke * dpr, reach = EFFECT_SIZE.smokeReach * dpr;
  const px = x / s, py = y / s;
  const qx = fbm(px, py), qy = fbm(px + 5.2, py + 1.3);
  const rx = fbm(px + 4 * qx + 1.7, py + 4 * qy + 9.2), ry = fbm(px + 4 * qx + 8.3, py + 4 * qy + 2.8);
  return [(rx - 0.5) * 2 * reach, (ry - 0.5) * 2 * reach];
}

/**
 * `src` (RGBA, `w`×`h` device px, the picture already cover-fit) printed through `effect`, as a new
 * buffer. Alpha is kept.
 */
export function applyEffect(src: Uint8ClampedArray, w: number, h: number, effect: Effect, dpr: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  const at = (x: number, y: number) => (Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))) * 4;
  const darker = (o: number, i: number, k: number) => {
    for (let c = 0; c < 3; c++) out[o + c] = src[i + c]! * (1 - k);
  };

  if (effect === "pixel") {
    const p = Math.max(1, Math.round(EFFECT_SIZE.pixel * dpr));
    for (let y0 = 0; y0 < h; y0 += p) {
      for (let x0 = 0; x0 < w; x0 += p) {
        const x1 = Math.min(w, x0 + p), y1 = Math.min(h, y0 + p);
        let r = 0, g = 0, b = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; r += src[i]!; g += src[i + 1]!; b += src[i + 2]!; }
        const n = (x1 - x0) * (y1 - y0);
        r /= n; g /= n; b /= n;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; out[i] = r; out[i + 1] = g; out[i + 2] = b; }
      }
    }
    return out;
  }

  if (effect === "halftone") {
    // A screen turned 45°: each cell's colour is the picture at its centre, its dot that colour and
    // as large as the colour is bright, its gap the same colour darker.
    const p = EFFECT_SIZE.halftone * dpr, S = Math.SQRT1_2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x + y) * S, v = (y - x) * S;
        const cu = (Math.floor(u / p) + 0.5) * p, cv = (Math.floor(v / p) + 0.5) * p;
        const i = at((cu - cv) * S, (cu + cv) * S);
        const l = luma(src[i]!, src[i + 1]!, src[i + 2]!) / 255;
        const r = p * Math.sqrt((0.4 + 0.6 * l) / Math.PI);
        const on = Math.min(1, Math.max(0, r - Math.hypot(u - cu, v - cv) + 0.5));
        darker((y * w + x) * 4, i, HALFTONE_DEPTH * (1 - on));
      }
    }
    return out;
  }

  if (effect === "ribbed") {
    const r = EFFECT_SIZE.rib * dpr;
    for (let x = 0; x < w; x++) {
      const rib = Math.floor(x / r), t = x / r - rib;
      const from = (rib + 0.5) * r + (t - 0.5) * r * RIB_SPREAD;
      const e = Math.min(1, Math.max(0, (t - 0.8) / 0.2));
      const k = (1 - t) * r < dpr ? RIB_LINE : e * e * (3 - 2 * e) * RIB_SHADE;
      for (let y = 0; y < h; y++) darker((y * w + x) * 4, at(from, y), k);
    }
    return out;
  }

  // Smoke: the shift worked out every few px and eased between, taken from the picture softened on
  // the same coarse grid. Both are smooth over many px, so the grid loses nothing.
  const step = Math.max(4, 2 * Math.round(2 * dpr)), gw = Math.ceil(w / step) + 1, gh = Math.ceil(h / step) + 1;
  const fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const [dx, dy] = smokeShift(i * step, j * step, dpr);
      fx[j * gw + i] = dx;
      fy[j * gw + i] = dy;
    }
  }
  const soft = softened(src, w, h, step, gw, gh);
  const ease = (f: Float32Array, k: number, tx: number, ty: number) =>
    (f[k]! * (1 - tx) + f[k + 1]! * tx) * (1 - ty) + (f[k + gw]! * (1 - tx) + f[k + gw + 1]! * tx) * ty;
  for (let y = 0; y < h; y++) {
    const gy = y / step, j = Math.floor(gy), ty = gy - j;
    for (let x = 0; x < w; x++) {
      const gx = x / step, i = Math.floor(gx), tx = gx - i, k = j * gw + i;
      const sx = Math.min(gw - 1.001, Math.max(0, (x + ease(fx, k, tx, ty)) / step));
      const sy = Math.min(gh - 1.001, Math.max(0, (y + ease(fy, k, tx, ty)) / step));
      const si = Math.floor(sx), sj = Math.floor(sy), sk = sj * gw + si, o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = ease(soft[c]!, sk, sx - si, sy - sj);
    }
  }
  return out;
}

/** The picture averaged round each point of a `gw`×`gh` grid of `step` px, then eased over its
 *  neighbours twice: three channels, soft over about ten CSS px. */
function softened(src: Uint8ClampedArray, w: number, h: number, step: number, gw: number, gh: number): Float32Array[] {
  const half = step >> 1;
  return [0, 1, 2].map((c) => {
    let f = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        let sum = 0;
        for (let v = -half; v < half; v += 2) {
          const row = Math.min(h - 1, Math.max(0, j * step + v)) * w;
          for (let u = -half; u < half; u += 2) sum += src[(row + Math.min(w - 1, Math.max(0, i * step + u))) * 4 + c]!;
        }
        f[j * gw + i] = sum / (step / 2) ** 2;
      }
    }
    for (const [di, dj] of [[1, 0], [0, 1], [1, 0], [0, 1]] as const) {
      const g = new Float32Array(f.length);
      for (let j = 0; j < gh; j++) {
        for (let i = 0; i < gw; i++) {
          const before = Math.max(0, j - dj) * gw + Math.max(0, i - di), after = Math.min(gh - 1, j + dj) * gw + Math.min(gw - 1, i + di);
          g[j * gw + i] = (f[before]! + 2 * f[j * gw + i]! + f[after]!) / 4;
        }
      }
      f = g;
    }
    return f;
  });
}

/** Which effect a shader runs, by number: 0 is the shader's own print. */
export const EFFECT_CODE: Record<EffectChoice, number> = { dither: 0, halftone: 1, pixel: 2, smoke: 3, ribbed: 4 };

/**
 * The same effects for a shader that declares `vec3 pic(vec2 frag)` (the picture at a device-px
 * position, top-left origin) before this. `fxColor` is the picture under the effect at `frag`;
 * `fxDot` is a halftone dot's coverage, given the share of its cell (0..1) it covers. `size` is the effect's
 * size in device px, `reach` the smoke's.
 */
export const EFFECT_GLSL = `
float fxHash(vec2 p) {
  uint n = uint(int(p.x)) * 374761393u + uint(int(p.y)) * 668265263u + 1013u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return float((n ^ (n >> 16u)) & 0xffffffu) / 16777216.0;
}
float fxNoise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = fxHash(i), b = fxHash(i + vec2(1, 0)), c = fxHash(i + vec2(0, 1)), d = fxHash(i + vec2(1, 1));
  float top = a + (b - a) * u.x;
  return top + (c + (d - c) * u.x - top) * u.y;
}
float fxFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * fxNoise(p); p = p * 2.0 + vec2(17.3, 5.1); a *= 0.5; }
  return s / 0.9375;
}
const mat2 FX_TURN = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678);
vec2 fxCell(vec2 frag, float size) {
  vec2 u = FX_TURN * frag;
  return transpose(FX_TURN) * ((floor(u / size) + 0.5) * size);
}
// No dot below the dither's first step (1/32): where it leaves the ground clean, so does the halftone.
float fxDot(vec2 frag, float size, float area) {
  if (area < 1.0 / 32.0) return 0.0;
  vec2 u = FX_TURN * frag;
  vec2 c = (floor(u / size) + 0.5) * size;
  float r = size * sqrt(area / 3.14159265);
  return clamp(r - length(u - c) + 0.5, 0.0, 1.0);
}
vec3 fxColor(int fx, vec2 frag, float size, float reach) {
  if (fx == 1) return pic(fxCell(frag, size));
  if (fx == 2) {
    vec2 o = floor(frag / size) * size;
    vec3 sum = vec3(0.0);
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) sum += pic(o + (vec2(i, j) + 0.5) * size / 4.0);
    return sum / 16.0;
  }
  if (fx == 3) {
    vec2 p = frag / size;
    vec2 q = vec2(fxFbm(p), fxFbm(p + vec2(5.2, 1.3)));
    vec2 r = vec2(fxFbm(p + 4.0 * q + vec2(1.7, 9.2)), fxFbm(p + 4.0 * q + vec2(8.3, 2.8)));
    vec2 s = frag + (r - 0.5) * 2.0 * reach;
    vec3 sum = vec3(0.0);
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      sum += pic(s + vec2(i, j) * reach * 0.07) * float((3 - abs(i)) * (3 - abs(j)));
    }
    return sum / 81.0;
  }
  float rib = floor(frag.x / size), t = frag.x / size - rib;
  return pic(vec2((rib + 0.5) * size + (t - 0.5) * size * ${RIB_SPREAD.toFixed(2)}, frag.y));
}
// How far a rib's pixel goes toward the darker tone: its shade toward the right edge, and the line.
float fxRibShade(vec2 frag, float size, float dpr) {
  float t = fract(frag.x / size);
  if ((1.0 - t) * size < dpr) return ${TONE_RIB_LINE.toFixed(2)};
  float e = clamp((t - 0.8) / 0.2, 0.0, 1.0);
  return e * e * (3.0 - 2.0 * e) * ${TONE_RIB_SHADE.toFixed(2)};
}
`;

/** An effect's size uniform in device px: the halftone's pitch, a pixel's side, the smoke's billow,
 *  a rib's width. */
export function effectSize(effect: EffectChoice, dpr: number): { size: number; reach: number } {
  const css = effect === "halftone" ? EFFECT_SIZE.halftone : effect === "pixel" ? EFFECT_SIZE.pixel : effect === "smoke" ? EFFECT_SIZE.smoke : EFFECT_SIZE.rib;
  return { size: Math.max(1, effect === "pixel" ? Math.round(css * dpr) : css * dpr), reach: EFFECT_SIZE.smokeReach * dpr };
}
