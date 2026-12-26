import { describe, expect, it } from "vitest";
import { overflows, pinsCrowd } from "./tab-strip";

describe("pinned tabs crowding a strip", () => {
  it("crowd once their pinned widths pass the strip's share for them, and never with none", () => {
    // THE MUTANTS: the share ignored (pins keep their names until the strip is full), or the gap left out.
    expect(pinsCrowd(0, 120, 4, 100, 0.5)).toBe(false);
    expect(pinsCrowd(2, 120, 4, 600, 0.5)).toBe(false);
    expect(pinsCrowd(3, 120, 4, 600, 0.5)).toBe(true);
    expect(pinsCrowd(4, 120, 4, 992, 0.5)).toBe(false);
    expect(pinsCrowd(4, 120, 4, 990, 0.5)).toBe(true);
  });
});

describe("a strip running past its room", () => {
  it("runs over only once its content is more than a pixel past its box", () => {
    // A tab's width is fractional and the scroll width rounded, so an even split can read a pixel
    // over. THE MUTANTS: any pixel counted as running over (Show all tabs flickering in at an exact
    // fit), or the comparison turned round.
    expect(overflows(600, 600)).toBe(false);
    expect(overflows(601, 600)).toBe(false);
    expect(overflows(602, 600)).toBe(true);
    expect(overflows(400, 600)).toBe(false);
  });
});
