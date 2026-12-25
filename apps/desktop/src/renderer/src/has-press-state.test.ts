import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readStyles, rendererDir } from "./test-utils/read-styles";

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");

/** The argument of every `:has()` in the stylesheets, read to its balancing parenthesis. */
function hasArguments(text: string): string[] {
  const found: string[] = [];
  for (let at = text.indexOf(":has("); at >= 0; at = text.indexOf(":has(", at + 1)) {
    let depth = 0;
    for (let i = at + 4; i < text.length; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) { found.push(text.slice(at + 5, i)); break; }
    }
  }
  return found;
}

/* Press tracking marks whatever control is pressed, anywhere in the app. A `:has()` that asks about a
   press makes Chromium recheck every element that rule could match on every press: the Library row
   rule did, and a press beside an open Documents home restyled about 20k elements instead of 2k.
   Mark the element to be styled instead (press-tracking.ts, `data-press-row`). */
it("asks no :has() about a press", () => {
  expect(hasArguments(":has(> .a:is([data-pressed], :active)) x:has(+ .b)")).toEqual(["> .a:is([data-pressed], :active)", "+ .b"]);
  const pressed = hasArguments(css).filter((arg) => /\[data-pressed\]|\[data-press-tracking\]|:active(?![\w-])/.test(arg));
  expect(pressed).toEqual([]);
});

it("fills a Library row from the row's own press mark", () => {
  expect(css).toContain(".library-items :is(.li, .gi)[data-pressed] { background: var(--library-fill-3); }");
});

/* THE mutant: a row-wide `.library-open` without `data-press-row`, whose row then never fills. */
it("marks every row-wide Library button as pressing its row", () => {
  const files = (readdirSync(rendererDir(), { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
  const tags = files.flatMap((f) => readFileSync(join(rendererDir(), f), "utf8").match(/<button\b[^>]*className="library-open"[^>]*>/g) ?? []);
  expect(tags.length).toBeGreaterThanOrEqual(2);
  for (const tag of tags) expect(tag).toContain('data-press-row=""');
});
