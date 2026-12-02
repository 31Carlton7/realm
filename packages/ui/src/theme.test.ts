import { describe, expect, it } from "vitest";
import { applyTheme, hexToHsl, hslToHex, spaceColor, clampPaneAlpha, DEFAULT_PANE_ALPHA, PANE_ALPHA_RANGE, paneAlphaFromGround, READING_PANE_ALPHA } from "./theme";
import { THEME_VARS } from "./themes";
import { DEFAULT_FONTS, FONT_VARS, fontVars } from "./fonts";
import { DEFAULT_GROUND_ALPHA, GROUND_ALPHA_RANGE, clampGroundAlpha } from "./theme";

/** Plan 9 W1 re-scope: the ink-grayscale palette generator is gone — surfaces, text tiers, accent,
 *  semantic colours and shadows are the Beautiful UI token set, static CSS in the renderer
 *  (theme/tokens.css + the styles.css bridge, pinned by styles.test.ts there). This module now owns
 *  exactly two things, and these tests cover exactly those: the contrast-clamped space colour, and
 *  the runtime application of `--space-identity` + `data-mode`. The old pins on `#1a1a1a` panels and
 *  `#f2f2f2` ink asserted values this module no longer produces. */

describe("hex/hsl roundtrip", () => {
  it("hslToHex(hexToHsl(x)) === x", () => { expect(hslToHex(hexToHsl("#7c6cff"))).toBe("#7c6cff"); });
});

describe("spaceColor (the one identity pixel, clamp rules unchanged from spec 2026-08-27 §3)", () => {
  it("keeps the space colour's hue (it is the identity pixel, not a recolour)", () => {
    expect(Math.abs(hexToHsl(spaceColor("#3ddc97", "dark")).h - hexToHsl("#3ddc97").h)).toBeLessThan(2);
  });
  it("near-white is darkened in dark mode", () => {
    expect(hexToHsl(spaceColor("#ffffff", "dark")).l).toBeLessThanOrEqual(75);
  });
  it("the clamp flips for light mode: lightness lands in [35, 55]", () => {
    // Round-tripped through hex (8-bit quantization), so allow a hair outside the clamp.
    expect(hexToHsl(spaceColor("#ffffff", "light")).l).toBeLessThan(56);
    expect(hexToHsl(spaceColor("#111111", "light")).l).toBeGreaterThan(34);
  });
  it("achromatic input stays achromatic (no fabricated hue), lightness clamped", () => {
    const hsl = hexToHsl(spaceColor("#888888", "dark"));
    expect(hsl.s).toBeLessThan(8);
    expect(hsl.l).toBeGreaterThan(54);
    expect(hsl.l).toBeLessThan(76);
  });
  it("washed-out hued input still gets the 25% saturation floor", () => {
    expect(hexToHsl(spaceColor("#8a7f9e", "dark")).s).toBeGreaterThanOrEqual(25); // s ≈ 13.8, above the achromatic threshold
  });
});

/** What `applyTheme` writes on EVERY apply, whatever the palette. The font stacks are here and the
 *  palette is not, and the difference is the point: a palette is a second skin over 85 properties of
 *  hand-tuned static CSS, so the default has to write none of it; the font tokens' static values ARE
 *  the bundled stacks, so writing them back is a no-op and there is nothing to preserve by staying
 *  silent. */
const BASE_PROPS = ["--ground-alpha", "--pane-alpha", "--space-identity", ...FONT_VARS].sort();

describe("applyTheme (runtime writes: --space-identity, the fonts, the two attributes, and a custom theme's palette)", () => {
  const fakeRoot = () => {
    const props: Record<string, string> = {};
    const root = {
      style: {
        setProperty: (k: string, v: string) => { props[k] = v; },
        removeProperty: (k: string) => { delete props[k]; },
      },
      dataset: {} as Record<string, string>,
    } as unknown as HTMLElement;
    return { root, props, dataset: (root as unknown as { dataset: Record<string, string> }).dataset };
  };

  it("writes the clamped space colour to --space-identity and stamps data-mode", () => {
    for (const mode of ["dark", "light"] as const) {
      const { root, props, dataset } = fakeRoot();
      applyTheme({ space: "#3ddc97", mode: mode, theme: "realm" }, root);
      expect(props["--space-identity"]).toBe(spaceColor("#3ddc97", mode));
      expect(dataset.mode).toBe(mode);
    }
  });

  it("the default theme writes no other custom property — the BUI tokens are CSS truth, not runtime writes", () => {
    // THE default-theme mutant: make `realm` derive a palette like any other theme and this goes red.
    // Realm's own colours are 85 properties of hand-tuned static CSS with per-mode shadow stacks and
    // a validated chart palette; a mechanism that "re-derived" them would silently repaint the app
    // for every user who never asked for a theme.
    const { root, props } = fakeRoot();
    applyTheme({ space: "#7c6cff", mode: "dark", theme: "realm" }, root);
    expect(Object.keys(props).sort()).toEqual(BASE_PROPS);
  });

  it("a custom theme writes its whole palette inline, and returning to the default clears every one", () => {
    const { root, props } = fakeRoot();
    applyTheme({ space: "#7c6cff", mode: "dark", theme: "one" }, root);
    for (const name of THEME_VARS) expect(props[name], name).toBeTruthy();
    applyTheme({ space: "#7c6cff", mode: "dark", theme: "realm" }, root);
    // THE stale-palette mutant: drop the removeProperty branch and this keeps One Dark's inline
    // values, which beat both token blocks in tokens.css — the app would be stuck on the last theme
    // chosen with no way back short of a reload.
    expect(Object.keys(props).sort()).toEqual(BASE_PROPS);
  });

  it("adjusts the ink overlays in Realm and removes the overrides when the slider resets", () => {
    const { root, props } = fakeRoot();
    const apply = (contrast: number) => applyTheme({ space: "#7c6cff", mode: "dark", contrast }, root);
    apply(100);
    expect(props["--fill-3"]).toMatch(/ \/ 0\.154\)$/);
    expect(props["--line-strong"]).toMatch(/ \/ 0\.205\)$/);
    expect(props["--page"]).toBeUndefined();
    apply(60);
    expect(Object.keys(props).sort()).toEqual(BASE_PROPS);
  });

  it("writes the type faces on every apply, default included", () => {
    // THE clear-on-default mutant: treat fonts like the palette and remove them when they are the
    // default. Every property here would fall back to the stylesheet's value, which is the same
    // value — so it would look correct, until someone changed --font-ui in styles.css and the
    // "default" preference stopped meaning "the bundled face".
    const { root, props } = fakeRoot();
    applyTheme({ space: "#7c6cff", mode: "dark" }, root);
    for (const [name, value] of Object.entries(fontVars(DEFAULT_FONTS))) expect(props[name], name).toBe(value);
    applyTheme({ space: "#7c6cff", mode: "dark", fonts: { ...DEFAULT_FONTS, ui: "system", uiWeight: "medium", code: "system" } }, root);
    expect(props["--font-ui"]).not.toContain("Inter");
    expect(props["--fw-shift"]).not.toBe("0");
  });

  it("stamps the theme on the root so the stylesheet and the live checks can name it", () => {
    const { root, dataset } = fakeRoot();
    applyTheme({ space: "#7c6cff", mode: "dark", theme: "one" }, root);
    expect(dataset.theme).toBe("one");
  });
});

