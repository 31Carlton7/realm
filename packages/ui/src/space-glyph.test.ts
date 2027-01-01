import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, hexToOklch, SPACE_COLORS } from "@realm/contracts";
import { DARK_GLYPH, tileGlyph } from "./space-glyph";
import { spaceColor } from "./theme";

const ratio = (a: string, b: string) => contrast(hexToOklch(a), hexToOklch(b));

describe("tileGlyph", () => {
  it("keeps a white glyph on a dark colour", () => {
    expect(tileGlyph("#1e3a8a")).toBe("#ffffff");
    expect(tileGlyph("#111111")).toBe("#ffffff");
  });

  it("gives a very light colour the dark ink, which reads on it where white does not", () => {
    // THE MUTANT: white on a pale yellow, 1.16:1, the glyph all but gone (Carlton on #1222).
    for (const light of ["#ffffff", "#f5f0c8", "#e0f7fa"]) {
      expect(tileGlyph(light)).toBe(DARK_GLYPH);
      expect(ratio(light, DARK_GLYPH)).toBeGreaterThan(4.5);
    }
  });

  it("leaves every preset its white glyph, the tile design.md draws", () => {
    for (const c of SPACE_COLORS) expect(tileGlyph(c), c).toBe("#ffffff");
  });

  it("never picks the worse of the two", () => {
    for (const c of ["#000000", "#808080", "#ffff00", "#00ffff", "#ff0000", "#a3e635", "#d9f99d"]) {
      const g = tileGlyph(c), other = g === DARK_GLYPH ? "#ffffff" : DARK_GLYPH;
      if (g === DARK_GLYPH) expect(ratio(c, g)).toBeGreaterThan(ratio(c, other));
    }
  });
});

/**
 * The phone picks its tile's glyph with its own port of this rule (RealmKit's `TileGlyph`), and checks
 * every answer here against it, so the two cannot drift. The phone fills a tile with the colour as each
 * face shows it (`spaceColor`), so those are asked too. Generated, not hand-written:
 * `REALM_WRITE_FIXTURES=1 pnpm vitest run --project ui src/space-glyph.test.ts` rewrites it.
 */
function tsTileGlyph() {
  const asked = ["#fff7c2", "#1e3a8a", "#111111", "#000000", "#ffffff", "#fff", "#f5f0c8", "#e0f7fa", "#808080", "#ffff00", "#00ffff", "#d9f99d", "#fef3c7", ...SPACE_COLORS];
  const colours = [...new Set(asked.flatMap((c) => [c, spaceColor(c, "dark"), spaceColor(c, "light")]))];
  return { presets: [...SPACE_COLORS], dark: DARK_GLYPH, glyphs: colours.map((color) => ({ color, glyph: tileGlyph(color) })) };
}

it("ts-tile-glyph.json, the phone's copy of these answers, is exactly what the rule gives today", () => {
  const path = new URL("../../remote/test/fixtures/ts-tile-glyph.json", import.meta.url);
  const text = `${JSON.stringify(tsTileGlyph(), null, 1)}\n`;
  if (process.env.REALM_WRITE_FIXTURES === "1") writeFileSync(path, text);
  expect(readFileSync(path, "utf8")).toBe(text);
});
