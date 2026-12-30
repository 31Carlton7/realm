import { OPENING } from "./timeline";

/** The 4 × 4 Bayer order the wall's dither uses (wall-gl.ts BAYER4), row by row. */
export const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/**
 * A mask that shows the first `level` of the 16 cells of every 4 × 4 block, in the dither's own order:
 * the line settles out of the grain one cell rank at a time, on the wall's grid. 16 is the whole line,
 * with no mask at all. Drawn as SVG so it stays one CSS px a cell at any scale.
 */
export function settleMask(level: number): string {
  if (level >= 16) return "none";
  const cells = BAYER4.flatMap((rank, i) => (rank < level ? [`<rect x="${i % 4}" y="${Math.floor(i / 4)}" width="1" height="1"/>`] : []));
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4" shape-rendering="crispEdges">${cells.join("")}</svg>`)}")`;
}

/** The window's part of the show, in ms after the layer hands over (at OPENING.burst). */
export const LINE_FROM = OPENING.line - OPENING.burst;
export const LINE_UNTIL = OPENING.settled - OPENING.burst;
export const BUTTON_AT = OPENING.button - OPENING.burst;

/** What the window shows `ms` after the handover: how much of the line has settled (0..16), how far it
 *  still has to rise (px), and whether the button is up. A skip is the end, at once. */
export function lineAt(ms: number): { level: number; rise: number; button: boolean } {
  const k = Math.max(0, Math.min(1, (ms - LINE_FROM) / (LINE_UNTIL - LINE_FROM)));
  const eased = 1 - (1 - k) ** 3;
  return { level: Math.round(eased * 16), rise: Math.round((1 - eased) * 8 * 10) / 10, button: ms >= BUTTON_AT };
}
