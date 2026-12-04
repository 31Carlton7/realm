import { describe, expect, it } from "vitest";
import { contrast, hexToOklch, parseOklch as parse, type Oklch } from "@realm/contracts";
import { accentFill, FILL_BUDGET, ON_ACCENT_TARGET, WHITE } from "./accent-fill";
import { CONTRAST_FLOOR, THEMES, themeVars } from "./themes";
import type { Mode } from "./theme";

const DELTAS = ["--accent-hover-delta", "--accent-press-delta"] as const;

const faces = (): [string, Mode][] =>
  THEMES.flatMap((t) => (["dark", "light"] as const).filter((m) => t[m]).map((m) => [t.name, m] as [string, Mode]));

describe("a word on a filled accent control reads at AA", () => {
  it.each(faces())("%s %s: the label clears 4.5 : 1 on the fill, its hover and its press", (name, mode) => {
    const v = themeVars(name, mode);
    const label = parse(v["--on-accent"]!);
    const fill = parse(v["--accent-fill"]!);
    for (const delta of [0, ...DELTAS.map((token) => Number(v[token]))]) {
      expect(contrast(label, { ...fill, l: fill.l + delta }), `${name}/${mode}`).toBeGreaterThanOrEqual(CONTRAST_FLOOR.onAccent);
    }
  });

  it.each(faces())("%s %s: the label on a destructive button clears 4.5 : 1 at rest, hover and press", (name, mode) => {
    const v = themeVars(name, mode);
    const label = parse(v["--on-danger"]!);
    for (const token of ["--danger-fill", "--danger-fill-hover", "--danger-fill-press"]) {
      expect(contrast(label, parse(v[token]!)), `${name}/${mode} ${token}`).toBeGreaterThanOrEqual(CONTRAST_FLOOR.onAccent);
    }
  });

  it("under a dark label keeps the exact accent, and a press brightens instead of darkening", () => {
    // Black on #3a83f7 is 5.8 : 1. Darkening that for a press, as a white-label button does, takes
    // it to 3.7. THE mutant: flip `away` in accentFill and this press goes dark.
    const accent = hexToOklch("#3a83f7");
    const f = accentFill(accent, { dark: { l: 0, c: 0, h: 0 }, prefer: "dark" });
    expect(f.fill.l).toBeCloseTo(accent.l, 3);
    expect(f.label.l).toBe(0);
    expect(f.press.l).toBeGreaterThan(f.hover.l);
    expect(f.hover.l).toBeGreaterThan(f.fill.l);
  });
});

describe("any accent a user picks gets a label that reads on it", () => {
  const dark = hexToOklch("#17181a");
  const sweep: Oklch[] = [];
  for (let l = 0.2; l <= 0.96; l += 0.04) for (let h = 0; h < 360; h += 30) for (const c of [0, 0.06, 0.12, 0.2]) sweep.push({ l, c, h });

  it("clears the target on rest, hover and press, whatever the hue and lightness", () => {
    for (const accent of sweep) {
      const f = accentFill(accent, { dark });
      const at = JSON.stringify(accent);
      expect(contrast(f.label, f.fill), at).toBeGreaterThanOrEqual(ON_ACCENT_TARGET);
      expect(contrast(f.label, f.hover), at).toBeGreaterThanOrEqual(ON_ACCENT_TARGET);
      expect(contrast(f.label, f.press), at).toBeGreaterThanOrEqual(ON_ACCENT_TARGET);
      // Away from the label wherever the axis has room, so each state reads at least as well as rest.
      if (f.fill.l > 0.1 && f.fill.l < 0.9) {
        expect(contrast(f.label, f.hover), at).toBeGreaterThanOrEqual(contrast(f.label, f.fill));
        expect(contrast(f.label, f.press), at).toBeGreaterThanOrEqual(contrast(f.label, f.hover));
      }
      // The three states are distinguishable fills, not one colour three times.
      expect(Math.abs(f.hover.l - f.fill.l), at).toBeGreaterThan(0.03);
      expect(Math.abs(f.press.l - f.fill.l), at).toBeGreaterThan(0.08);
      // The fill is still the accent's colour: only its lightness moves.
      expect([f.fill.c, f.fill.h], at).toEqual([accent.c, accent.h]);
    }
  });

  it("keeps white for as long as the fill stays within the budget of the accent, and goes dark past it", () => {
    // Realm's own dark blue keeps a white label on a fill 0.136 deeper.
    const realm = accentFill(hexToOklch("#3d9aff"), { dark });
    expect(realm.label).toEqual(WHITE);
    expect(hexToOklch("#3d9aff").l - realm.fill.l).toBeLessThanOrEqual(FILL_BUDGET);
    // Dracula's lavender would need to sink past the budget to carry white: the label goes dark.
    const dracula = accentFill(hexToOklch("#bd93f9"), { dark });
    expect(dracula.label).toEqual(dark);
    expect(dracula.fill.l).toBeCloseTo(hexToOklch("#bd93f9").l, 3);
  });
});
