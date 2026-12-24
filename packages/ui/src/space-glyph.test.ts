import { describe, expect, it } from "vitest";
import { contrast, hexToOklch, SPACE_COLORS } from "@realm/contracts";
import { DARK_GLYPH, tileGlyph } from "./space-glyph";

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
