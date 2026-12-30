/**
 * The opening's timeline (first-launch-1-opening): what the layer draws at `t` ms, as a pure function
 * of `t`, the stage and the grains. Real playback feeds it the clock; the clip steps it by hand, which
 * is what keeps a recording smooth on a slow runner.
 *
 * One object, never cut: the same grains are the rise, the mark and the burst, and the burst ends as
 * the wall in the window's rectangle. Slow, then a snap.
 */

/** When each part starts, in ms. */
export const OPENING = {
  /** The screen dims behind the layer. */
  dim: 0,
  /** Grains lift from the bottom edge. */
  rise: 600,
  /** They gather into the mark. */
  gather: 2200,
  /** The mark has held its beat; the burst may start once Realm is ready. */
  hold: 4000,
  /** The wall fills the window, and the layer hands over to it. */
  burst: 4500,
  /** The line settles out of the grain, in the window. */
  line: 4700,
  /** The line has settled. */
  settled: 5900,
  /** Get started waits. */
  button: 6100,
} as const;

const DIM_MS = OPENING.rise - OPENING.dim;
const BURST_MS = OPENING.burst - OPENING.hold;
/** How far the wall's edge runs behind the grains that carry it, ms: past the most any grain lags. */
const EDGE_LAG_MS = 45;
/** How dark the dim gets. Black in both faces, as house lights going down. */
export const DIM_ALPHA = 0.72;
/** Reduce Motion: the dim, then the wall fading in, and nothing travels. */
export const STILL_FADE_MS = 600;

export type Rgb = [number, number, number];
export type Rect = { x: number; y: number; w: number; h: number };

/** The mark's cells on the wall's grid, from `mark.svg` (mark-cells.ts): x, y pairs in cells from the
 *  mark's top-left, and each cell's plane, 0 the top, 1 the left wall, 2 the right wall. */
export type MarkCells = { xy: Int16Array; plane: Uint8Array; w: number; h: number };

export type Stage = {
  /** The layer's size, CSS px. */
  screen: { w: number; h: number };
  /** CSS px per dither cell, the wall's own (THREAD_LOOK). */
  cell: number;
  /** The real window's rectangle in the layer, CSS px, once it is known. */
  window: Rect | null;
  mark: MarkCells;
  seed: number;
};

/** The colours a frame is drawn in, 0..1. `far` is the wall's dot tone, where a grain ends. */
export type Tones = { accent: Rgb; planes: [Rgb, Rgb, Rgb]; far: Rgb };

/** The three planes of the mark as `mark.svg` draws them. */
export const MARK_PLANES: [Rgb, Rgb, Rgb] = [
  [0x9c / 255, 0xc1 / 255, 0xff / 255],
  [0x4f / 255, 0x8c / 255, 0xf5 / 255],
  [0x24 / 255, 0x57 / 255, 0xc4 / 255],
];

/** Floats per grain in `Frame.data`: x, y (CSS px, the cell's top-left), r, g, b, a (premultiplied). */
export const STRIDE = 6;

export type Frame = {
  t: number;
  /** The dim's alpha over the desktop. */
  dim: number;
  /** How far the wall has grown from the mark's centre to the window's edges: 0 is none, 1 the whole window. */
  reveal: number;
  /** The wall's opacity (Reduce Motion fades it rather than revealing it). */
  wall: number;
  /** Grains drawn this frame, and their floats. */
  count: number;
  data: Float32Array;
  /** The mark's centre, CSS px, which the reveal grows from. */
  cx: number;
  cy: number;
};

/** Each grain's fixed course, worked out once per stage, so a frame allocates nothing. */
export type Grains = {
  n: number;
  /** Start below the bottom edge, the cloud it lifts through, the mark cell it lands on. */
  sx: Float32Array; sy: Float32Array; kx: Float32Array; ky: Float32Array; tx: Float32Array; ty: Float32Array;
  /** When it leaves and lands, ms. */
  t0: Float32Array; t1: Float32Array;
  /** Where the burst throws it: a point on the window's edge, along the ray from the mark's centre. */
  ex: Float32Array; ey: Float32Array;
  /** The burst's small lag by distance from the centre, ms, and a phase for the hold's shimmer. */
  lag: Float32Array; phase: Float32Array;
  plane: Uint8Array;
  cx: number; cy: number;
};

/** A small seeded generator, so the same stage always makes the same grains. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeInOut = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2);
const easeOutQuart = (v: number) => 1 - (1 - v) ** 4;
const smooth = (v: number) => v * v * (3 - 2 * v);

/** Where the mark's centre sits: the window's centre when the window is known, else the screen's. */
function markCentre(stage: Stage): { cx: number; cy: number } {
  const r = stage.window;
  return r ? { cx: r.x + r.w / 2, cy: r.y + r.h / 2 } : { cx: stage.screen.w / 2, cy: stage.screen.h / 2 };
}

