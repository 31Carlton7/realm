/**
 * The wallpaper treatment of Realm 3.0 (redesigns/wallpaper/effect.js, `treatWallpaper` with
 * `tone: "canvas"`), as one WebGL2 fragment pass: greyscale, levels, a Bayer 4×4 dither on a grid of
 * CSS-px cells, and a single tone between the theme's canvas and its ink, with the canvas's own hue.
 * The constants and the maths are effect.js's, step for step; the tone and the levels are worked out
 * once on the CPU (they depend on the theme and the picture, not on the pixel).
 *
 * The picture is sampled at the centre of each cell and the cell is flat, as effect.js draws a w×h
 * buffer and scales it up with nearest-neighbour. It draws on demand; only a drift redraws on a clock.
 */
import type { EffectChoice } from "@realm/contracts";
import { EFFECT_CODE, EFFECT_GLSL, effectSize } from "./backdrop-effects";
import type { Rgb } from "./hero-backdrop";

/** What `treatWallpaper` is given, less the picture: effect.js's DEFAULTS where the mockup does not set it. */
export type WallLook = {
  /** How far the tone moves from the canvas toward the ink. */
  lift: number;
  contrast: number;
  /** CSS px per dither cell. */
  cell: number;
};

/** The wallpaper behind a session that has begun (13-session-wallpaper.html, THREAD), even to the pane's
 *  bottom edge with no fade (the owner, 12-17). Dark's dots reach 0.2 of the way to the ink, down from
 *  the mockup's 0.24: its bright patches competed with the words (the owner, 12-25: "slightly darker"). */
export const THREAD_LOOK = {
  dark: { lift: 0.2, contrast: 1.8, cell: 1 },
  light: { lift: 0.14, contrast: 1.8, cell: 1 },
} satisfies Record<"dark" | "light", WallLook>;

/** The wallpaper behind a full page (shell.js, paintPageWall): quieter than a session's, and even to its bottom edge. */
export const PAGE_LOOK = {
  dark: { lift: 0.2, contrast: 1.8, cell: 1 },
  light: { lift: 0.12, contrast: 1.8, cell: 1 },
} satisfies Record<"dark" | "light", WallLook>;

/** The dither's density cap: a highlight is still a field of dots with holes, never a flat slab. */
const DENSITY_CAP = 0.8;
/** The drift's loop, in seconds. */
const DRIFT_PERIOD = 24;

const to255 = (c: Rgb): Rgb => c.map((v) => Math.round(v * 255)) as Rgb;
const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const srgb = (v: number) => { v = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; return Math.round(Math.max(0, Math.min(1, v)) * 255); };

function toLab([r, g, b]: Rgb): Rgb {
  r = lin(r); g = lin(g); b = lin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromLab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

const luma = ([r, g, b]: Rgb) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The tones of a wallpaper on a canvas: the canvas, and the farthest a dot reaches (`far`), in 0..255.
 *  The dot is the ink's lightness in the canvas's own hue and chroma, moved `lift` of the way from the
 *  canvas. A light canvas takes its tone from the picture's shadows, a dark one from its highlights. */
export function wallTones(background: Rgb, ink: Rgb, lift: number): { bg: Rgb; far: Rgb; invert: boolean } {
  const bg = to255(background);
  const base = toLab(bg), inkLab = toLab(to255(ink));
  const target = fromLab([inkLab[0], base[1], base[2]]);
  const far = bg.map((v, i) => v + (target[i]! - v) * lift) as Rgb;
  return { bg, far, invert: luma(bg) > 0.5 };
}

/** The picture's 2nd and 98th percentile of luma, 0..255, as bins: where the levels stretch from and to. */
export function wallLevels(pixels: Uint8ClampedArray): [number, number] {
  const hist = new Uint32Array(256);
  const n = pixels.length / 4;
  for (let i = 0; i < n; i++) {
    // effect.js keeps luma in a Float32Array; a bin is where that rounds to.
    const L = Math.fround((0.2126 * pixels[i * 4]! + 0.7152 * pixels[i * 4 + 1]! + 0.0722 * pixels[i * 4 + 2]!) / 255);
    hist[Math.min(255, (L * 255) | 0)]!++;
  }
  const pct = (p: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]!; if (acc >= n * p) return i; }
    return 255;
  };
  const lo = pct(0.02);
  return [lo, Math.max(lo + 1, pct(0.98))];
}

