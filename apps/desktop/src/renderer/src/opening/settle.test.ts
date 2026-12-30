import { describe, expect, it } from "vitest";
import { BUTTON_AT, LINE_FROM, LINE_UNTIL, lineAt, settleMask } from "./settle";
import { OPENING } from "./timeline";

const cellsIn = (mask: string) => (decodeURIComponent(mask).match(/<rect /g) ?? []).length;

describe("the line settling out of the grain", () => {
  it("shows the cells of each 4 × 4 block in the dither's order, one rank a step", () => {
    expect(cellsIn(settleMask(0))).toBe(0);
    expect(cellsIn(settleMask(1))).toBe(1);
    // Rank 0 of the Bayer order is the block's top-left cell.
    expect(decodeURIComponent(settleMask(1))).toContain('<rect x="0" y="0"');
    expect(cellsIn(settleMask(15))).toBe(15);
    expect(settleMask(16)).toBe("none");
  });

  it("starts 0.2 s after the handover, has settled at 5.8 s, and shows the button at 6 s", () => {
    expect(LINE_FROM).toBe(OPENING.line - OPENING.burst);
    expect(lineAt(LINE_FROM).level).toBe(0);
    expect(lineAt(LINE_FROM + 100).level).toBeGreaterThan(0);
    expect(lineAt(LINE_UNTIL)).toEqual({ level: 16, rise: 0, button: false });
    expect(lineAt(BUTTON_AT - 1).button).toBe(false);
    expect(lineAt(BUTTON_AT).button).toBe(true);
  });

  it("is the last frame at once on a skip", () => {
    expect(lineAt(Infinity)).toEqual({ level: 16, rise: 0, button: true });
  });
});
