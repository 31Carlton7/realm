import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** A folder is one line of a list, its mark with no tile (64-A): the Documents home's folders in rows
 *  and cards, and the Library's folder row, which takes the same mark. jsdom lays nothing out, so the
 *  rules that draw it are read here. */
const sheet = (name: string) => readFileSync(join(__dirname, `../../styles/${name}`), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** A rule's selectors, split on the commas outside any `:is()`. */
const selectorsOf = (list: string) => list.split(/,(?![^(]*\))/).map((s) => s.replace(/\s+/g, " ").trim());
const body = (css: string, selector: string) => {
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => selectorsOf(m[1]!).includes(selector));
  return rule ? rule[2]!.replace(/\s+/g, " ").trim() : null;
};

describe("a folder is a line with its mark alone", () => {
  it("is one line at the field rung on the Documents home, two to a row in cards, and never the filled card", () => {
    // THE MUTANTS: the line back at the file row's 60px, cards laid at the files' column count, the
    // old filled card left in the sheet.
    const docs = sheet("documents.css");
    expect(body(docs, ".docs-lib .li.folder")).toContain("height: var(--h-md)");
    expect(body(docs, ".docs-lib .li.folder")).not.toMatch(/background/);
    expect(body(docs, ".docs-lib .lib-folders")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(docs).not.toMatch(/\.docs-lib \.gf\b/);
  });

  it("shows its chevron under the pointer in a slot kept at rest, so the count never moves", () => {
    // THE MUTANT: `display: none` at rest, which takes the slot away and slides the count on hover.
    const docs = sheet("documents.css");
    expect(body(docs, ".docs-lib .li.folder .chev")).toContain("visibility: hidden");
    expect(body(docs, ".docs-lib .li.folder:is(.hover, :hover, :focus-within) .chev")).toContain("visibility: visible");
  });

  it("has no tile on the Library page either", () => {
    // THE MUTANT: the Library's folder keeps the grey fill under its mark.
    expect(body(sheet("library.css"), '.library-items .ft[data-kind="folder"]')).toBe("background: none;");
  });
});
