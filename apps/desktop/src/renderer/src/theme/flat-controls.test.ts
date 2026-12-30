import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { indexedStyleFiles, readTokens, rendererDir } from "../test-utils/read-styles";

/* No glass on a control (the owner, 12-05: "NO GLASS INPUTS OR BUTTONS, I thought we've been through
   this"). A field, a button, an icon button, a pill, a chip, a tab or a segment is a plain fill, and
   under the pointer a lighter one. None of them blurs what is behind it, wears a gradient or masked
   border, lights its own top edge or casts a fall. Surfaces that are not controls (the prompter's
   card, menus, sheets, the transcript's panels) are design.md's business, not this file's. */

type Rule = { file: string; selector: string; body: string };

const splitSelectors = (list: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
};

const { imports } = indexedStyleFiles("styles");
const RULES: Rule[] = imports.flatMap((file) => {
  const css = readFileSync(join(rendererDir(), "styles", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
    splitSelectors(m[1]!).map((selector) => ({ file, selector, body: m[2]!.replace(/\s+/g, " ").trim() })));
});

/** Every value a custom property takes anywhere in the tokens or the stylesheets, so a shadow written
 *  as `var(--shadow-control)` is judged by what it paints in either face. */
const VALUES = new Map<string, string[]>();
for (const source of [readTokens(), ...RULES.map((r) => `{${r.body}}`)])
  for (const [, name, value] of source.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g))
    VALUES.set(name!, [...(VALUES.get(name!) ?? []), value!.trim()]);
const expand = (value: string, seen = new Set<string>()): string =>
  value.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\))*[^()]*))?\)/g, (_, name: string, fallback?: string) => {
    if (seen.has(name)) return "";
    const found = VALUES.get(name) ?? (fallback ? [fallback] : []);
    return found.map((v) => expand(v, new Set([...seen, name]))).join(", ");
  });

/** The subject of a selector, its last compound, names a control. */
const CONTROL = /(^|[\s>+~])(input|textarea|select|button)(?![\w-])|\.(?:[\w-]*-)?(?:btn|button|field|search|input|pill|chip|chips|seg|segment|segmented|toggle|tab|switch|more|action|choice)(?![\w-])|\.(?:icon-btn|search-glass|glass-more|search-action)(?![\w-])/;
const subject = (selector: string) => selector.replace(/::?[\w-]+(\([^()]*\))?$/, "").split(/\s*[\s>+~]\s*/).at(-1) ?? "";
const isControl = (selector: string) => CONTROL.test(` ${subject(selector)}`);

