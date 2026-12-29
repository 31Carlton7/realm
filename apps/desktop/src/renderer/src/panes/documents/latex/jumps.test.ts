import { describe, expect, it } from "vitest";
import { mapLine } from "./jumps";

const made = ["a", "b", "c", "d", "e"].join("\n");

describe("mapLine", () => {
  it("keeps every line when nothing changed", () => {
    expect(mapLine(made, made, 4)).toEqual({ line: 4, exact: true });
  });

  it("moves the lines after an insertion down, and leaves the ones before", () => {
    const now = ["a", "b", "new 1", "new 2", "c", "d", "e"].join("\n");
    expect(mapLine(made, now, 2)).toEqual({ line: 2, exact: true });
    expect(mapLine(made, now, 4)).toEqual({ line: 6, exact: true });
    // And back, from the editor to the PDF's text.
    expect(mapLine(now, made, 6)).toEqual({ line: 4, exact: true });
  });

  it("sends a line inside the change to its start, and says it is not exact", () => {
    const now = ["a", "b", "new 1", "new 2", "c", "d", "e"].join("\n");
    expect(mapLine(now, made, 4)).toEqual({ line: 3, exact: false });
  });

  it("moves the lines after a deletion up", () => {
    const now = ["a", "d", "e"].join("\n");
    expect(mapLine(made, now, 5)).toEqual({ line: 3, exact: true });
    expect(mapLine(made, now, 3)).toEqual({ line: 2, exact: false });
  });

  it("never answers a line past the end", () => {
    expect(mapLine(made, "", 3).line).toBe(1);
  });
});
