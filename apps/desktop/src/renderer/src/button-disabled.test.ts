import { describe, expect, it } from "vitest";
import { THEMES, themeModes } from "@realm/ui";
import { CONTRAST_FLOOR, themeVars } from "@realm/ui/src/themes";
import { parseOklch, srgb, srgbLuminance } from "@realm/contracts";
import { readStyles } from "./test-utils/read-styles";

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1]!.split(/,(?![^()]*\))/).map((s) => s.replace(/\s+/g, " ").trim()),
  body: m[2]!,
}));

/** The value a disabled primary ends up with for `prop`: the rules that reach it, most specific
 *  last, the way the cascade settles it. */
function settled(prop: string): string | null {
  const chain = ["button:disabled", ".btn:disabled", ".btn:is(.primary, .danger):disabled"];
  let value: string | null = null;
  for (const sel of chain) {
    for (const r of RULES.filter((x) => x.selectors.includes(sel))) {
      const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+)`).exec(r.body);
      if (m) value = m[1]!.trim();
    }
  }
  return value;
}

/** Contrast of `ink` drawn at `alpha` over `ground`, composited the way the screen does it. */
function drawnContrast(ink: string, ground: string, alpha: number): number {
  const fg = srgb(parseOklch(ink)), bg = srgb(parseOklch(ground));
  const mixed = fg.map((c, i) => c * alpha + bg[i]! * (1 - alpha));
  const a = srgbLuminance(mixed), b = srgbLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const bodyOf = (selector: string) =>
  RULES.filter((r) => r.selectors.includes(selector)).map((r) => r.body.replace(/\s+/g, " ").trim()).join(" ");

/* An ordinary disabled button steps down to --fill-1 with its hairline and goes unpainted. The Review
   with… body is the one that keeps its shape when it cannot run, because the chevron on it still
   works (design.md). THE MUTANTS: the body left on the ordinary disabled fill and edge, and the
   painted surface dropped from it. */
describe("a disabled Review with… body keeps its fill and its curve", () => {
  it("an ordinary disabled button is still the quieter, unpainted one", () => {
    expect(bodyOf(".btn:not(.ghost, .icon):disabled")).toContain("--fill: var(--fill-1)");
    expect(bodyOf(":root[data-squircle] :is(.btn:not(.ghost, .icon), .sp-btn.secondary):not(:disabled)")).toContain("paint(rl-squircle)");
  });

  it("the body stays on the resting fill, painted on its curve, and only its words grey", () => {
    const body = bodyOf(".cr-review-with > .cr-review-run:disabled");
    expect(body).toContain("opacity: 1");
    expect(body).toContain("--fill: var(--fill-2)");
    expect(body).toContain("box-shadow: var(--shadow-control)");
    const painted = bodyOf(":root[data-squircle] .cr-review-with > .cr-review-run:disabled");
    expect(painted).toContain("background: paint(rl-squircle)");
    expect(painted).toContain("--sq-fill: var(--fill)");
    expect(painted).toContain("--sq-radius-top: var(--btn-r)");
    expect(painted).toContain("--sq-radius-bottom: var(--btn-r)");
    expect(painted).toContain("--sq-ring: var(--control-ring)");
    expect(painted).toContain("box-shadow: var(--control-drop)");
    expect(bodyOf(".cr-review-run:disabled > *")).toContain("opacity: var(--cr-run-dim, .45)");
  });
});

describe("a disabled primary keeps its label", () => {
  it("is dimmed once, not twice", () => {
    /* MN-03: the faint label AND the 45% every disabled button takes, so "Create" on an empty New
       space sheet measured about 1.5:1. THE MUTANT: the `opacity: 1` taken off `.btn:is(.primary, .danger):disabled`. */
    expect(settled("color")).toBe("var(--ink-3)");
    expect(Number(settled("opacity") ?? 1)).toBe(1);
  });

  it("reads at the quiet tier's floor on its own fill, in every theme and mode", () => {
    const alpha = Number(settled("opacity") ?? 1);
    const misses: string[] = [];
    for (const t of THEMES) {
      for (const mode of themeModes(t.name)) {
        const v = themeVars(t.name, mode);
        if (!v["--ink-3"]?.startsWith("oklch") || !v["--prompter-ground"]?.startsWith("oklch")) continue;
        const ratio = drawnContrast(v["--ink-3"], v["--prompter-ground"], alpha);
        if (ratio < CONTRAST_FLOOR.ink3) misses.push(`${t.name} ${mode}: ${ratio.toFixed(2)}`);
      }
    }
    expect(misses).toEqual([]);
  });
});
