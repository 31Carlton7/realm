import { describe, expect, it } from "vitest";
import { PAD_Y, layoutPages } from "./pdf-layout";
import {
  MAP_COLUMN, MAP_GAP, MAP_PAD, MAP_W, MIN_BAND, MIN_FRAME, MIN_SHAPE, contentYAt, frameOf, layoutMap, mapYAt, markRows, pageAtMap,
  rowsPath, shapesPath,
} from "./pdf-map";

const LETTER = { w: 816, h: 1056 };
const SLIDE = { w: 1280, h: 720 };
const pages = (n: number, size = LETTER) => Array.from({ length: n }, () => size);

describe("the page map's shapes", () => {
  it("draws each page at its own proportion, the widest at the map's width, spaced by the gap", () => {
    const m = layoutMap(pages(4), 800);
    expect(m.merged).toBe(false);
    expect(m.shapes).toHaveLength(4);
    const s = m.shapes[0]!;
    expect(s.w).toBe(MAP_W);
    expect(s.h).toBe(Math.round((MAP_W * 1056) / 816));
    expect(s.x).toBe((MAP_COLUMN - MAP_W) / 2);
    expect(s.y).toBe(MAP_PAD);
    expect(m.shapes[1]!.y - (s.y + s.h)).toBe(MAP_GAP);
    // A short file stops where it ends, rather than stretching down the column.
    expect(m.starts[4]).toBeLessThan(200);
  });

  it("keeps a landscape page among portrait ones landscape, centred", () => {
    const m = layoutMap([LETTER, SLIDE, LETTER], 800);
    const [p, l] = m.shapes;
    expect(l!.w).toBe(MAP_W);
    expect(p!.w).toBe(Math.round((MAP_W * 816) / 1280));
    expect(l!.h).toBeLessThan(l!.w);
    expect(Math.abs(p!.x + p!.w / 2 - MAP_COLUMN / 2)).toBeLessThanOrEqual(0.5);
  });

  it("scales a longer file to the column's height, every page still its own", () => {
    const m = layoutMap(pages(40), 700);
    expect(m.merged).toBe(false);
    expect(m.shapes).toHaveLength(40);
    expect(m.starts[40]).toBeLessThanOrEqual(700 - MAP_PAD);
    expect(Math.min(...m.shapes.map((s) => s.h))).toBeGreaterThanOrEqual(MIN_SHAPE);
  });

  /* THE mutant: a shape per page at any length — a thousand nodes, each under a pixel. */
  it("merges pages too short to tell apart into bands, a fraction of the page count", () => {
    const m = layoutMap(pages(1000), 700);
    expect(m.merged).toBe(true);
    expect(m.shapes.length).toBeLessThan(200);
    expect(m.shapes.length).toBeGreaterThan(100);
    // Every page belongs to exactly one band, in order.
    expect(m.shapes[0]!.first).toBe(0);
    expect(m.shapes.at(-1)!.last).toBe(999);
    for (let i = 1; i < m.shapes.length; i++) expect(m.shapes[i]!.first).toBe(m.shapes[i - 1]!.last + 1);
    for (const s of m.shapes) expect(s.h).toBeGreaterThanOrEqual(MIN_BAND - 1);
    // Still one top per page, so a press says which page it is on.
    expect(m.starts).toHaveLength(1001);
    expect(m.starts[1000]).toBe(700 - MAP_PAD);
     // Two hundred pages would still fit with their gaps, each a pixel and a bit tall: merged too.
    expect(layoutMap(pages(200), 700).merged).toBe(true);
  });

  it("draws nothing for no pages or no room", () => {
    expect(layoutMap([], 700).shapes).toEqual([]);
    expect(layoutMap(pages(3), 0).shapes).toEqual([]);
    expect(layoutMap(pages(3), 2 * MAP_PAD).shapes).toEqual([]);
  });

  it("is one path for every page, and one for each kind of mark", () => {
    expect(shapesPath([{ x: 10, y: 16, w: 20, h: 26, first: 0, last: 0 }])).toBe("M10 16h20v26h-20z");
    expect(rowsPath([40], 6, 28, 2)).toBe("M6 39h28v2h-28z");
  });
});

describe("the frame and the pointer", () => {
  const sizes = pages(40);
  const layout = layoutPages(sizes, 0.7); // pages 739 tall, a page every 755
  const map = layoutMap(sizes, 700);

  it("frames what is on screen: the top of the file at the first page's top", () => {
    const f = frameOf(map, layout, 0, 600);
    expect(f.y).toBe(map.starts[0]);
    // 600 of a 755 stretch: most of the first page's stretch of the map.
    expect(f.h).toBeCloseTo((600 - PAD_Y) / 755 * (map.starts[1]! - map.starts[0]!), 0);
  });

  it("moves with the reader, page for page", () => {
    const at10 = frameOf(map, layout, layout.tops[10]!, 600);
    expect(at10.y).toBeCloseTo(map.starts[10]!, 5);
    const half = frameOf(map, layout, layout.tops[10]! + 739 / 2, 600);
    expect(half.y).toBeGreaterThan(map.starts[10]!);
    expect(half.y).toBeLessThan(map.starts[11]!);
  });

  it("stays inside the map at the end of the file, at no less than its least height", () => {
    const big = layoutMap(pages(1000), 700);
    const long = layoutPages(pages(1000), 0.7);
    const end = frameOf(big, long, long.height - 600, 600);
    expect(end.h).toBe(MIN_FRAME);
    expect(end.y + end.h).toBeLessThanOrEqual(big.starts[1000]! + 0.001);
  });

  /* THE mutant: the inverse off by a page — a drag that jumps the reader as it starts. */
  it("a point on the map and the line it stands for go both ways", () => {
    for (const y of [layout.tops[0]!, layout.tops[7]! + 100, layout.tops[39]! + 700]) {
      expect(contentYAt(map, layout, mapYAt(map, layout, y))).toBeCloseTo(y, 3);
    }
    expect(contentYAt(map, layout, -50)).toBe(layout.tops[0]);
    expect(contentYAt(map, layout, 10_000)).toBe(layout.tops[39]! + layout.sizes[39]!.h);
  });

  it("a press lands on the page under it, merged or not; outside the shapes, the nearest end", () => {
    expect(pageAtMap(map, map.starts[12]! + 1)).toBe(12);
    // The gap under a page is that page's.
    expect(pageAtMap(map, map.starts[13]! - 1)).toBe(12);
    expect(pageAtMap(map, 0)).toBe(0);
    expect(pageAtMap(map, 10_000)).toBe(39);
    const big = layoutMap(pages(1000), 700);
    expect(pageAtMap(big, big.starts[500]! + 0.01)).toBe(500);
  });
});

describe("marks on the map", () => {
  const map = layoutMap(pages(40), 700);

  it("puts a mark at its place down its page", () => {
    const rows = markRows(map, [{ page: 3, at: 0, kind: "hit" }, { page: 3, at: 0.5, kind: "hit" }]);
    expect(rows.get("hit")).toEqual([map.starts[3], Math.round(map.starts[3]! + map.heights[3]! / 2)]);
  });

  it("keeps one line per pixel row and kind, drops a page past the end, and keeps kinds apart", () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ page: i % 40, at: 0.25, kind: "hit" }));
    const rows = markRows(map, [...many, { page: 99, at: 0, kind: "hit" }, { page: 5, at: 2, kind: "current" }]);
    expect(rows.get("hit")).toHaveLength(40);
    expect(rows.get("current")).toEqual([map.starts[5]! + map.heights[5]!]);
  });
});