/** The point where a ray from (cx, cy) in direction (dx, dy) leaves `r`. */
function edgeOf(r: Rect, cx: number, cy: number, dx: number, dy: number): [number, number] {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const tx = ux > 0 ? (r.x + r.w - cx) / ux : ux < 0 ? (r.x - cx) / ux : Infinity;
  const ty = uy > 0 ? (r.y + r.h - cy) / uy : uy < 0 ? (r.y - cy) / uy : Infinity;
  const k = Math.min(tx, ty);
  return [cx + ux * k, cy + uy * k];
}

/**
 * Lay out every grain's course. The mark is centred on the window (or the screen) and snapped to the
 * grid the wall is drawn on, which counts from the window's top-left, so a held cell is one wall cell.
 */
export function layoutGrains(stage: Stage): Grains {
  const { mark, cell, screen } = stage;
  const n = mark.plane.length;
  const next = rng(stage.seed);
  const { cx, cy } = markCentre(stage);
  const origin = stage.window ?? { x: 0, y: 0, w: screen.w, h: screen.h };
  const snap = (v: number, o: number) => o + Math.round((v - o) / cell) * cell;
  const left = snap(cx - (mark.w * cell) / 2, origin.x), top = snap(cy - (mark.h * cell) / 2, origin.y);
  const burstTo: Rect = stage.window ?? { x: 0, y: 0, w: screen.w, h: screen.h };
  const g: Grains = {
    n, cx, cy,
    sx: new Float32Array(n), sy: new Float32Array(n), kx: new Float32Array(n), ky: new Float32Array(n),
    tx: new Float32Array(n), ty: new Float32Array(n), t0: new Float32Array(n), t1: new Float32Array(n),
    ex: new Float32Array(n), ey: new Float32Array(n), lag: new Float32Array(n), phase: new Float32Array(n),
    plane: mark.plane,
  };
  for (let i = 0; i < n; i++) {
    const tx = left + mark.xy[i * 2]! * cell, ty = top + mark.xy[i * 2 + 1]! * cell;
    g.tx[i] = tx; g.ty[i] = ty;
    // A wide band along the bottom edge, thicker toward the middle, so the rise reads as one body.
    const spread = (next() + next() + next()) / 3;
    g.sx[i] = spread * screen.w;
    g.sy[i] = screen.h + 2 + next() * 40;
    // The cloud it lifts through: under the mark, drawn in toward it, never past it.
    g.kx[i] = g.sx[i]! + (tx - g.sx[i]!) * (0.35 + 0.3 * next()) + (next() - 0.5) * screen.w * 0.12;
    g.ky[i] = cy + (screen.h - cy) * (0.3 + 0.45 * next());
    // Leaves through the rise, lands through the gather: the last land well before the hold ends.
    g.t0[i] = OPENING.rise + next() * 700;
    g.t1[i] = OPENING.gather + 200 + next() * 900;
    const [ex, ey] = edgeOf(burstTo, cx, cy, tx - cx + (next() - 0.5), ty - cy + (next() - 0.5));
    g.ex[i] = ex + (next() - 0.5) * 24; g.ey[i] = ey + (next() - 0.5) * 24;
    g.lag[i] = (Math.hypot(tx - cx, ty - cy) / Math.max(1, mark.w * cell)) * 60;
    g.phase[i] = next() * Math.PI * 2;
  }
  return g;
}

