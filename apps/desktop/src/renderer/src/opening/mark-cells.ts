import markUrl from "../assets/realm-mark.svg";
import type { MarkCells, Rgb } from "./timeline";

/** The mark's width on the screen, in wall cells. */
export const MARK_CELLS_WIDE = 200;

/** Sample the ink at the solid centre of the flat mark. Keep cells at least half covered,
 *  so the doorway and the outline both land on whole cells. */
export function markCellsFrom(rgba: Uint8ClampedArray, w: number, h: number): MarkCells {
  const xy: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3]! >= 128) xy.push(x, y);
    }
  }
  const mid = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4;
  const ink: Rgb = [rgba[mid]! / 255, rgba[mid + 1]! / 255, rgba[mid + 2]! / 255];
  return { xy: Int16Array.from(xy), ink, w, h };
}

/** Rasterise the same generated logo that appears in setup, one pixel per wall cell. */
export async function markCells(wide = MARK_CELLS_WIDE): Promise<MarkCells> {
  const img = new Image();
  img.src = markUrl;
  await img.decode();
  const w = wide, h = Math.round((wide * img.naturalHeight) / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  return markCellsFrom(g.getImageData(0, 0, w, h).data, w, h);
}
