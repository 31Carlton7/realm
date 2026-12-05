/**
 * Zoom for the media viewer's pictures, as numbers: what "fit" comes to for a picture in a box, and
 * where a press of + or − goes from wherever the scale is now.
 *
 * Pure, so the rules a person feels — fit never blows a small picture up, a step always moves, the
 * picture under the pointer stays under it — are tested without a window.
 */

/** The rungs + and − move between. Preview's own, near enough: the familiar fractions below 100%,
 *  then whole multiples, and nothing past 8× — a pixel that big is a coloured square. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8] as const;
export const MIN_ZOOM = ZOOM_STEPS[0];
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

/** "fit", or a scale against the picture's own pixels. */
export type Zoom = "fit" | number;
export type Size = { w: number; h: number };

/** The scale that fits `natural` inside `box`, and never above 1: fitting a 64px icon to a window is
 *  how an icon becomes a smear, and the lightbox before this was measured not doing it. */
export function fitScale(natural: Size, box: Size): number {
  if (natural.w <= 0 || natural.h <= 0 || box.w <= 0 || box.h <= 0) return 1;
  return Math.min(1, box.w / natural.w, box.h / natural.h);
}

export const scaleOf = (zoom: Zoom, natural: Size, box: Size): number => (zoom === "fit" ? fitScale(natural, box) : zoom);

/** One press of + (1) or − (-1) from `scale`: the next rung that is actually further that way, so a
 *  fit of 0.66 steps to 0.67 only if that is a change anybody could see. */
export function stepZoom(scale: number, dir: 1 | -1): number {
  const eps = 0.005;
  if (dir > 0) return ZOOM_STEPS.find((z) => z > scale + eps) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < scale - eps) ?? MIN_ZOOM;
}

export const clampZoom = (scale: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));

/** The readout: a whole percentage, as every image viewer prints it. */
export const zoomLabel = (scale: number): string => `${Math.round(scale * 100)}%`;

export type Point = { x: number; y: number };

/** Where a picture of `size` sits centred in `box`: its top left, in the box's own pixels. */
export const centred = (size: Size, box: Size): Point => ({ x: (box.w - size.w) / 2, y: (box.h - size.h) / 2 });

/** Keeps a picture in view on each axis apart: at least a quarter of it, or of the stage when it is
 *  bigger, stays on the stage. Loose on purpose — a picture held wholly inside the stage, or held
 *  covering it, cannot also keep the pixel under the pointer under it while it grows past the stage's
 *  edge, and that is the one rule a zoom at the cursor owes. Fit puts it back in the middle. */
export function clampOffset(o: Point, size: Size, box: Size): Point {
  const axis = (v: number, len: number, room: number) => {
    const keep = Math.min(len, room) / 4;
    return Math.min(room - keep, Math.max(keep - len, v));
  };
  return { x: axis(o.x, size.w, box.w), y: axis(o.y, size.h, box.h) };
}

/**
 * Where the picture's top left goes when it is zoomed from `from` to `to` round `at` (a point in the
 * box), so the pixel under `at` is still under it — then kept in view. The pixel under `at` is
 * (at − offset) / from; it is put back under `at` at the new scale.
 */
export function zoomAt(i: { at: Point; offset: Point; from: number; to: number; natural: Size; box: Size }): Point {
  const k = i.to / i.from;
  const o = { x: i.at.x - (i.at.x - i.offset.x) * k, y: i.at.y - (i.at.y - i.offset.y) * k };
  return clampOffset(o, { w: i.natural.w * i.to, h: i.natural.h * i.to }, i.box);
}

/** The factor one wheel event zooms by. A pinch's deltas (ctrlKey) are small and followed closely; a
 *  wheel's run to 100 a notch, so they are capped and halved, which walks about 1.25× a notch, and two
 *  trackpad fingers' run of small deltas zooms smoothly. */
export function wheelFactor(deltaY: number, pinch: boolean): number {
  return Math.exp(-Math.max(-50, Math.min(50, deltaY)) * (pinch ? 0.01 : 0.005));
}
