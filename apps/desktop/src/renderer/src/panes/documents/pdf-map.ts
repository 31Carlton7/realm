import { pageAt, type PageSize, type PdfLayout } from "./pdf-layout";

/**
 * The page map, as numbers: the whole document drawn down a slim column at the pages' trailing edge,
 * each page a shape at its own proportion, the part on screen framed, and marks (find's hits today)
 * laid across it.
 *
 * The map never scrolls. A short file is drawn at the column's width and stops where it ends; a long
 * one is scaled to the column's height, and once a page would be too short to tell from the next,
 * runs of pages merge into one band, so a thousand pages draw a hundred-odd shapes rather than a
 * thousand. Everything else — the frame, a click, a drag — goes through `starts`, each page's top in
 * the map, so a merged band still says which page is under the pointer.
 *
 * Pure, so the rules are tested without a window (pdf-map.test.ts).
 */

/** The column's width, and the widest a page shape gets inside it. */
export const MAP_COLUMN = 40;
export const MAP_W = 20;
/** Above the first shape and below the last. */
export const MAP_PAD = 16;
/** Between two shapes while every page is its own. */
export const MAP_GAP = 2;
/** A page drawn shorter than this on average cannot be told from its neighbours: the map merges. */
export const MIN_SHAPE = 6;
/** The shortest band a run of merged pages is drawn as, a pixel of it the gap under it. */
export const MIN_BAND = 4;
/** How far in from the column's edges a mark's line starts: wider than the pages, so it reads over them. */
export const MARK_INSET = 6;
/** The frame never gets shorter than this, so a 1,000-page file still shows where the reader is. */
export const MIN_FRAME = 4;

/** One shape: pages `first` to `last`, a single page unless the map has merged. */
export type MapShape = { x: number; y: number; w: number; h: number; first: number; last: number };

export type PdfMap = {
  shapes: MapShape[];
  /** Each page's top in the map, and one more: where the last page's stretch ends. */
  starts: number[];
  /** Each page's drawn height (merged: its share of its band). */
  heights: number[];
  merged: boolean;
};

const EMPTY: PdfMap = { shapes: [], starts: [0], heights: [], merged: false };

/** The map of these pages (sizes at 100%) in a column `room` tall. */
export function layoutMap(natural: readonly PageSize[], room: number, width = MAP_W): PdfMap {
  const n = natural.length;
  if (n === 0 || room <= 2 * MAP_PAD) return EMPTY;
  let widest = 0, total = 0;
  for (const p of natural) { widest = Math.max(widest, p.w); total += p.h; }
  if (widest <= 0 || total <= 0) return EMPTY;
  const inside = room - 2 * MAP_PAD;
  const scale = Math.min(width / widest, (inside - MAP_GAP * (n - 1)) / total);
  const left = (MAP_COLUMN - width) / 2;
  if (scale > 0 && (total / n) * scale >= MIN_SHAPE) {
    const shapes: MapShape[] = [], starts: number[] = [], heights: number[] = [];
    let y = MAP_PAD;
    natural.forEach((p, i) => {
      const top = Math.round(y), bottom = Math.round(y + p.h * scale), w = Math.max(1, Math.round(p.w * scale));
      starts.push(top);
      heights.push(bottom - top);
      shapes.push({ x: left + Math.round((width - w) / 2), y: top, w, h: bottom - top, first: i, last: i });
      y += p.h * scale + MAP_GAP;
    });
    starts.push(shapes[n - 1]!.y + shapes[n - 1]!.h);
    return { shapes, starts, heights, merged: false };
  }
  // Merged: the column's full height shared out by each page's height, no gaps between pages.
  const k = inside / total;
  const starts: number[] = [];
  let acc = 0;
  for (const p of natural) { starts.push(MAP_PAD + acc * k); acc += p.h; }
  starts.push(MAP_PAD + inside);
  const heights = natural.map((_, i) => starts[i + 1]! - starts[i]!);
  const shapes: MapShape[] = [];
  for (let first = 0; first < n;) {
    let last = first, w = natural[first]!.w;
    // A band runs on until it is tall enough, and takes in a tail too short to be a band of its own.
    while (last + 1 < n && (starts[last + 1]! - starts[first]! < MIN_BAND || starts[n]! - starts[last + 1]! < MIN_BAND)) {
      last++; w = Math.max(w, natural[last]!.w);
    }
    const top = Math.round(starts[first]!), bottom = Math.round(starts[last + 1]!) - 1;
    const bw = Math.max(1, Math.round((width * w) / widest));
    if (bottom > top) shapes.push({ x: left + Math.round((width - bw) / 2), y: top, w: bw, h: bottom - top, first, last });
    first = last + 1;
  }
  return { shapes, starts, heights, merged: true };
}

