import { afterEach, describe, expect, it } from "vitest";
import { MacThemeSchema, PHONE_THEME_TOKENS } from "@realm/remote";
import { deriveVars, REALM_SEED, setCustomThemes, themeVars } from "@realm/ui/src/themes";
import { hexColour, macTheme, type ThemeSettings } from "./theme";

const none: ThemeSettings = { light: null, dark: null, legacy: null, overrides: null, contrast: null, imported: [] };

afterEach(() => setCustomThemes([]));

describe("hexColour", () => {
  it("reads the forms a theme writes its tokens in", () => {
    expect(hexColour("oklch(1 0 0)")).toBe("#ffffff");
    expect(hexColour("oklch(0 0 0)")).toBe("#000000");
    // CSS's own reference: this is sRGB red.
    expect(hexColour("oklch(0.62796 0.25768 29.2339)")).toBe("#ff0000");
    expect(hexColour("oklch(0.35 0.0141 274.5 / 0.04)")).toMatch(/^#[0-9a-f]{6}0a$/);
    expect(hexColour("#1A1C1F")).toBe("#1a1c1f");
    expect(hexColour("rgba(13, 13, 13, 0.5)")).toBe("#0d0d0d80");
    expect(hexColour("rgb(255, 0, 0)")).toBe("#ff0000");
  });

  it("leaves out what is not a plain colour", () => {
    for (const value of ["transparent", "4%", "-0.040", "color-mix(in oklch, red, blue)", "oklch(1 0)"]) expect(hexColour(value), value).toBeNull();
  });
});

describe("macTheme", () => {
  it("is the desktop's default selection on a Mac that chose nothing: Codex in light, Realm in dark", () => {
    const theme = MacThemeSchema.parse(macTheme(none));
    expect([theme.light.name, theme.light.label, theme.dark.name, theme.dark.label]).toEqual(["codex", "Codex", "realm", "Realm"]);
    // Realm's palette is the static CSS, which its seeds derive; every token the phone wears is sent.
    expect(Object.keys(theme.dark.tokens).sort()).toEqual([...PHONE_THEME_TOKENS].sort());
    expect(theme.dark.tokens["--canvas"]).toBe(hexColour(deriveVars(REALM_SEED.dark, "dark")["--canvas"]!));
  });

  it("wears the palette each face chose, in the colours the window paints", () => {
    const theme = macTheme({ ...none, light: "one", dark: "gruvbox" });
    expect([theme.light.name, theme.dark.name]).toEqual(["one", "gruvbox"]);
    expect(theme.dark.tokens["--ink"]).toBe(hexColour(themeVars("gruvbox", "dark")["--ink"]!));
    expect(theme.light.tokens["--accent"]).toBe(hexColour(themeVars("one", "light")["--accent"]!));
    expect(theme.light.tokens["--accent"]).not.toBe(theme.dark.tokens["--accent"]);
  });

  it("falls back as the window does: a palette with no such face, then the legacy single name", () => {
    // Monokai has no light face.
    expect(macTheme({ ...none, light: "monokai" }).light.name).toBe("codex");
    expect(macTheme({ ...none, legacy: "nord" }).dark.name).toBe("nord");
    expect(macTheme({ ...none, dark: "no-such-theme" }).dark.name).toBe("realm");
  });

  it("follows the contrast slider and a colour the person changed", () => {
    const at = (s: Partial<ThemeSettings>) => macTheme({ ...none, dark: "gruvbox", ...s }).dark.tokens;
    expect(at({ contrast: 100 })["--ink-2"]).not.toBe(at({})["--ink-2"]);
    expect(at({ overrides: { "gruvbox:dark": { accent: "#ff00ff" } } })["--accent"]).not.toBe(at({})["--accent"]);
    // An override of the other face moves nothing here.
    expect(at({ overrides: { "gruvbox:light": { accent: "#ff00ff" } } })).toEqual(at({}));
  });

  it("wears a theme the person imported, by its id", () => {
    const seed = { ...REALM_SEED.dark, bg: "#282c34", ink: "#abb2bf", accent: "#61afef" };
    const theme = macTheme({ ...none, dark: "atomize", imported: [{ id: "atomize", label: "Atomize", mode: "dark", seed, source: { file: "/x/atomize.json", derived: [] } }] });
    expect([theme.dark.name, theme.dark.label]).toEqual(["atomize", "Atomize"]);
    expect(theme.dark.tokens["--canvas"]).not.toBe(macTheme(none).dark.tokens["--canvas"]);
  });
});