const decl = (body: string, prop: string) => [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1]!.trim());
const LIGHT = /rgba?\(\s*255[\s,]+255[\s,]+255|#fff\b|#ffffff|\bwhite\b/i;
/** A shadow layer that lifts: outside the box, and offset down or blurred rather than a ring. */
function falls(layer: string): boolean {
  if (/\binset\b/.test(layer)) return false;
  const [, y = 0, blur = 0] = layer.replace(/[\w-]+\((?:[^()]|\([^()]*\))*\)|#[\da-f]{3,8}\b/gi, " ").match(/-?[\d.]+/g)?.map(Number) ?? [];
  return y !== 0 || blur !== 0;
}

function treatments({ body }: Rule): string[] {
  const out: string[] = [];
  for (const value of [...decl(body, "backdrop-filter"), ...decl(body, "-webkit-backdrop-filter")])
    if (!/^(none)?$/.test(expand(value).trim())) out.push(`backdrop-filter: ${value}`);
  for (const value of decl(body, "border-image")) if (value !== "none") out.push(`border-image: ${value}`);
  if (/gradient\(/.test(body) && /(?:^|;)\s*(?:-webkit-)?mask-composite\s*:/.test(body)) out.push("a masked gradient border");
  if (/gradient\([^;]*\bborder-box\b/.test(body)) out.push("a gradient clipped to the border box");
  for (const prop of ["border", "border-top", "border-color", "border-top-color", "outline"])
    for (const value of decl(body, prop)) if (LIGHT.test(expand(value))) out.push(`a shine edge (${prop}: ${value})`);
  for (const prop of ["background", "background-image"])
    for (const value of decl(body, prop)) if (/gradient\(/.test(value) && LIGHT.test(value)) out.push(`a sheen (${prop}: ${value})`);
  for (const value of decl(body, "box-shadow")) {
    for (const layer of splitSelectors(expand(value))) {
      if (/\binset\b/.test(layer) && LIGHT.test(layer)) out.push(`an inner highlight (box-shadow: ${value})`);
      if (falls(layer)) out.push(`a raised fall (box-shadow: ${value})`);
    }
  }
  for (const value of decl(body, "--sq-light"))
    if (!/^(transparent|none)?$/.test(expand(value).trim())) out.push(`a painted lit top (--sq-light: ${value})`);
  return [...new Set(out)];
}


/** Things whose names read as controls but which keep their treatment on purpose, each with why. */
const KEPT = new Map<string, string>([
  [".switch::after", "a switch's knob keeps its short fall: white on the light off track is too small a step alone (design.md, Controls)"],
  [".mp-switch-pill::after", "the model picker's switch knob, for the same reason"],
  ['.slider-row input[type="range"]::-webkit-slider-thumb', "a slider's knob, white on its track like a switch's, for the same reason"],
  ['.sp-appearance .sp-set .slider-row input[type="range"]::-webkit-slider-thumb', "the same slider knob on the Appearance page"],
  [".sess-pill", "the session's status pill reports and takes no click; it shares the prompter's lift (design.md, Elevation)"],
  [".latex-agent-pill", "the agent's edit's pill floats over the scrolling source as the PDF's page bar beside it does, with its lift; only its Undo is a control"],
  ['.composer-dock[data-layout="lifted"] .prompter-stack', "what stacks over the prompter, a surface in the card's ground with the card's lift, not a control"],
  [".subagent-brief-chip", "a file a person picks up stands on the object lift, as files do everywhere (design.md, Surfaces)"],
  ["button.subagent-brief-chip:focus-visible", "the same file chip, with the focus ring added to its lift"],
  ['.terminal-prompter[data-layout="raised"] .tp-input', "the terminal view's raised prompter card, which keeps the prompter's lift"],
  [".cp-field", "the colour picker's field is HSV's square drawn: white to the hue across, the colour to black down, not a sheen"],
]);

describe("flat controls", () => {
  it("finds the controls it guards", () => {
    for (const sel of [".btn", ".icon-btn:hover", ".library-items .gi .glass-more"]) expect(isControl(sel), sel).toBe(true);
    for (const sel of [".composer", ".model-picker", ".btn svg", ".sheet-backdrop.wn-backdrop"]) expect(isControl(sel), sel).toBe(false);
  });

  it("gives no control a blur, a gradient border, an inner highlight or a fall", () => {
    const glassy = RULES
      .filter((rule) => !KEPT.has(rule.selector) && isControl(rule.selector))
      .flatMap((rule) => treatments(rule).map((what) => `${rule.file}: ${rule.selector} has ${what}`));
    expect(glassy).toEqual([]);
  });

  it("gives a file card and its thumbnail a flat fill with no lit edge", () => {
    // THE MUTANT: the thumbnail's `inset 0 0 0 0.5px rgb(255 255 255 / 0.12)` rim back in dark.
    const cards = RULES.filter((rule) => rule.file === "file-cards.css" && /(^|[\s:])\.fc(?![\w-])/.test(rule.selector));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.flatMap((rule) => decl(rule.body, "box-shadow").map((v) => `${rule.selector}: ${v}`))).toEqual([]);
    expect(cards.flatMap((rule) => treatments(rule).map((what) => `${rule.selector} has ${what}`))).toEqual([]);
  });

  it("keeps the control bevel tokens flat in both faces", () => {
    for (const name of ["--shadow-control", "--shadow-control-fill", "--control-drop", "--control-fill-drop"])
      expect(VALUES.get(name)?.filter((v) => v !== "none"), name).toEqual([]);
    for (const name of ["--control-ring", "--control-light", "--control-fill-ring", "--control-fill-light"])
      expect(VALUES.get(name)?.filter((v) => v !== "transparent"), name).toEqual([]);
  });
});
