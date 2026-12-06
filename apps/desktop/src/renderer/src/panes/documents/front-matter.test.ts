import { describe, expect, it } from "vitest";
import { readProperties, readableDate } from "./front-matter";

const block = (...lines: string[]) => ["---", ...lines, "---"].join("\n");

describe("front-matter as properties", () => {
  it("reads keys and values in file order, unquoted, with a colon or a hash inside a value kept", () => {
    expect(readProperties(block("name: pr-assets", 'description: "One: a branch per PR # named"', "when: 12:30 # local"))).toEqual([
      { key: "name", value: "pr-assets", items: [], children: [] },
      { key: "description", value: "One: a branch per PR # named", items: [], children: [] },
      { key: "when", value: "12:30", items: [], children: [] },
    ]);
  });

  it("puts a nested map's keys under their parent", () => {
    const props = readProperties(block("metadata:", "  type: reference", "  modified: 2026-12-05T18:23:17.878Z", "after: x"));
    expect(props?.map((p) => p.key)).toEqual(["metadata", "after"]);
    expect(props?.[0]?.children.map((c) => [c.key, c.value])).toEqual([["type", "reference"], ["modified", "2026-12-05T18:23:17.878Z"]]);
  });

  it("reads a list written either way, indented or not", () => {
    expect(readProperties(block("tags: [docs, 'a, b']"))?.[0]?.items).toEqual(["docs", "a, b"]);
    expect(readProperties(block("tags:", "- docs", "- notes"))?.[0]?.items).toEqual(["docs", "notes"]);
    expect(readProperties(block("tags:", "  - docs", "  - notes", "next: 1"))?.map((p) => p.items.length)).toEqual([2, 0]);
  });

  it("joins a block scalar the way YAML does", () => {
    expect(readProperties(block("summary: >-", "  one", "  two"))?.[0]?.value).toBe("one two");
    expect(readProperties(block("summary: |", "  one", "  two"))?.[0]?.value).toBe("one\ntwo");
  });

  it("gives up on anything outside the subset, so the source is shown whole", () => {
    expect(readProperties(block("steps:", "  - run: build"))).toBeNull();
    expect(readProperties(block("base: &base", "  a: 1"))).toBeNull();
    expect(readProperties(block("just a line"))).toBeNull();
    expect(readProperties("name: x")).toBeNull();
  });

  it("says a date as a reader would, the day written and never shifted by the zone", () => {
    expect(readableDate("2026-12-05")).toBe(new Date(2026, 11, 5).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric" }));
    expect(readableDate("2026-12-05T18:23:17.878Z")).toContain("2026");
    expect(readableDate("2026-13-45x")).toBeNull();
    expect(readableDate("reference")).toBeNull();
  });
});
