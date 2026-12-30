import { MAX_ZOOM, MIN_ZOOM, stepZoom } from "../../components/viewer/zoom";

/**
 * Where a board is looked at from, as numbers: one world layer moved by one transform. A point of the
 * board at (x, y) is drawn at (x × scale + left, y × scale + top) in the ground's own pixels.
 *
 * Pure, so the rules a person feels (the point under the pointer stays under it, fit shows every
 * card, only what is near the view is mounted) are tested without a window.
 */
export type View = { left: number; top: number; scale: number };
export type Box = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export const clampScale = (s: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));

/** The ground's pixels a board point is drawn at. */
export const toScreen = (v: View, p: Point): Point => ({ x: p.x * v.scale + v.left, y: p.y * v.scale + v.top });

/** The board point drawn at a pixel of the ground. */
export const toBoard = (v: View, p: Point): Point => ({ x: (p.x - v.left) / v.scale, y: (p.y - v.top) / v.scale });

/** The view at `scale`, with the board point under `at` (a pixel of the ground) still under it. */
export function zoomAround(v: View, scale: number, at: Point): View {
  const s = clampScale(scale);
  const p = toBoard(v, at);
  return { scale: s, left: at.x - p.x * s, top: at.y - p.y * s };
}

/** One step of + (1) or − (-1), round the middle of the ground, on the viewer's own rungs. */
export const stepView = (v: View, dir: 1 | -1, box: Box): View => zoomAround(v, stepZoom(v.scale, dir), { x: box.w / 2, y: box.h / 2 });

export const panView = (v: View, dx: number, dy: number): View => ({ ...v, left: v.left + dx, top: v.top + dy });

/** The rectangle every card covers, or null for a board with none. */
export function boundsOf(cards: readonly Rect[]): Rect | null {
  if (cards.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of cards) {
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y);
    x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Labels hang over each card, and the tools float at the ground's foot, so fit keeps that much clear. */
export const FIT_PAD = { side: 40, top: 48, foot: 72 };

/**
 * The view that shows every card, centred, never above 100%: a board of one small note fitted to a
 * wide pane is a note blown up, which is not what "show me the whole board" asks for. An empty board
 * is the board's origin at 100%, a margin in from the corner.
 */
export function fitView(cards: readonly Rect[], box: Box): View {
  const b = boundsOf(cards);
  if (!b) return { left: FIT_PAD.side, top: FIT_PAD.top, scale: 1 };
  const room = { w: Math.max(1, box.w - 2 * FIT_PAD.side), h: Math.max(1, box.h - FIT_PAD.top - FIT_PAD.foot) };
  const scale = clampScale(Math.min(1, room.w / b.w, room.h / b.h));
  return {
    scale,
    left: FIT_PAD.side + (room.w - b.w * scale) / 2 - b.x * scale,
    top: FIT_PAD.top + (room.h - b.h * scale) / 2 - b.y * scale,
  };
}

/** How far past the ground's edge a card is still mounted, in the ground's pixels: the agent view's
 *  own `NEAR`, so a card scrolled toward is drawn before it arrives. */
export const NEAR = 600;

/** Whether a card is within the view plus `margin` on every side. */
export function isNear(c: Rect, v: View, box: Box, margin = NEAR): boolean {
  const a = toScreen(v, { x: c.x, y: c.y });
  const w = c.w * v.scale, h = c.h * v.scale;
  return a.x < box.w + margin && a.x + w > -margin && a.y < box.h + margin && a.y + h > -margin;
}

/** The cards to mount: the ones near the view, in their order on the board. */
export const nearCards = <C extends Rect>(cards: readonly C[], v: View, box: Box, margin = NEAR): C[] =>
  cards.filter((c) => isNear(c, v, box, margin));

/** The dotted ground follows the board: its spacing scales with the zoom, doubling while the dots
 *  would crowd under 10 pixels apart, and its first dot sits on the board's origin. */
export function groundDots(v: View): { size: number; x: number; y: number } {
  let size = 20 * v.scale;
  while (size < 10) size *= 2;
  const mod = (n: number) => ((n % size) + size) % size;
  return { size, x: mod(v.left), y: mod(v.top) };
}
