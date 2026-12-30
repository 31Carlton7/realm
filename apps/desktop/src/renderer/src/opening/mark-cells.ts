import markSvg from "../../../../../../resources/icon-src/mark.svg?raw";
import type { MarkCells } from "./timeline";

/** The mark's width on the screen, in wall cells. */
export const MARK_CELLS_WIDE = 200;

/** `mark.svg`'s own three fills, in plane order: the top, the left wall, the right wall. */
const FILLS: [number, number, number][] = [[0x9c, 0xc1, 0xff], [0x4f, 0x8c, 0xf5], [0x24, 0x57, 0xc4]];

/**
 * The cells a rasterised mark covers, and which plane each belongs to: a cell is in the mark when at
 * least half of it is, so the doorway and the outline land on whole cells and the mark holds crisp.
 */
export function markCellsFrom(rgba: Uint8ClampedArray, w: number, h: number): MarkCells {
  const xy: number[] = [];
  const plane: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = rgba[i + 3]!;
      if (a < 128) continue;
      // Un-premultiplied by the canvas already; the nearest of the three fills names the plane.
      let best = 0, bestD = Infinity;
      for (let p = 0; p < 3; p++) {
        const f = FILLS[p]!;
        const d = (rgba[i]! - f[0]) ** 2 + (rgba[i + 1]! - f[1]) ** 2 + (rgba[i + 2]! - f[2]) ** 2;
        if (d < bestD) { bestD = d; best = p; }
      }
      xy.push(x, y);
      plane.push(best);
    }
  }
  return { xy: Int16Array.from(xy), plane: Uint8Array.from(plane), w, h };
}

/** Rasterise `mark.svg` at `wide` cells across, one pixel a cell, with no smoothing between planes. */
export async function markCells(wide = MARK_CELLS_WIDE): Promise<MarkCells> {
  const [, vw = "40", vh = "48"] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(markSvg) ?? [];
  const w = wide, h = Math.round((wide * Number(vh)) / Number(vw));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markSvg)}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  return markCellsFrom(g.getImageData(0, 0, w, h).data, w, h);
}
