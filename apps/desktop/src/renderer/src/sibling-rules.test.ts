import { describe, expect, it } from "vitest";
import { readStyles } from "./test-utils/read-styles";

/** Chrome keys a sibling rule's invalidation on the class, id or attribute of the compound before the
 *  `+` or `~`. With none there (`* + *`, `h1 + *`) the rule runs on every element added or removed
 *  anywhere in the window, and a bare `*` after it marks the parent's whole subtree: each row that came
 *  or went in a long chat restyled the transcript's ~9,700 elements. A compound holding `:is()` or
 *  `:where()` is not keyed either, even with a class inside or beside it (traced on CI). */
const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const selectors = [...css.matchAll(/([^{}@;]+)\{[^{}]*\}/g)]
  .flatMap((m) => m[1]!.split(/,(?![^()]*\))/))
  .map((s) => s.replace(/\s+/g, " ").trim());

/** The compound just before the last sibling combinator, when the selector ends in that combinator
 *  and a bare `*` (a pseudo-element after it is the same subject). */
function compoundBeforeBareSibling(selector: string): string | null {
  const m = /^(.*?)\s*[+~]\s*\*(::?[\w-]+)?$/.exec(selector);
  if (!m) return null;
  let depth = 0, start = 0;
  const left = m[1]!;
  for (let i = 0; i < left.length; i++) {
    const c = left[i]!;
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && (c === " " || c === ">" || c === "+" || c === "~")) start = i + 1;
  }
  return left.slice(start);
}

/** The compound with its functional pseudo-classes taken out, nested parentheses and all. */
function withoutFunctions(compound: string): string {
  let out = "", depth = 0;
  for (let i = 0; i < compound.length; i++) {
    const c = compound[i]!;
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0) out += c;
  }
  return out.replace(/:[\w-]+/g, "");
}

const keyed = (compound: string) => !/:(is|where)\(/.test(compound) && /[.#[]/.test(withoutFunctions(compound));

describe("sibling rules", () => {
  it("never end in a sibling combinator and a bare * after a compound Chrome cannot key", () => {
    const unkeyed = selectors.filter((s) => {
      const compound = compoundBeforeBareSibling(s);
      return compound !== null && !keyed(compound);
    });
    expect(unkeyed).toEqual([]);
  });

  it("finds the shapes it is meant to refuse", () => {
    expect(compoundBeforeBareSibling(".a > * + *")).toBe("*");
    expect(compoundBeforeBareSibling(".a :is(h1, h2, h3) + *")).toBe(":is(h1, h2, h3)");
    expect(compoundBeforeBareSibling(".a > * + *::before")).toBe("*");
    expect(keyed(":is(h1, h2, h3)")).toBe(false);
    expect(keyed(":is(h1, h2, h3):where(.md-heading)")).toBe(false);
    expect(keyed(":is(h1, h2, h3).md-heading")).toBe(false);
    expect(keyed("h1")).toBe(false);
    expect(keyed(":not(.md-heading)")).toBe(false);
    expect(keyed(".md-heading")).toBe(true);
    expect(keyed(".subagent-brief-head")).toBe(true);
    expect(compoundBeforeBareSibling(".a > :where(:not(:first-child))")).toBeNull();
  });
});
