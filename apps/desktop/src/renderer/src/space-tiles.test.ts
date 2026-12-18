import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The classes of the colour tiles a space's glyph sits on (design.md, Icons: a filled tile in the
 *  space's colour holding a white solid glyph). */
const TILES = ["rail-space-tile", "sb-space-icon", "panel-crumb-icon", "media-viewer-crumb-tile", "space-tile",
  "composer-space-mark", "sf-tile", "space-page-icon", "onboarding-space-tile"];

/** Glyphs in a tile's class that are not on a tile: the pinned session row borrows the sidebar title's
 *  box for a glyph in the space's colour with no fill behind it, so it stays outline like the row. */
const NOT_TILES = new Set(["components/sidebar/SessionRows.tsx"]);

/** `<SpaceIcon …>`, and the cube the file cards and connections draw for every space. */
const GLYPH = /<SpaceIcon\b[^<>]*>|<Icon name="cube"[^<>]*>/g;

/* A tile's glyph is drawn in the source a few lines under the tile's opening tag, so the scan reads
   the tag's own line and the three above it for a tile class. */
describe("space tiles", () => {
  const files = Object.entries(SOURCES).filter(([name]) => !name.includes(".test."));

  it("draw their glyph solid", () => {
    const onTiles: string[] = [];
    const outline: string[] = [];
    for (const [name, src] of files) {
      for (const m of src.matchAll(GLYPH)) {
        const lines = src.slice(0, m.index).split("\n");
        const context = lines.slice(-4).join("\n");
        if (!TILES.some((tile) => context.includes(`"${tile}`) || context.includes(`${tile}"`))) continue;
        const file = name.replace("./", "");
        if (NOT_TILES.has(file)) continue;
        const at = `${file}:${lines.length}`;
        onTiles.push(at);
        if (!/\bsolid\b/.test(m[0])) outline.push(at);
      }
    }
    expect(onTiles.length, "the scan found too few tiles to mean anything").toBeGreaterThanOrEqual(14);
    expect(outline).toEqual([]);
  });
});
