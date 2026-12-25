import { describe, expect, it } from "vitest";
import { readStyles } from "./test-utils/read-styles";

/* The icon button closes the Icon and colour row on a space's and a profile's page, a flex row that
   centres its items. A trigger pinned to the row's top sat 4 px above the label and the colour dots. */

const rules = [...readStyles().replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.includes(".icon-picker-trigger"));

describe("the icon picker's trigger", () => {
  it("is styled somewhere", () => {
    expect(rules.length).toBeGreaterThan(0);
  });

  it("takes the row's centring rather than an alignment of its own", () => {
    const own = rules.flatMap((m) => [...m[2]!.matchAll(/(?:^|;)\s*align-self:\s*([^;]+)/g)].map((d) => `${m[1]!.trim()}: ${d[1]!.trim()}`));
    expect(own).toEqual([]);
  });
});
