import { describe, expect, it } from "vitest";
import { REALM_SEED, THEMES, deriveVars, seedFor, themeModes } from "@realm/ui";
import { readStyles, readTokens } from "../test-utils/read-styles";

/* The owner, 12-05: the image viewer's dotted canvas and the simulator view stand on the theme's own
   background, never a grey or a see-through ground, in light and dark. The dots stay. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = readTokens().replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));

/** Every rule whose selector ends on `surface` itself, under any ancestor, state or attribute. */
const rulesFor = (surface: string) =>
  RULES.filter((r) => r.selectors.some((s) => new RegExp(`(^|\\s)${surface.replace(/[.[\]]/g, "\\$&")}(\\[[^\\]]*\\]|:[\\w-]+(\\([^)]*\\))?)*$`).test(s)));

const declared = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());

/** A colour that lets nothing through and is not a hand-written grey. */
function isSolid(value: string): boolean {
  const v = value.trim();
  if (/transparent|color-mix/.test(v)) return false;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return true;
  const alpha = /\/\s*([\d.]+)(%?)\s*\)$/.exec(v);
  if (/^(oklch|rgb|hsl|lab|oklab)\(/.test(v)) return !alpha || Number(alpha[1]) / (alpha[2] ? 100 : 1) >= 1;
  return false;
}

const faces = THEMES.flatMap((t) => themeModes(t.name).map((mode) => ({ name: t.name, mode })));

describe("the image viewer's canvas and the simulator stand on the theme's background (12-05)", () => {
  it("--canvas is solid in the token files and in every theme's light and dark face", () => {
    const written = [...tokens.matchAll(/(?:^|[;{\s])--canvas:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(written.length).toBeGreaterThan(1);
    for (const v of written) expect(isSolid(v), `--canvas: ${v}`).toBe(true);
    for (const { name, mode } of faces) {
      const vars = deriveVars(seedFor(name, mode, {}) ?? REALM_SEED[mode], mode) as Record<string, string>;
      if (vars["--canvas"] !== undefined) expect(isSolid(vars["--canvas"]), `${name}/${mode}: ${vars["--canvas"]}`).toBe(true);
    }
  });

  it("the viewer's canvas fills with --canvas, keeps its dots, and nothing restyles its ground", () => {
    const rules = rulesFor(".media-viewer-canvas");
    // THE MUTANT: deleting `background-color: var(--canvas)` leaves the canvas on the frame's grey.
    expect(rules.flatMap((r) => declared(r.body, "background-color"))).toEqual(["var(--canvas)"]);
    expect(rules.flatMap((r) => declared(r.body, "background-image"))).toEqual([expect.stringMatching(/^radial-gradient\(circle, var\(--viewer-dot\)/)]);
    for (const r of rules) {
      expect(declared(r.body, "background"), r.selectors.join(", ")).toEqual([]);
      expect(r.body, r.selectors.join(", ")).not.toMatch(/backdrop-filter|opacity:/);
    }
  });

  it("the simulator pane fills with --canvas, and the stage inside it paints nothing over that", () => {
    // THE MUTANT: `.sim-pane`'s background back to nothing leaves it on the see-through pane ground.
    expect(rulesFor(".sim-pane").flatMap((r) => declared(r.body, "background"))).toEqual(["var(--canvas)"]);
    for (const r of rulesFor(".sim-pane")) expect(r.body).not.toMatch(/backdrop-filter/);
    for (const surface of [".sim-stage", ".sim-screen"]) {
      for (const r of rulesFor(surface)) {
        expect(r.body, `${surface}: ${r.selectors.join(", ")}`).not.toMatch(/backdrop-filter|background(-color)?:/);
      }
    }
  });
});
