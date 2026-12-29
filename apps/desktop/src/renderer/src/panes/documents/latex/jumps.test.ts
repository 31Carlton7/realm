import { describe, expect, it } from "vitest";
import { mapLine } from "./jumps";

const made = ["a", "b", "c", "d", "e"].join("\n");

describe("mapLine", () => {
  it("keeps every line when nothing changed", () => {
    expect(mapLine(made, made, 4)).toBe(4);
  });

  it("moves the lines after an insertion down, and leaves the ones before", () => {
    const now = ["a", "b", "new 1", "new 2", "c", "d", "e"].join("\n");
    expect(mapLine(made, now, 2)).toBe(2);
    expect(mapLine(made, now, 4)).toBe(6);
    // And back, from the editor to the PDF's text.
    expect(mapLine(now, made, 6)).toBe(4);
  });

  it("sends a line inside the change to its start", () => {
    const now = ["a", "b", "new 1", "new 2", "c", "d", "e"].join("\n");
    expect(mapLine(now, made, 4)).toBe(3);
  });

  it("moves the lines after a deletion up", () => {
    const now = ["a", "d", "e"].join("\n");
    expect(mapLine(made, now, 5)).toBe(3);
    expect(mapLine(made, now, 3)).toBe(2);
  });

  it("never answers a line past the end", () => {
    expect(mapLine(made, "", 3)).toBe(1);
  });
});
