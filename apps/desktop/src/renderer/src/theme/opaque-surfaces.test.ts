import { describe, expect, it } from "vitest";
import { REALM_SEED, THEMES, deriveVars, seedFor, themeModes } from "@realm/ui";
import { readStyles, readTokens } from "../test-utils/read-styles";

/* The owner, 12-05: "I don't want any more transparent elements in the app for now", glass included.
   The sidebar's column, the browser pane with its strip, and the edges beside them (the side panel's
   edge and the frame's rim) stand on a ground that cannot show the desktop, whatever the translucency
   sliders say and whichever look is on. The rail is not one of them and keeps the chrome's ground. */

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = readTokens().replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean),
  body: m[2]!.replace(/\s+/g, " ").trim(),
}));

/** Every rule that styles `surface`, under any ancestor or root attribute (a look, a mode, a theme). */
const rulesFor = (surface: string) => RULES.filter((r) => r.selectors.some((s) => s === surface || s.endsWith(` ${surface}`)));

const declared = (body: string, prop: string): string[] =>
  [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());

/** Split a layered background on its top-level commas. */
function layers(value: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) { out.push(value.slice(start, i).trim()); start = i + 1; }
  }
  out.push(value.slice(start).trim());
  return out;
}

/** A colour that can never let what is behind it through: a solid hex, or an oklch/rgb with no alpha
 *  under 1. A colour-mix with `transparent` is the see-through ground this test exists to refuse. */
function isOpaqueColour(value: string): boolean {
  const v = value.trim();
  if (/transparent|color-mix/.test(v)) return false;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return true;
  if (/^#([0-9a-f]{4}|[0-9a-f]{8})$/i.test(v)) return /f$|ff$/i.test(v);
  const alpha = /\/\s*([\d.]+)(%?)\s*\)$/.exec(v);
  if (/^(oklch|rgb|hsl|lab|oklab)\(/.test(v)) return !alpha || Number(alpha[1]) / (alpha[2] ? 100 : 1) >= 1;
  return false;
}

/** Every value a token takes in the token files, each mode and theme block included. */
const tokenValues = (name: string): string[] =>
  [...tokens.matchAll(new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`, "g"))].map((m) => m[1]!.trim());

const faces = THEMES.flatMap((t) => themeModes(t.name).map((mode) => ({ name: t.name, mode })));

/** A ground token is opaque if every value it is written with, and every value a theme derives for
 *  it, is a solid colour. */
function tokenIsOpaque(name: string): { ok: boolean; why: string[] } {
  const why: string[] = [];
  const written = tokenValues(name);
  if (written.length === 0) why.push(`${name} is never written in the tokens`);
  for (const v of written) if (!isOpaqueColour(v)) why.push(`${name}: ${v}`);
  for (const { name: theme, mode } of faces) {
    const vars = deriveVars(seedFor(theme, mode, {}) ?? REALM_SEED[mode], mode) as Record<string, string>;
    const v = vars[name];
    if (v !== undefined && !isOpaqueColour(v)) why.push(`${theme}/${mode} ${name}: ${v}`);
  }
  return { ok: why.length === 0, why };
}

/** The bottom layer of a background has to be opaque; layers drawn over it (a fill, a line) may be
 *  alphas, since they land on that solid base. */
function backgroundIsOpaque(value: string): string[] {
  const base = layers(value).at(-1)!;
  const token = /^var\((--[\w-]+)\)$/.exec(base)?.[1];
  if (token) return tokenIsOpaque(token).why;
  return isOpaqueColour(base) ? [] : [`base layer ${base}`];
}

const SURFACES: { surface: string; prop: "background" | "border" }[] = [
  { surface: ".sidebar::before", prop: "background" },
  { surface: ".browser-pane", prop: "background" },
  { surface: ".panel-edge", prop: "background" },
  { surface: ".panel-edge:hover", prop: "background" },
  { surface: ".panel-edge[data-resizing]", prop: "background" },
  { surface: ".workspace-frame::before", prop: "border" },
];

describe("opaque surfaces, for now (12-05)", () => {
  for (const { surface, prop } of SURFACES) {
    it(`${surface} has an opaque ${prop} in every rule that styles it, and no backdrop filter`, () => {
      const rules = rulesFor(surface);
      const painted = rules.flatMap((r) => declared(r.body, prop));
      expect(painted.length, `${surface} paints no ${prop}`).toBeGreaterThan(0);
      for (const value of painted) {
        const colour = prop === "border" ? value.replace(/^\S+\s+solid\s+/, "") : value;
        expect(backgroundIsOpaque(colour), `${surface} ${prop}: ${value}`).toEqual([]);
      }
      for (const r of rules) expect(r.body, `${surface}: ${r.selectors.join(", ")}`).not.toMatch(/backdrop-filter/);
    });
  }

  it("the browser pane's strip and rows paint nothing see-through over the pane's opaque face", () => {
    for (const surface of [".browser-chrome", ".browser-notice", ".browser-find"]) {
      for (const r of rulesFor(surface)) {
        expect(r.body, surface).not.toMatch(/backdrop-filter/);
        for (const value of declared(r.body, "background")) expect(backgroundIsOpaque(value), `${surface}: ${value}`).toEqual([]);
      }
    }
  });

  it("the Documents pane's strip and its row of open files stand on an opaque ground", () => {
    // THE MUTANTS: the row's ground back on `--chrome-ground` or `transparent`, or the strip left
    // unpainted over the title row's see-through chrome.
    const showing = ".panel:has(.pane-slot:not([hidden]) .documents-pane)";
    const grounds = RULES.filter((r) => r.selectors.includes(showing)).flatMap((r) => declared(r.body, "--tabs-ground"));
    expect(grounds).toHaveLength(1);
    expect(backgroundIsOpaque(grounds[0]!), `--tabs-ground: ${grounds[0]}`).toEqual([]);
    for (const surface of [`${showing} > .panel-bar`, ".documents-tabs"]) {
      const rules = RULES.filter((r) => r.selectors.includes(surface));
      expect(rules.flatMap((r) => declared(r.body, "background")), surface).toEqual(["var(--tabs-ground)"]);
      for (const r of rules) expect(r.body, surface).not.toMatch(/backdrop-filter/);
    }
    for (const r of rulesFor(".documents-tab")) expect(r.body, r.selectors.join(", ")).not.toMatch(/backdrop-filter/);
  });

  it("the see-through grounds are kept for when translucency returns, and the rail stays on the chrome", () => {
    expect(tokenIsOpaque("--sidebar-ground").ok).toBe(false);
    expect(tokenIsOpaque("--pane-ground").ok).toBe(false);
    expect(rulesFor(".app-rail").flatMap((r) => declared(r.body, "background"))).toContain("var(--chrome-ground)");
  });
});
