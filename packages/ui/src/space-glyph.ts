import { contrast, hexToOklch, SPACE_COLORS } from "@realm/contracts";

const WHITE = "#ffffff";
/** The glyph a light tile wears instead: a near-black ink rather than pure black, which reads as a
 *  hole punched in the tile at a rail's 16px. */
export const DARK_GLYPH = "#1c1c1e";

const onWhite = (hex: string): number => contrast(hexToOklch(hex), hexToOklch(WHITE));

/** The least contrast a white glyph has on any preset. The presets are the colours design.md's white
 *  glyph was drawn for, so this is the line it already accepts. Measured, not chosen: a preset added
 *  or retuned moves it with it. */
const WHITE_FLOOR = Math.min(...SPACE_COLORS.map(onWhite));

/**
 * The colour of the glyph on a space's (or profile's) tile. A tile holds a white glyph (design.md),
 * but a colour lighter than every preset, a pale yellow from the picker or white itself, hides it.
 * So white stays wherever its WCAG contrast on the tile reaches what it has on the presets, and the
 * dark ink takes over below that, only where the ink is the better of the two.
 */
export function tileGlyph(hex: string): string {
  let white: number;
  try { white = onWhite(hex); } catch { return WHITE; }
  if (white >= WHITE_FLOOR) return WHITE;
  return contrast(hexToOklch(hex), hexToOklch(DARK_GLYPH)) > white ? DARK_GLYPH : WHITE;
}
