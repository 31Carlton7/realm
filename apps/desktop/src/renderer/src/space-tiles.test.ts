import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("./**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The classes of the colour tiles a space's glyph sits on (design.md, Icons: a filled tile in the
 *  space's colour holding a white solid glyph). */
const TILES = ["space-tile-mark", "sb-space-icon", "panel-crumb-icon", "space-tile", "sf-tile", "space-page-icon", "onboarding-space-tile"];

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
    expect(onTiles.length, "the scan found too few tiles to mean anything").toBeGreaterThanOrEqual(6);
    expect(outline).toEqual([]);
  });

  it("are drawn by SpaceTile, but for the surfaces that are not the sidebar's mark", () => {
    // THE MUTANT: a surface choosing between the picture and the glyph itself again, which is how the
    // file card came to draw a cube for every space and the prompter's chip an inset picture.
    // Left on purpose: the breadcrumb (its tile's rule is in main.css), the space page's own head
    // (a tinted glyph on a well) and the icon picker's face (a control, not a mark).
    const OWN = new Set(["components/SpaceIcon.tsx", "components/PanelBar.tsx", "panes/space/SpacePage.tsx", "components/space-fields.tsx"]);
    const own = files.filter(([, src]) => /useSpacePicture\(|<SpacePicture\b|<Icon name="cube"/.test(src)).map(([name]) => name.replace("./", ""));
    expect(own.filter((file) => !OWN.has(file))).toEqual([]);
  });

  it("set their glyph's colour from the tile's colour", () => {
    // THE MUTANT: a tile filled with the colour and the glyph left white, which a very light colour
    // hides (Carlton on #1222). Every element that takes a colour as its fill in a tile's class sets
    // its colour with `tileGlyph` in the same style.
    const fills = /className="(?:space-tile-mark|panel-crumb-icon|sf-tile|onboarding-space-tile)[^"]*"[^>]*style=\{\{[^}]*\}\}|style = \{[^;]*backgroundColor: color[^;]*;/g;
    const found: string[] = [];
    const bare: string[] = [];
    for (const [name, src] of files) {
      for (const m of src.matchAll(fills)) {
        if (!/background(?:Color)?:/.test(m[0])) continue;
        const at = `${name.replace("./", "")}:${src.slice(0, m.index).split("\n").length}`;
        found.push(at);
        if (!/color: tileGlyph\(/.test(m[0])) bare.push(at);
      }
    }
    expect(found.length, "the scan found too few tiles to mean anything").toBeGreaterThanOrEqual(4);
    expect(bare).toEqual([]);
  });

  it("leave the icon picker's 44px .space-tile class to the picker", () => {
    // THE MUTANT: a small tile wearing `.space-tile` again, which takes the picker's corner, fill and
    // transition (space-fields.css).
    const wearers = files.filter(([, src]) => /["`\s]space-tile(?![\w-])/.test(src)).map(([name]) => name.replace("./", ""));
    expect(wearers).toEqual(["components/IconPicker.tsx"]);
  });
});