describe("the adjustable ground", () => {
  it("is written as a percentage on every apply, defaulting to the value the sidebar always had", () => {
    const props: Record<string, string> = {};
    const root = { style: { setProperty: (k: string, v: string) => { props[k] = v; }, removeProperty: () => {} }, dataset: {} } as unknown as HTMLElement;
    applyTheme({ space: "#7c6cff", mode: "dark" }, root);
    expect(props["--ground-alpha"]).toBe(`${DEFAULT_GROUND_ALPHA}%`);
    // The default did not move when the range ran to 0 (11-15): it is still where the sidebar's labels
    // stay legible over a bright desktop, and nobody's window changes until they drag the slider.
    expect(DEFAULT_GROUND_ALPHA).toBe(55);
  });

  it("runs the whole way to bare material, and clamps only what is not an opacity at all", () => {
    // The owner, 11-15: "very very transparent, instead of it being capped". THE mutants: a floor above
    // 0 again, or no clamp, so a negative or a hand-edited 1000 passes straight through.
    expect(GROUND_ALPHA_RANGE).toEqual({ min: 0, max: 100 }); // 100 has to be reachable: that is "off"
    expect(clampGroundAlpha(0)).toBe(0);
    expect(clampGroundAlpha(-40)).toBe(0);
    expect(clampGroundAlpha(1000)).toBe(100);
    expect(clampGroundAlpha(63.4)).toBe(63);
  });

});

describe("the panes' own ground", () => {
  const write = (args: { groundAlpha?: number; paneAlpha?: number }) => {
    const props: Record<string, string> = {};
    const root = { style: { setProperty: (k: string, v: string) => { props[k] = v; }, removeProperty: () => {} }, dataset: {} } as unknown as HTMLElement;
    applyTheme({ space: "#7c6cff", mode: "dark", ...args }, root);
    return props;
  };

  it("is written beside the sidebar's, and moves without it", () => {
    // THE one-control mutant: derive the pane from the sidebar again, and a translucent sidebar
    // forces translucent panes on someone who asked for one and not the other.
    expect(write({})["--pane-alpha"]).toBe(`${DEFAULT_PANE_ALPHA}%`);
    const props = write({ groundAlpha: 100, paneAlpha: 90 });
    expect(props["--ground-alpha"]).toBe("100%");
    expect(props["--pane-alpha"]).toBe("90%");
  });

  it("runs the whole way to bare material, and starts there (11-17), with the reading's point kept apart", () => {
    // THE mutants: a floor above 0 again (40 would come back as 84), the default back on the reading's
    // point, or the reading's point moved with the default.
    expect(PANE_ALPHA_RANGE).toEqual({ min: 0, max: 100 });
    expect(DEFAULT_PANE_ALPHA).toBe(PANE_ALPHA_RANGE.min);
    expect(READING_PANE_ALPHA).toBe(84);
    expect(clampPaneAlpha(0)).toBe(0);
    expect(clampPaneAlpha(-5)).toBe(0);
    expect(clampPaneAlpha(400)).toBe(100);
    expect(write({ paneAlpha: 40 })["--pane-alpha"]).toBe("40%");
  });

  it("carries a home saved under one control to the pane it was already looking at", () => {
    // The old mapping, 55 → the pane's floor and 100 → 100, rounded to the slider's step.
    expect(paneAlphaFromGround(55)).toBe(84);
    expect(paneAlphaFromGround(100)).toBe(100);
    expect(paneAlphaFromGround(70)).toBe(Math.round(84 + (70 - 55) * 0.3556));
  });
});
