import { describe, expect, it } from "vitest";
import type { MemoryLibraryEntry } from "@realm/contracts";
import { memoriesOf, memoryCounts, shortAge, visibleMemories } from "./memories-model";

const entry = (title: string, type: string | null, o: Partial<MemoryLibraryEntry> = {}): MemoryLibraryEntry => ({
  id: `r:${title}.md`, sourceId: "r", path: `/r/${title}.md`, rel: `${title}.md`, title, description: `About ${title}`, type, folder: null,
  index: false, notLoaded: 0, updatedAt: 1_000, size: 1, match: null, ...o,
});

const SAMPLE = [entry("a", "user"), entry("b", "feedback"), entry("c", "feedback"), entry("d", "project"), entry("e", "reference"), entry("f", null)];

describe("the memory counts", () => {
  it("counts every chip and the header from the rows, so All is the row count", () => {
    const counts = memoryCounts(SAMPLE);
    expect(counts).toEqual({ all: 6, user: 1, feedback: 2, project: 1, reference: 1 });
    // THE mutant: a count typed in, or one that reads another list than the rows draw.
    expect(counts.all).toBe(visibleMemories(SAMPLE, "all", "").length);
  });

  it("counts a chip as the rows it shows", () => {
    for (const type of ["user", "feedback", "project", "reference"] as const) {
      expect(memoryCounts(SAMPLE)[type]).toBe(visibleMemories(SAMPLE, type, "").length);
    }
  });

  it("leaves the index out of the memories", () => {
    expect(memoriesOf([entry("MEMORY", null, { index: true }), entry("a", "user")]).map((m) => m.title)).toEqual(["a"]);
  });

  it("filters by search over title and description, newest first", () => {
    const list = [entry("old", "user", { updatedAt: 1 }), entry("new", "user", { updatedAt: 2, description: "Rate limiting" })];
    expect(visibleMemories(list, "all", "").map((m) => m.title)).toEqual(["new", "old"]);
    expect(visibleMemories(list, "all", "rate").map((m) => m.title)).toEqual(["new"]);
  });
});

describe("the age", () => {
  const now = 100 * 86_400_000;
  it.each([[30_000, "1m"], [5 * 60_000, "5m"], [3 * 3_600_000, "3h"], [2 * 86_400_000, "2d"], [8 * 86_400_000, "1w"], [40 * 86_400_000, "1mo"]])("%i ms ago reads %s", (ms, text) => {
    expect(shortAge(now - ms, now)).toBe(text);
  });
});
