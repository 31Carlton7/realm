import { describe, expect, it } from "vitest";
import { markCellsFrom } from "./mark-cells";

const px = (r: number, g: number, b: number, a: number) => [r, g, b, a];

describe("the mark's cells", () => {
  it("keeps a cell at least half covered, and names its plane by the nearest of mark.svg's fills", () => {
    const rgba = Uint8ClampedArray.from([
      ...px(0x9c, 0xc1, 0xff, 255), ...px(0x4f, 0x8c, 0xf5, 200), ...px(0x24, 0x57, 0xc4, 255),
      ...px(0, 0, 0, 0), ...px(0x9a, 0xc0, 0xfe, 127), ...px(0x26, 0x58, 0xc0, 128),
    ]);
    const m = markCellsFrom(rgba, 3, 2);
    expect(Array.from(m.xy)).toEqual([0, 0, 1, 0, 2, 0, 2, 1]);
    expect(Array.from(m.plane)).toEqual([0, 1, 2, 2]);
    expect([m.w, m.h]).toEqual([3, 2]);
  });
});
