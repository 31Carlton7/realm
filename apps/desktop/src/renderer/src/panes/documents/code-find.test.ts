import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { SearchQuery } from "@codemirror/search";
import { collectMatches, countLabel, currentIndex, matchAtRow, nearestIndex, rulerRows, MATCH_CAP } from "./code-find";

const docOf = (text: string) => EditorState.create({ doc: text });
const q = (search: string, rest: Partial<ConstructorParameters<typeof SearchQuery>[0]> = {}) => new SearchQuery({ search, ...rest });

describe("collectMatches", () => {
  it("lists every match with its line, in order", () => {
    const found = collectMatches(docOf("ab\nxab\nab"), q("ab"));
    expect(found.matches).toEqual([{ from: 0, to: 2 }, { from: 4, to: 6 }, { from: 7, to: 9 }]);
    expect(found.lines).toEqual([1, 2, 3]);
  });

  it("reads the case, whole-word and regex toggles through CodeMirror's own query", () => {
    const state = docOf("Cat cat concat");
    expect(collectMatches(state, q("cat")).matches).toHaveLength(3);
    expect(collectMatches(state, q("cat", { caseSensitive: true })).matches).toHaveLength(2);
    expect(collectMatches(state, q("cat", { wholeWord: true })).matches).toHaveLength(2);
    expect(collectMatches(state, q("c.t", { regexp: true })).matches).toHaveLength(3);
  });

  it("finds nothing for an empty or an invalid query, and skips empty regex matches", () => {
    const state = docOf("aaa");
    expect(collectMatches(state, q("")).matches).toEqual([]);
    expect(collectMatches(state, q("(", { regexp: true })).matches).toEqual([]);
    expect(collectMatches(state, q("x*", { regexp: true })).matches).toEqual([]);
  });

  it("stops at the cap and says so", () => {
    const found = collectMatches(docOf("a".repeat(MATCH_CAP + 50)), q("a"));
    expect(found.matches).toHaveLength(MATCH_CAP);
    expect(found.capped).toBe(true);
    expect(collectMatches(docOf("a".repeat(MATCH_CAP)), q("a")).capped).toBe(false);
  });
});

describe("which match the selection is on", () => {
  const matches = [{ from: 2, to: 4 }, { from: 10, to: 12 }, { from: 20, to: 22 }];

  it("is the one the selection covers exactly, else none", () => {
    expect(currentIndex(matches, { from: 10, to: 12 })).toBe(1);
    expect(currentIndex(matches, { from: 10, to: 11 })).toBe(-1);
    expect(currentIndex(matches, { from: 11, to: 11 })).toBe(-1);
  });

  it("is the first at or after a position, wrapping past the last", () => {
    expect(nearestIndex(matches, 0)).toBe(0);
    expect(nearestIndex(matches, 10)).toBe(1);
    expect(nearestIndex(matches, 11)).toBe(2);
    expect(nearestIndex(matches, 23)).toBe(0);
    expect(nearestIndex([], 5)).toBe(-1);
  });
});

describe("countLabel", () => {
  const found = (n: number, capped = false, valid = true) => ({
    query: q(valid ? "x" : "(", { regexp: !valid }), matches: Array.from({ length: n }, (_, i) => ({ from: i, to: i + 1 })), lines: [], capped,
  });

  it("says where the step is, how many there are, and when there are none", () => {
    expect(countLabel(found(12), 2, "x")).toBe("3 of 12");
    expect(countLabel(found(12), -1, "x")).toBe("12 matches");
    expect(countLabel(found(1), -1, "x")).toBe("1 match");
    expect(countLabel(found(0), -1, "x")).toBe("No matches");
    expect(countLabel(found(5000, true), 0, "x")).toBe("1 of 5000+");
    expect(countLabel(found(0, false, false), -1, "(")).toBe("Invalid pattern");
    expect(countLabel(found(0), -1, "")).toBe("");
  });
});

describe("the ruler", () => {
  it("places a match by its line's share of the file, down the strip's height", () => {
    const rows = rulerRows([1, 51, 100], 100, 100);
    expect(rows[0]).toBe(0);
    expect(rows[50]).toBe(1);
    expect(rows[99]).toBe(2);
    expect([...rows].filter((r) => r >= 0)).toHaveLength(3);
  });

  it("draws at most one tick per row however many matches there are", () => {
    const lines = Array.from({ length: 4000 }, (_, i) => i + 1);
    const rows = rulerRows(lines, 4000, 200);
    expect([...rows].filter((r) => r >= 0)).toHaveLength(200);
    // The first match of the row is the one a press lands on.
    expect(rows[0]).toBe(0);
    expect(rows[1]).toBe(20);
  });

  it("goes to the nearest tick within a few rows of a press, and nowhere past that", () => {
    const rows = rulerRows([50], 100, 100);
    expect(matchAtRow(rows, 50.4)).toBe(0);
    expect(matchAtRow(rows, 52)).toBe(0);
    expect(matchAtRow(rows, 47)).toBe(0);
    expect(matchAtRow(rows, 54)).toBe(-1);
    expect(matchAtRow(rows, 10)).toBe(-1);
  });
});
