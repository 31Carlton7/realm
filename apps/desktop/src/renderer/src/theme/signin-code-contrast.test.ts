import { describe, expect, it } from "vitest";
import { CONTRAST_FLOOR, REALM_SEED, THEMES, deriveVars, themeModes, themeVars } from "@realm/ui/src/themes";
import { parseOklch, srgb, srgbLuminance } from "@realm/contracts";
import { readStyles } from "../test-utils/read-styles";

/* The sign-in code field (AccountSignIn.tsx) is a field on a panel: its own fill laid over the
   panel's, over a popover's canvas in the model picker or over a settings card in Settings. Its
   placeholder says what to paste, so it holds the secondary floor on that stacked ground, in every
   face. */

const stylesCss = readStyles();

/** The token a rule's `prop` reads, from the stylesheet itself. */
function tokenOf(selector: string, prop: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(stylesCss)?.[1];
  const token = body && new RegExp(`${prop}:\\s*var\\((--[\\w-]+)\\)`).exec(body)?.[1];
  if (!token) throw new Error(`${selector} sets no ${prop} token`);
  return token;
}

type Rgb = number[];
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [srgbLuminance(a), srgbLuminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** An `oklch(… / a)` fill laid over `ground`. */
const lay = (ground: Rgb, fill: string): Rgb => {
  const alpha = Number(/\/ ([\d.]+)\)/.exec(fill)?.[1] ?? 1);
  const top = srgb(parseOklch(fill));
  return ground.map((v, i) => v * (1 - alpha) + top[i]! * alpha);
};

const faces = THEMES.flatMap((t) => themeModes(t.name).map((mode) => ({
  label: `${t.name} ${mode}`, mode,
  vars: (t.name === "realm" ? deriveVars(REALM_SEED[mode], mode) : themeVars(t.name, mode)) as Record<string, string>,
})));

describe("the sign-in code field's placeholder", () => {
  const ink = tokenOf(".account-signin-code::placeholder", "color");
  const panel = tokenOf(".account-signin", "background");
  const field = tokenOf(".account-signin .account-signin-code", "background");

  /** The canvas at `alpha` over a ground already taken to the face's own pole: the window's material
   *  in dark, or a picture the backdrop has dimmed toward black (light: toward white). */
  const thinned = (alpha: number) => (vars: Record<string, string>, mode: "light" | "dark"): Rgb => {
    const pole = mode === "dark" ? 0 : 1;
    return lay([pole, pole, pole], vars["--canvas"]!.replace(/\)$/, ` / ${alpha})`));
  };

  it.each([
    ["the model picker's canvas", [] as string[], null],
    ["a settings card", ["--fill-1"], null],
    // The card in the prompter's place: the prompter's fill (its --fill-1 over 96% canvas in dark,
    // 96% canvas in light) and, over a picture in an empty session, the canvas at 84%.
    ["the prompter's fill", [], thinned(0.96)],
    ["the prompter's fill over a picture", [], thinned(0.84)],
  ] as const)("clears 3:1 on its field over %s, in every face", (_, under, base) => {
    // THE mutant: the placeholder back on --ink-3, 2.33:1 in dark and 2.64:1 in light on the picker.
    const misses = faces.flatMap(({ label, mode, vars }) => {
      // The prompter's fill lays a --fill-1 step over its canvas in dark only (colour.css).
      const steps = base && mode === "dark" ? ["--fill-1", ...under] : [...under];
      const start = base ? base(vars, mode) : srgb(parseOklch(vars["--canvas"]!));
      const ground = [...steps, panel, field].reduce<Rgb>((g, token) => lay(g, vars[token]!), start);
      const r = ratio(srgb(parseOklch(vars[ink]!)), ground);
      return r < CONTRAST_FLOOR.ink2 ? [`${label} ${r.toFixed(2)}`] : [];
    });
    expect(misses).toEqual([]);
  });
});
