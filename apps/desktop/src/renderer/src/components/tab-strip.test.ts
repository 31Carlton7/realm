import { describe, expect, it } from "vitest";
import { pinsCrowd } from "./tab-strip";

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