const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

export const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_img;
uniform vec2 u_res, u_origin, u_grid, u_imgSize;
uniform float u_time, u_lo, u_hi, u_contrast, u_invert, u_density, u_period;
uniform vec3 u_bg, u_far;
uniform int u_fx;
uniform float u_fxSize, u_fxReach, u_fxDpr;
out vec4 o;
const float BAYER4[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);

// The picture at a device px of the box, laid as the dither below samples it (in grid units).
vec3 pic(vec2 f) {
  vec2 at = f * u_grid / u_res;
  float turn = u_time / u_period * 6.28318530718;
  float breathe = u_time > 0.0 ? 1.02 + 0.02 * sin(turn) : 1.0;
  float scale = max(u_grid.x / u_imgSize.x, u_grid.y / u_imgSize.y) * breathe;
  vec2 pan = u_time > 0.0 ? vec2(sin(turn + 1.0) * u_grid.x * 0.006, cos(turn) * u_grid.y * 0.004) : vec2(0.0);
  return texture(u_img, (at - (u_grid - u_imgSize * scale) * 0.5 - pan) / (u_imgSize * scale)).rgb;
}
${EFFECT_GLSL}

// An effect other than the dither, in the same two tones: the tone a dither cell would have, laid by
// the effect (a halftone dot as large as the tone, a pixel's or a rib's tone, the smoke's) and never
// past the dither's own density.
vec4 effected(vec2 frag) {
  float L = dot(fxColor(u_fx, frag, u_fxSize, u_fxReach), vec3(0.2126, 0.7152, 0.0722));
  float v = clamp((L * 255.0 - u_lo) / (u_hi - u_lo), 0.0, 1.0);
  v = v < 0.5 ? 0.5 * pow(2.0 * v, u_contrast) : 1.0 - 0.5 * pow(2.0 * (1.0 - v), u_contrast);
  if (u_invert > 0.5) v = 1.0 - v;
  float on = min(v, u_density);
  if (u_fx == 1) on = fxDot(frag, u_fxSize, on);
  if (u_fx == 4) on *= 1.0 - fxRibShade(frag, u_fxSize, u_fxDpr);
  return vec4((u_bg + (u_far - u_bg) * on) / 255.0, 1.0);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x - u_origin.x, u_res.y - (gl_FragCoord.y - u_origin.y));
  if (u_fx > 0) { o = effected(frag); return; }
  vec2 cell = floor(frag * u_grid / u_res);
  vec2 at = cell + 0.5;
  // effect.js sampleLuma: cover-fit into the grid, a 2 % breathing zoom and a few cells of pan.
  float turn = u_time / u_period * 6.28318530718;
  float breathe = u_time > 0.0 ? 1.02 + 0.02 * sin(turn) : 1.0;
  float scale = max(u_grid.x / u_imgSize.x, u_grid.y / u_imgSize.y) * breathe;
  vec2 pan = u_time > 0.0 ? vec2(sin(turn + 1.0) * u_grid.x * 0.006, cos(turn) * u_grid.y * 0.004) : vec2(0.0);
  vec2 uv = (at - (u_grid - u_imgSize * scale) * 0.5 - pan) / (u_imgSize * scale);
  float L = dot(texture(u_img, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  // levels: the 2nd to 98th percentile to 0..1, then a contrast curve round the middle.
  float v = clamp((L * 255.0 - u_lo) / (u_hi - u_lo), 0.0, 1.0);
  v = v < 0.5 ? 0.5 * pow(2.0 * v, u_contrast) : 1.0 - 0.5 * pow(2.0 * (1.0 - v), u_contrast);
  if (u_invert > 0.5) v = 1.0 - v;
  int k = int(mod(cell.y, 4.0)) * 4 + int(mod(cell.x, 4.0));
  float on = min(v, u_density) > (BAYER4[k] + 0.5) / 16.0 ? 1.0 : 0.0;
  o = vec4((u_bg + (u_far - u_bg) * on) / 255.0, 1.0);
}`;

/** Where the picture sits in a w×h box, as the shader lays it: the cover-fit at time 0. */
export function wallSample(image: CanvasImageSource & { naturalWidth?: number; width?: number; naturalHeight?: number; height?: number }, w: number, h: number): Uint8ClampedArray {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const iw = image.naturalWidth || image.width || 1, ih = image.naturalHeight || image.height || 1;
  const scale = Math.max(w / iw, h / ih);
  g.imageSmoothingQuality = "high";
  g.drawImage(image, (w - iw * scale) / 2, (h - ih * scale) / 2, iw * scale, ih * scale);
  return g.getImageData(0, 0, w, h).data;
}

export class WallRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private tex: WebGLTexture;
  private imgSize: [number, number] = [1, 1];
  private loc = new Map<string, WebGLUniformLocation | null>();
  ready = false;

  constructor(private canvas: HTMLCanvasElement) {
    if (typeof WebGL2RenderingContext === "undefined") throw new Error("webgl2 unavailable");
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("webgl2 unavailable");
    this.gl = gl;
    const shader = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, "a_pos");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    this.prog = prog;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
  }

  /** A picture decoded: mipmapped, so a large one minifies as a smoothed canvas draw does. */
  use(img: HTMLImageElement) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.imgSize = [img.naturalWidth, img.naturalHeight];
    this.ready = true;
  }

  private u(name: string) {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.prog, name));
    return this.loc.get(name) ?? null;
  }

  /** One frame in the canvas's bottom-right `size` (the whole canvas by default). `dpr` maps the look's CSS cell
   *  onto it; `time` is seconds of drift, 0 for still. `fx` is the effect chosen, Dither by default. */
  draw(look: WallLook, tones: ReturnType<typeof wallTones>, levels: [number, number], dpr: number, time: number,
    size: { w: number; h: number } = { w: this.canvas.width, h: this.canvas.height }, fx: EffectChoice = "dither") {
    if (!this.ready) return;
    const gl = this.gl;
    const { w: W, h: H } = size;
    const step = Math.max(1, look.cell * dpr);
    gl.viewport(this.canvas.width - W, 0, W, H);
    gl.uniform2f(this.u("u_res"), W, H);
    gl.uniform2f(this.u("u_origin"), this.canvas.width - W, 0);
    gl.uniform2f(this.u("u_grid"), Math.max(1, Math.round(W / step)), Math.max(1, Math.round(H / step)));
    gl.uniform2f(this.u("u_imgSize"), this.imgSize[0], this.imgSize[1]);
    gl.uniform1f(this.u("u_time"), time);
    gl.uniform1f(this.u("u_period"), DRIFT_PERIOD);
    gl.uniform1f(this.u("u_lo"), levels[0]);
    gl.uniform1f(this.u("u_hi"), levels[1]);
    gl.uniform1f(this.u("u_contrast"), look.contrast);
    gl.uniform1f(this.u("u_invert"), tones.invert ? 1 : 0);
    gl.uniform1f(this.u("u_density"), DENSITY_CAP);
    gl.uniform3fv(this.u("u_bg"), tones.bg);
    gl.uniform3fv(this.u("u_far"), tones.far);
    const fxSize = effectSize(fx, dpr);
    gl.uniform1i(this.u("u_fx"), EFFECT_CODE[fx]);
    gl.uniform1f(this.u("u_fxSize"), fxSize.size);
    gl.uniform1f(this.u("u_fxReach"), fxSize.reach);
    gl.uniform1f(this.u("u_fxDpr"), dpr);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Waits for the GPU by reading a pixel back: for measuring a frame's cost only. */
  sync() { this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4)); }

  destroy() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