/** A frame's buffers, made once for a set of grains. */
export function makeFrame(g: Grains): Frame {
  return { t: 0, dim: 0, reveal: 0, wall: 0, count: 0, data: new Float32Array(g.n * STRIDE), cx: g.cx, cy: g.cy };
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * Fill `out` with the frame at `t` ms. `alive` is real time, ms, for the hold's shimmer, which moves
 * while the mark waits on Realm without moving the timeline. Writes into `out` and allocates nothing.
 */
export function frameAt(t: number, g: Grains, tones: Tones, out: Frame, alive = t): Frame {
  out.t = t;
  out.dim = DIM_ALPHA * smooth(clamp01((t - OPENING.dim) / DIM_MS));
  out.cx = g.cx; out.cy = g.cy;
  out.reveal = easeOutQuart(clamp01((t - OPENING.hold - EDGE_LAG_MS) / (BURST_MS - EDGE_LAG_MS)));
  out.wall = t >= OPENING.hold ? 1 : 0;
  const d = out.data;
  let k = 0;
  if (t >= OPENING.burst || t < OPENING.rise) { out.count = 0; return out; }
  const holding = t >= OPENING.gather;
  for (let i = 0; i < g.n; i++) {
    let x: number, y: number, a: number, r: number, gg: number, b: number;
    const plane = tones.planes[g.plane[i]!]!;
    // The clock stands at the hold while Realm gets ready, so the hold includes it.
    if (t <= OPENING.hold) {
      const span = g.t1[i]! - g.t0[i]!;
      const raw = (t - g.t0[i]!) / span;
      if (raw <= 0) continue;
      const p = easeInOut(clamp01(raw));
      // A quadratic through the cloud: lifts, then is drawn in.
      const q = 1 - p;
      x = q * q * g.sx[i]! + 2 * q * p * g.kx[i]! + p * p * g.tx[i]!;
      y = q * q * g.sy[i]! + 2 * q * p * g.ky[i]! + p * p * g.ty[i]!;
      // Fades in as it leaves the edge; takes its plane's tone as it lands.
      a = clamp01((t - g.t0[i]!) / 300);
      const land = smooth(clamp01((raw - 0.82) / 0.18));
      r = mix(tones.accent[0], plane[0], land); gg = mix(tones.accent[1], plane[1], land); b = mix(tones.accent[2], plane[2], land);
      if (raw >= 1) { x = g.tx[i]!; y = g.ty[i]!; }
      // Held, it stays on its cell; a few cells breathe, so the mark is alive while Realm gets ready.
      if (holding && raw >= 1 && (i & 15) === 0) {
        const lift = 0.12 * (0.5 + 0.5 * Math.sin(alive * 0.004 + g.phase[i]!));
        r = mix(r, 1, lift); gg = mix(gg, 1, lift); b = mix(b, 1, lift);
      }
    } else {
      // The snap: thrown along its ray to the window's edge, toward the wall's tone, gone at the edge.
      const q = easeOutQuart(clamp01((t - OPENING.hold - g.lag[i]!) / (BURST_MS - g.lag[i]!)));
      x = mix(g.tx[i]!, g.ex[i]!, q); y = mix(g.ty[i]!, g.ey[i]!, q);
      a = 1 - smooth(clamp01((q - 0.6) / 0.4));
      r = mix(plane[0], tones.far[0], q); gg = mix(plane[1], tones.far[1], q); b = mix(plane[2], tones.far[2], q);
      if (a <= 0) continue;
    }
    d[k++] = x; d[k++] = y; d[k++] = r * a; d[k++] = gg * a; d[k++] = b * a; d[k++] = a;
  }
  out.count = k / STRIDE;
  return out;
}

/**
 * The wall's shape at `reveal`, as a CSS inset within the window's rectangle: a rounded rectangle that
 * grows from the mark's centre to the window itself, its corners easing from round to `corner`, so
 * what bursts out of the mark is the window and never a shape the window cuts off.
 */
export function revealInset(reveal: number, window: Rect, cx: number, cy: number, corner: number): { top: number; right: number; bottom: number; left: number; radius: number } {
  const left = (cx - window.x) * (1 - reveal), right = (window.x + window.w - cx) * (1 - reveal);
  const top = (cy - window.y) * (1 - reveal), bottom = (window.y + window.h - cy) * (1 - reveal);
  return { top, right, bottom, left, radius: mix(Math.min(window.w, window.h) * reveal / 2, corner, reveal) };
}

/** Reduce Motion's frame: the dim, then the wall fading in once Realm is ready, and no grain. `t` counts
 *  from the layer opening; `readyAt` is when the wall could first be drawn. */
export function stillFrameAt(t: number, readyAt: number | null, out: Frame): Frame {
  out.t = t;
  out.dim = DIM_ALPHA * smooth(clamp01(t / DIM_MS));
  out.count = 0;
  out.reveal = 1;
  out.wall = readyAt === null ? 0 : smooth(clamp01((t - Math.max(readyAt, DIM_MS)) / STILL_FADE_MS));
  return out;
}

/** When Reduce Motion's fade is over and the window can take over. */
export const stillHandoverAt = (readyAt: number): number => Math.max(readyAt, DIM_MS) + STILL_FADE_MS;

/**
 * The timeline's `t` at `elapsed` ms of real time. Up to the hold it is the clock. Past it the mark
 * holds until Realm is ready (`readyAt`, real ms, or null), and the burst starts then: start-up time
 * hides inside the show, and a slow start-up holds the mark rather than cutting it short.
 */
export function timelineAt(elapsed: number, readyAt: number | null): number {
  if (elapsed < OPENING.hold) return elapsed;
  if (readyAt === null) return OPENING.hold;
  return OPENING.hold + Math.max(0, elapsed - Math.max(OPENING.hold, readyAt));
}

/** Where a skip lands the timeline: straight to the held mark, which hands over as soon as Realm is
 *  ready. The window then shows its last frame, the line and the button. */
export const SKIP_TO = OPENING.hold;
