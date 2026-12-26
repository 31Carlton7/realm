import { describe, expect, it } from "vitest";
import { REALM_SEED, THEMES, deriveVars, seedFor, themeModes } from "@realm/ui";
import { readStyles, readTokens } from "../test-utils/read-styles";

/* The owner, 12-05: "I don't want any more transparent elements in the app for now", glass included.
   The sidebar's column, the browser pane with its strip, and the edges beside them (the side panel's
   edge and the frame's rim) stand on a ground that cannot show the desktop, whatever the translucency
   sliders say and whichever look is on. The chrome round the panes (the rail, the title row and the
   side panel's tabs) joined them on 12-21. */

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

/** Every value a token takes in the token files and the stylesheets, each mode and theme block included.
 *  A value that is just another token (`var(--canvas)`) stands for every value that token takes. */
const tokenValues = (name: string, seen = new Set<string>()): string[] => {
  if (seen.has(name)) return [];
  seen.add(name);
  const written = [tokens, css].flatMap((src) =>
    [...src.matchAll(new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`, "g"))].map((m) => m[1]!.trim()));
  return written.flatMap((v) => {
    const alias = /^var\((--[\w-]+)\)$/.exec(v)?.[1];
    return alias ? tokenValues(alias, seen) : [v];
  });
};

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
  { surface: ".main::before", prop: "border" },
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

  it("the title row is one opaque ground, whatever the side panel shows", () => {
    // The owner, 12-21: the session's half of the row read see-through beside the side panel's half
    // over Documents, which stood on the page. THE MUTANTS: the chrome back on a see-through ground;
    // any pane's bar in the row, or the side panel's over Documents, painting a ground of its own.
    expect(tokenIsOpaque("--chrome-ground")).toEqual({ ok: true, why: [] });
    expect(rulesFor(".app::before").flatMap((r) => declared(r.body, "background"))).toEqual(["var(--chrome-ground)"]);
    const bars = RULES.filter((r) => r.selectors.some((s) => s.includes(".panel") && s.endsWith("> .panel-bar") && !s.includes(":not([data-window-top])")));
    expect(bars.length).toBeGreaterThan(0);
    for (const r of bars) expect([...declared(r.body, "background"), ...declared(r.body, "background-color")], r.selectors.join(", ")).toEqual([]);
    for (const r of rulesFor(".documents-tab")) expect(r.body, r.selectors.join(", ")).not.toMatch(/backdrop-filter/);
  });

  /* Ask 7: the menus and popovers, the setup panel over first run's artwork, and the Documents pane
     go solid too. Each rule that styles the surface itself (any ancestor, any state or attribute on
     it) paints only an opaque ground, never a backdrop filter, and never a ground the translucency
     sliders drive. */
  const SLIDER_DRIVEN = /--(pane|sidebar|chrome)-ground|--(pane|ground)-alpha/;
  /** Rules whose last compound selector is `cls` itself, with or without states and attributes. */
  const rulesOn = (cls: string) => {
    const own = new RegExp(`(^|[\\s>+~])[^\\s>+~]*\\${cls}(?![\\w-])[^\\s>+~:]*(:(?!:)[^\\s>+~]*)?$`);
    return RULES.filter((r) => r.selectors.some((s) => own.test(s)));
  };
  function expectSolid(cls: string, mustPaint: boolean) {
    const rules = rulesOn(cls);
    expect(rules.length, `${cls} is never styled`).toBeGreaterThan(0);
    const painted = rules.flatMap((r) => [...declared(r.body, "background"), ...declared(r.body, "background-color")]);
    if (mustPaint) expect(painted.length, `${cls} paints no background`).toBeGreaterThan(0);
    for (const value of painted) {
      expect(value, `${cls} background: ${value}`).not.toMatch(SLIDER_DRIVEN);
      expect(backgroundIsOpaque(value), `${cls} background: ${value}`).toEqual([]);
    }
    for (const r of rules) expect(r.body, `${cls}: ${r.selectors.join(", ")}`).not.toMatch(/backdrop-filter:\s*(?!none)/);
  }

  it("every menu and popover stands on the popover's opaque ground", () => {
    // THE MUTANT: the dark model picker back on a 55% canvas with a blur behind it.
    expectSolid(".popover", true);
    for (const cls of [".menu", ".model-picker", ".mention-picker", ".skill-picker", ".subagents-chooser", ".code-file-prompt"]) {
      expectSolid(cls, false);
    }
    expect(tokenIsOpaque("--canvas").why).toEqual([]);
  });

  it("the squircle palette is painted on the canvas, not a tint", () => {
    // THE MUTANT: `--sq-fill` back on `--fill-1`, 5 % of the ink, which the transcript reads through.
    const fills = rulesFor(".palette").filter((r) => r.selectors.includes(":root[data-squircle] .palette")).flatMap((r) => declared(r.body, "--sq-fill"));
    expect(fills).toEqual(["var(--canvas)"]);
  });

  it("the tooltip and toasts stand on opaque grounds", () => {
    expectSolid(".tooltip", true);
    expectSolid(".toast", true);
    expect(tokenIsOpaque("--tooltip-bg").why).toEqual([]);
  });

  it("the setup panel over first run's artwork, and the pill beside it, are opaque", () => {
    // THE MUTANTS: the panel back on an 81% canvas, or its blur back.
    expectSolid(".onboarding", true);
    expectSolid(".onboarding-ready", true);
    for (const r of rulesFor(".composer-understrip").filter((r) => r.selectors.some((s) => s.includes("[data-onboarding-ready]")))) {
      for (const value of declared(r.body, "background")) expect(backgroundIsOpaque(value), value).toEqual([]);
      expect(r.body).not.toMatch(/backdrop-filter:\s*(?!none)/);
    }
  });

  it("the Documents pane's page stands on a solid ground whatever the pane slider says", () => {
    // THE MUTANT: the page left unpainted, so `.main::before`'s `--pane-ground` shows through.
    expectSolid(".documents-body", true);
    expectSolid(".documents-surface", false);
  });

  it("with the background Off the panes' sheet is the theme's canvas, solid in both faces, and the prompter with it (12-24)", () => {
    // THE MUTANT: the Off rule dropped, so a session, a page or a side pane shows the desktop again.
    const off = [...tokens.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.includes("[data-background-off]"));
    expect(off.flatMap((m) => m[1]!.split(",").map((sel) => sel.trim())))
      .toEqual(expect.arrayContaining([":root[data-background-off]", ':root[data-mode="light"][data-background-off]']));
    const body = off.map((m) => m[2]!.replace(/\s+/g, " ").trim()).join(";");
    expect(declared(body, "--pane-ground")).toEqual(["var(--canvas)"]);
    expect(declared(body, "--prompter-alpha")).toEqual(["100%"]);
    expect(tokenIsOpaque("--canvas").why).toEqual([]);
  });

  it("the see-through grounds are kept for when translucency returns, and the rail stays on the chrome", () => {
    expect(tokenIsOpaque("--sidebar-ground").ok).toBe(false);
    expect(tokenIsOpaque("--pane-ground").ok).toBe(false);
    expect(rulesFor(".app-rail").flatMap((r) => declared(r.body, "background"))).toContain("var(--chrome-ground)");
  });
});
