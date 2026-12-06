import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readTokens, rendererDir } from "./test-utils/read-styles";

/* The owner, 12-05, on a space's Sessions, Skills and settings pages: "NO GLASS INPUTS OR BUTTONS",
   and a hovered row "slightly transparent, not fully full". Over a page's wall the fills turn solid
   (main.css, "Over a wall"), so a hover on `--fill-2` is the solid step he circled; `--hover` and
   `--hover-2` are the same rungs resolved on :root, where they stay tints of the ink. */

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const sheet = (name: string) => strip(readFileSync(join(rendererDir(), "styles", name), "utf8"));
const FILES = ["space-profile-pages.css", "settings-pages.css"];

type Rule = { file: string; selectors: string[]; body: string };
const rulesOf = (file: string): Rule[] => [...sheet(file).matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
  file,
  selectors: m[1]!.split(/,(?![^()]*\))/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));
const RULES = FILES.flatMap(rulesOf);

const declared = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());
const rulesFor = (sel: string) => RULES.filter((r) => r.selectors.includes(sel));
/** What a selector's own rules set `prop` to, last one winning. */
const value = (sel: string, prop: string) => rulesFor(sel).flatMap((r) => declared(r.body, prop)).at(-1);

/** The controls and rows these pages draw: the search fields and their buttons, the Sessions toolbar,
 *  the pages' buttons and rows. */
const CONTROL = /\.(sf-search|space-sessions|sf-btn|sp-btn|sf-set|sp-set|sf-skill)/;
/** Whether the selector styles one of those controls itself, not something drawn inside one (a
 *  slider's knob in a settings row keeps the knob's own lift). */
const isControl = (sel: string) => CONTROL.test(sel.split(/ (?![^()]*\))/).at(-1)!);

describe("a space's pages draw flat controls", () => {
  it("lays no blur, sheen or raised edge on a control", () => {
    const glassy = RULES.filter((r) => r.selectors.some(isControl)).flatMap((r) => {
      const bad = [
        ...declared(r.body, "(?:-webkit-)?backdrop-filter").filter((v) => v !== "none"),
        ...declared(r.body, "background(?:-image)?").filter((v) => /gradient\(/.test(v)),
        ...declared(r.body, "box-shadow").filter((v) => v !== "none" && !/^var\(--shadow-(control-fill|button-edge|float)\)$/.test(v)),
      ];
      return bad.map((v) => `${r.selectors.join(", ")}: ${v}`);
    });
    expect(glassy).toEqual([]);
  });

  it("takes the painted edge off the plain buttons controls.css raises", () => {
    for (const sel of [":root[data-squircle] .sp-btn.secondary:not(:disabled)",
      ":root[data-squircle] .space-sessions .btn:is(.space-sessions-new, .space-sessions-restore):not(:disabled)"]) {
      expect(value(sel, "--sq-ring"), sel).toBe("transparent");
      expect(value(sel, "--sq-light"), sel).toBe("transparent");
      expect(value(sel, "box-shadow"), sel).toBe("none");
    }
  });
});

describe("a space's pages lighten by a tint of the ink", () => {
  it("lights a row with --hover and a filled control with --hover-2", () => {
    const rows = [
      ".space-sessions .space-sessions-row:is(:hover, [data-hit])",
      ".space-sessions .space-sessions-agents:hover",
      ".space-sessions .space-sessions-actions .icon-btn:hover",
      ".sf-skill:hover", "button.sf-set:hover", ".sf-btn.ghost:hover",
      "button.sp-set:hover", ".sp-btn.ghost:hover:not(:disabled)",
    ];
    for (const sel of rows) expect(value(sel, "background"), sel).toBe("var(--hover)");
    const filled: [string, string][] = [
      [".sf-search-field:hover", "background-color"],
      [".sf-search-action:hover", "background-color"],
      [".sf-btn.secondary:hover:not(:disabled)", "background"],
      [".sp-btn.secondary:hover:not(:disabled)", "background"],
      [".space-sessions-toolbar .space-sessions-search:hover:not(:focus-within)", "background"],
      [":root[data-squircle] .space-sessions-toolbar .space-sessions-search:hover:not(:focus-within)", "--sq-fill"],
      [".space-sessions .btn:is(.space-sessions-new, .space-sessions-restore):hover:not(:disabled)", "--fill"],
    ];
    for (const [sel, prop] of filled) expect(value(sel, prop), sel).toBe("var(--hover-2)");
  });

  it("leaves no hover in these files on a fill a wall turns solid", () => {
    const solid = RULES.filter((r) => r.selectors.some((s) => isControl(s) && /:hover/.test(s)))
      .flatMap((r) => ["background", "background-color", "--fill", "--sq-fill"].flatMap((p) => declared(r.body, p)))
      .filter((v) => /var\(--fill-[123]\)/.test(v));
    expect(solid).toEqual([]);
  });

  it("resolves the hover tokens on :root, out of reach of the wall's solid fills", () => {
    /* A token declared under the wall's host would resolve there, after the fills went solid. */
    const tokens = strip(readTokens());
    const where = [...tokens.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /(?:^|;)\s*--hover(?:-2)?:/.test(m[2]!)).map((m) => m[1]!.trim());
    expect(where.length).toBeGreaterThan(0);
    for (const sel of where) expect(sel).toMatch(/^:root(\[[^\]]+\])*$/);
  });
});

describe("the Sessions toolbar is one row", () => {
  it("sets the view, the search and New session on one line at one height", () => {
    expect(value(".space-sessions-toolbar", "display")).toBe("flex");
    expect(value(".space-sessions-toolbar", "align-items")).toBe("center");
    expect(value(".space-sessions-toolbar .seg", "--seg-h")).toBe("var(--h-md)");
    expect(value(".space-sessions-toolbar .space-sessions-search", "flex")).toBe("1 1 0");
  });
});