/** The bottom of the last page in the scroller. */
const contentEnd = (layout: PdfLayout): number => {
  const n = layout.tops.length;
  return layout.tops[n - 1]! + layout.sizes[n - 1]!.h;
};

/** Where a line of the scroller's content (`y`, at the current zoom) falls on the map. Page i's stretch
 *  of the column, gap included, maps onto page i's stretch of the map, so the two move together. */
export function mapYAt(map: PdfMap, layout: PdfLayout, y: number): number {
  const n = layout.tops.length;
  if (n === 0 || map.starts.length !== n + 1) return 0;
  if (y <= layout.tops[0]!) return map.starts[0]!;
  const end = contentEnd(layout);
  if (y >= end) return map.starts[n]!;
  const i = pageAt(layout, y);
  const from = layout.tops[i]!, to = i + 1 < n ? layout.tops[i + 1]! : end;
  return map.starts[i]! + ((y - from) / Math.max(1, to - from)) * (map.starts[i + 1]! - map.starts[i]!);
}

/** The page whose stretch of the map holds `my`; above the first or below the last, those. */
export function pageAtMap(map: PdfMap, my: number): number {
  const { starts } = map;
  let lo = 0, hi = starts.length - 2, at = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid]! <= my) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return at;
}

/** The inverse of `mapYAt`: the line of the scroller's content a point on the map stands for. */
export function contentYAt(map: PdfMap, layout: PdfLayout, my: number): number {
  const n = layout.tops.length;
  if (n === 0 || map.starts.length !== n + 1) return 0;
  if (my <= map.starts[0]!) return layout.tops[0]!;
  if (my >= map.starts[n]!) return contentEnd(layout);
  const i = pageAtMap(map, my);
  const from = layout.tops[i]!, to = i + 1 < n ? layout.tops[i + 1]! : contentEnd(layout);
  return from + ((my - map.starts[i]!) / Math.max(1e-6, map.starts[i + 1]! - map.starts[i]!)) * (to - from);
}

/** The frame: the part of the document on screen, as a stretch of the map. */
export function frameOf(map: PdfMap, layout: PdfLayout, scrollTop: number, viewport: number): { y: number; h: number } {
  const n = layout.tops.length;
  if (n === 0 || map.starts.length !== n + 1) return { y: 0, h: 0 };
  const top = mapYAt(map, layout, scrollTop), bottom = mapYAt(map, layout, scrollTop + viewport);
  const h = Math.max(MIN_FRAME, bottom - top);
  // A frame held at its least height at the very end stays inside the map.
  const y = Math.min(top, map.starts[n]! - h);
  return { y: Math.max(map.starts[0]!, y), h };
}

/**
 * A mark on the map: a line across it at a place in the document. Find's hits are the marks today; a
 * new kind (an agent's note on a page) is a new `kind`, drawn by its own rule in the stylesheet
 * (`.pdf-map-mark[data-kind]`), with nothing here to change.
 */
export type PdfMapMark = { page: number; at: number; kind: string };

/** Each kind of mark's lines, as map heights, one per pixel row however many marks fall there: a word
 *  found two thousand times in a long file is a few hundred lines, not two thousand. In the order the
 *  kinds first appear, so a kind listed later is drawn over the ones before it. */
export function markRows(map: PdfMap, marks: readonly PdfMapMark[]): Map<string, number[]> {
  const rows = new Map<string, Set<number>>();
  const n = map.heights.length;
  for (const m of marks) {
    if (m.page < 0 || m.page >= n) continue;
    const at = Math.min(1, Math.max(0, m.at));
    const y = Math.round(map.starts[m.page]! + at * map.heights[m.page]!);
    let set = rows.get(m.kind);
    if (!set) { set = new Set(); rows.set(m.kind, set); }
    set.add(y);
  }
  return new Map([...rows].map(([k, s]) => [k, [...s].sort((a, b) => a - b)]));
}

/** The shapes as one SVG path, so the whole document is one element however long it is. */
export function shapesPath(shapes: readonly MapShape[]): string {
  return shapes.map((s) => `M${s.x} ${s.y}h${s.w}v${s.h}h${-s.w}z`).join("");
}

/** Lines across the column at these heights, `thick` tall, as one SVG path. */
export function rowsPath(ys: readonly number[], x: number, w: number, thick: number): string {
  const half = thick / 2;
  return ys.map((y) => `M${x} ${y - half}h${w}v${thick}h${-w}z`).join("");
}
