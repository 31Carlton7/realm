import { describe, expect, it } from "vitest";
import { DEFAULT_FONTS, fontVars } from "@realm/ui/src/fonts";
import { readTokenFixture, readTokens } from "../test-utils/read-styles";

type Mode = "light" | "dark";
type Tokens = Record<string, string>;

function rulesFor(css: string): CSSRule[] {
  const style = document.createElement("style");
  style.textContent = css.replace(/^@(?:import|custom-variant) .*;$/gm, "");
  document.head.appendChild(style);
  try {
    return Array.from(style.sheet!.cssRules);
  } finally {
    style.remove();
  }
}

function declarations(rules: CSSRule[], selectors: string[]): Tokens {
  const tokens: Tokens = {};
  for (const rule of rules) {
    if (rule.type !== CSSRule.STYLE_RULE) continue;
    const { selectorText, style } = rule as CSSStyleRule;
    if (!selectorText.split(",").some((selector) => selectors.includes(selector.trim()))) continue;
    for (let i = 0; i < style.length; i++) {
      const name = style[i]!;
      tokens[name] = style.getPropertyValue(name).replace(/\s+/g, " ").trim();
    }
  }
  return tokens;
}

function palette(rules: CSSRule[], mode: Mode): Tokens {
  return {
    ...declarations(rules, [":root"]),
    ...declarations(rules, [`html[data-mode="${mode}"]`, `:root[data-mode="${mode}"]`]),
  };
}

function reducedMotion(rules: CSSRule[]): Tokens {
  const media = rules.find((rule) => rule.type === CSSRule.MEDIA_RULE && (rule as CSSMediaRule).conditionText === "(prefers-reduced-motion: reduce)") as CSSMediaRule;
  return declarations(Array.from(media.cssRules), [":root"]);
}

const app = rulesFor(readTokens());
const approved = rulesFor(readTokenFixture());

/** Where the app leaves the fixture on purpose. The approved buttons write white on the light accent,
 *  and white on the fixture's #3a83f7 is 3.6:1, so the app's light fill is deeper. Controls and the
 *  selected tab are flat, with no bevel (the owner, 12-05). */
const flat = { "--shadow-tab": "none", "--shadow-control": "none", "--shadow-control-fill": "none" };
const departures: Record<Mode, Tokens> = { light: { "--accent-fill": "#216adc", ...flat }, dark: flat };
/** The window's frame has a lift of its own, lighter than the fixture's and with no lit top (the
 *  owner, 12-04 and 12-24), and the panes take `--pane-corner`, the Mac's curve at 8 pt, in place of the fixture's `--sq-frame` (12-24).
 *  `frame-lift.test.ts` and `frame-corner.test.ts` hold them. */
const own = new Set(["--shadow-frame", "--sq-frame"]);

describe("Realm 3.0 desktop tokens", () => {
  it.each(["light", "dark"] as const)("matches the approved %s palette and scales", (mode) => {
    const expected = { ...palette(approved, mode), ...departures[mode] };
    const actual = palette(app, mode);
    const weights: Record<string, string> = {
      "--t-micro": "--w-label",
      "--t-title-s": "--w-title",
      "--t-title": "--w-title",
      "--t-display": "--w-title",
    };
    for (const [name, value] of Object.entries(expected)) {
      if (own.has(name)) continue;
      if (name.startsWith("--t-")) {
        // The renderer keeps size and leading separate for independent font preferences.
        const weight = actual[weights[name] ?? "--w-body"];
        expect(`${weight} ${actual[name]}/${actual[`${name}-line`]} var(--font-ui)`, name).toBe(value);
      } else if (name === "--ring-focus") {
        expect(actual[name]?.replace("var(--focus-width)", actual["--focus-width"]!), name).toBe(value);
      } else if (name.startsWith("--") || name === "color-scheme") {
        expect(actual[name], name).toBe(value);
      }
    }
  });

  it("uses the approved fonts after applying the default preferences", () => {
    const expected = palette(approved, "light");
    const defaults = fontVars(DEFAULT_FONTS);
    for (const name of ["--font-ui", "--font-mono"]) {
      expect(defaults[name], name).toBe(expected[name]);
    }
  });

  it("keeps the approved tracking for body, titles and keycaps", () => {
    const actual = palette(app, "light");
    expect(actual["--t-tracking-body"]).toBe("0");
    expect(actual["--t-tracking-title"]).toBe(declarations(approved, ["h1"])["letter-spacing"]);
    expect(actual["--t-tracking-micro"]).toBe(declarations(approved, [".kbd"])["letter-spacing"]);
  });

  it("matches the reduced-motion token overrides", () => {
    expect(reducedMotion(app)).toEqual(reducedMotion(approved));
  });
});
