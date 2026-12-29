import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SLOW, slices } from "./ci-slices";

const usual = Array.from({ length: 1200 }, (_, i) => `packages/a/src/f${i}.test.ts`);
const files = [...usual, ...Object.keys(SLOW)];
const seconds = (slice: string[]) => slice.reduce((s, f) => s + (SLOW[f] ?? 2.2), 0);

describe("the CI test slices", () => {
  it.each([4, 6])("put every file in exactly one of %i slices", (count) => {
    const all = slices(files, count).flat();
    expect(all).toHaveLength(files.length);
    expect(new Set(all)).toEqual(new Set(files));
  });

  it("come out the same whatever order a job found the files in", () => {
    expect(slices([...files].reverse(), 6)).toEqual(slices(files, 6));
  });

  it.each([4, 6])("take about as long as each other, split in %i", (count) => {
    const each = slices(files, count).map(seconds);
    expect(Math.max(...each) - Math.min(...each)).toBeLessThan(5);
  });

  it("name slow files that exist", () => {
    expect(Object.keys(SLOW).filter((f) => !existsSync(join(import.meta.dirname, "..", f)))).toEqual([]);
  });
});
