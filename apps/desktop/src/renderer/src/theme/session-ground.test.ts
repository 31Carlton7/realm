import { describe, expect, it } from "vitest";
import { readStyles } from "../test-utils/read-styles";

/* The owner, 12-06: the sub-agent viewer, the Documents pane's two strips, the machine viewer and the
   terminal were "a bit darker" than the session pane. The session's ground is the one sheet
   `.main::before` lays under every pane, so each of these matches it by painting nothing over that
   sheet: no fill, no page, no canvas, and no second copy of the sheet's own see-through ground, which
   composites darker than the one under the session. `session-ground-live.mjs` measures the pixels. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));

/** Every rule whose selector ends on `surface` itself, under any ancestor, state or attribute. */
const rulesFor = (surface: string) =>
  RULES.filter((r) => r.selectors.some((s) => new RegExp(`(^|[\\s>])${surface.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\[[^\\]]*\\]|:[\\w-]+(\\([^)]*\\))?)*$`).test(s)));

const declared = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());

const grounds = (surface: string) =>
  rulesFor(surface).flatMap((r) => [...declared(r.body, "background"), ...declared(r.body, "background-color")]);

const SURFACES = [
  ".subagent-view",
  ".documents-pane",
  ".documents-topbar",
  ".documents-tabs",
  ".documents-head",
  ".machine-screen",
  ".terminal-pane",
  ".terminal-host",
  ".session-tui",
];

/** Over a wallpaper the Documents strips take the canvas instead (12-17, below). */
const OVER_A_WALL = ".page-wall-host:has(> .hero-backdrop)";

describe("the surfaces beside a session stand on the session's ground (12-06)", () => {
  for (const surface of SURFACES) {
    it(`${surface} paints no ground of its own`, () => {
      // THE MUTANTS: `.subagent-view` back on `--fill-1-solid`, the Documents strips on
      // `--tabs-ground`, the machine's well on `--fill-1`, or any of them on `var(--pane-ground)`.
      const values = rulesFor(surface)
        .filter((r) => !r.selectors.every((s) => s.includes(OVER_A_WALL)))
        .flatMap((r) => [...declared(r.body, "background"), ...declared(r.body, "background-color")]);
      for (const value of values) expect(value, `${surface} background`).toMatch(/^(none|transparent)$/);
      for (const r of rulesFor(surface)) expect(r.body, `${surface}: ${r.selectors.join(", ")}`).not.toMatch(/backdrop-filter:\s*(?!none)/);
    });
  }

  it("the Agents tab paints nothing under a sub-agent it has open, unless the session stands on a wallpaper", () => {
    // THE MUTANT: the viewer cleared over the tab's canvas, which is still opaque at pane 0.
    expect(grounds(".subagents:not([data-over-wall]):has(> .subagent-view)")).toEqual(["none"]);
  });

  it("over a wallpaper the Agents tab keeps the canvas under a sub-agent it has open, the session pane's ground (12-18)", () => {
    // The owner, 12-18: one sub-agent open beside a session on a wallpaper showed the desktop through
    // it at pane 0, while the session's wall is laid on the canvas. THE MUTANTS: the clearing rule
    // back on every tab (`.subagents:has(> .subagent-view)`), or the tab's own ground off the canvas.
    const own = RULES.filter((r) => r.selectors.includes(".subagents"));
    expect(own.flatMap((r) => [...declared(r.body, "background"), ...declared(r.body, "background-color")])).toEqual(["var(--canvas)"]);
    const clearing = RULES.filter((r) => r.selectors.some((s) => s.startsWith(".subagents") && s.includes(":has(> .subagent-view)")));
    expect(clearing.length).toBeGreaterThan(0);
    for (const r of clearing) for (const s of r.selectors) expect(s, "a rule that clears the tab under a sub-agent").toContain(":not([data-over-wall])");
  });

  it("the pinned terminal dock shows the session's ground, and the floating one keeps the canvas over the transcript", () => {
    expect(grounds(".terminal-dock[data-pinned]")).toEqual(["none"]);
    expect(rulesFor(".pane-dock").flatMap((r) => declared(r.body, "background"))).toContain("var(--canvas)");
  });

  it("the page under the Documents strips is still the canvas", () => {
    // THE MUTANT: the canvas taken off the pane and given to nothing, so a document reads on the
    // desktop at pane translucency 0.
    expect(grounds(".documents-body")).toEqual(["var(--canvas)", "var(--canvas)"]);
  });
});

describe("over a wallpaper the Documents strips take the canvas, the session pane's ground (12-17)", () => {
  // The owner, 12-17: the strips are the session pane's colour and the page's, with no dot of the wall.
  // THE MUTANTS: the rule deleted, so both strips show the wall again; either strip on the panel
  // strip's `--tabs-ground`, the first reading of the ask.
  for (const surface of [".documents-head", ".documents-tabs"]) {
    it(`${surface} takes the canvas over a wall, as the page under it does`, () => {
      expect(grounds(`:root:root ${OVER_A_WALL} ${surface}`)).toEqual(["var(--canvas)"]);
      expect(grounds(`:root:root ${OVER_A_WALL} ${surface}`)).toEqual(grounds(`:root:root ${OVER_A_WALL} .documents-body`));
    });
  }

  it("the open files' active pill is the fill step dark mode uses, not the canvas the row now stands on", () => {
    // THE MUTANTS: the rule deleted, so light mode's `--tab-on` (the canvas) vanishes into the row;
    // the value set to `var(--canvas)`.
    const values = rulesFor(`:root:root ${OVER_A_WALL} .documents-tabs`).flatMap((r) => declared(r.body, "--tab-on"));
    expect(values).toEqual(["var(--fill-3)"]);
  });
});
