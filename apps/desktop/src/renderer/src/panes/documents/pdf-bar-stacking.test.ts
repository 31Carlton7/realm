import { describe, expect, it } from "vitest";
import { readStyles } from "../../test-utils/read-styles";

/* #1131: ‹ and › did nothing under a real mouse. A page's text layer (z-index overlay) and link layer
   (z-index control) stacked in the same context as the PDF bar (z-index overlay), so wherever a page
   sat behind the bar, they were what a click hit. jsdom does no hit testing, so the rule that keeps
   them in their own context is pinned here; pdf-view-live.mjs presses the buttons for real. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const bodiesFor = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => m[1]!.split(",").map((s) => s.trim()).includes(sel))
  .map((m) => m[2]!);

describe("the PDF bar stays above the pages under it (#1131)", () => {
  it("the page layers raise themselves only inside the column", () => {
    // THE MUTANT: `isolation: isolate` dropped from .pdf-pages: the text and link layers rise over the bar.
    expect(bodiesFor(".textLayer").join(";")).toMatch(/z-index/);
    expect(bodiesFor(".pdf-links").join(";")).toMatch(/z-index/);
    expect(bodiesFor(".pdf-pages").join(";")).toMatch(/isolation:\s*isolate/);
  });
});
