import { describe, expect, it } from "vitest";
import { hexToOklch, oklchToHex, parseOklch, vscodeToSeed } from "@realm/contracts";
import { CODEX_LIGHT_SEED, deriveCodex } from "./codex-theme";
import { paletteContrast } from "./palette-colours";
import { CONTRAST_FLOOR, CONTRAST_RANGE, contrastMisses, derivationFor, deriveVars, SKILL_VARS, THEMES, themeModes, themeVars } from "./themes";

/** The export as the Codex app writes it. */
const SOURCE = JSON.parse('{"codeThemeId":"absolutely","theme":{"accent":"#cc7d5e","accentSource":"custom","contrast":60,"fonts":{"code":null,"ui":null},"ink":"#f9f9f7","opaqueWindows":false,"semanticColors":{"diffAdded":"#00c853","diffRemoved":"#ff5f38","skill":"#ad7bf9"},"surface":"#2d2d2b"},"variant":"dark"}');

/** Codex's "Absolutely Dark" as a VS Code theme file, with the export's colours in the keys
 *  `theme_import` reads. */
const FILE = {
  type: SOURCE.variant,
  colors: {
    "editor.background": SOURCE.theme.surface,
    "editor.foreground": SOURCE.theme.ink,
    "textLink.foreground": SOURCE.theme.accent,
    "gitDecoration.addedResourceForeground": SOURCE.theme.semanticColors.diffAdded,
    "gitDecoration.deletedResourceForeground": SOURCE.theme.semanticColors.diffRemoved,
  },
  tokenColors: [
    { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#b2b2b0" } },
    { scope: ["string", "constant.other.symbol"], settings: { foreground: "#00c853" } },
    { scope: ["constant.numeric", "constant.language.boolean"], settings: { foreground: "#ff5f38" } },
    { scope: ["keyword", "keyword.control", "storage", "storage.type", "storage.modifier"], settings: { foreground: "#ff5f38" } },
    { scope: ["entity.name.type", "entity.other.inherited-class", "support.class", "support.type"], settings: { foreground: "#d28e73" } },
    { scope: ["entity.name.function", "support.function", "variable.function", "meta.function-call"], settings: { foreground: "#f9f9f7" } },
  ],
};

describe("the built-in Absolutely theme", () => {
  const theme = THEMES.find((t) => t.name === "absolutely")!;

  it("has both faces", () => {
    expect(theme.label).toBe("Absolutely");
    expect(themeModes("absolutely")).toEqual(["dark", "light"]);
  });

  it("is what importing the export would make, token for token, with the export's skill colour", () => {
    const { seed } = vscodeToSeed(FILE, "dark");
    expect(theme.dark).toEqual({ ...seed, skill: SOURCE.theme.semanticColors.skill });
    expect(themeVars("absolutely", "dark")).toMatchObject(deriveVars(seed, "dark", SOURCE.theme.contrast));
    expect(CONTRAST_RANGE.default).toBe(SOURCE.theme.contrast);
  });

  it("wears the export's ground, ink, accent and diff colours", () => {
    const v = themeVars("absolutely", "dark");
    const { surface, ink, accent, semanticColors } = SOURCE.theme;
    for (const [token, hex] of [["--page", surface], ["--ink", ink], ["--accent", accent],
      ["--green", semanticColors.diffAdded], ["--red", semanticColors.diffRemoved]] as const) {
      const [got, want] = [parseOklch(v[token]!), hexToOklch(hex)];
      expect(got.h, token).toBeCloseTo(want.h, 0);
      expect(got.c, token).toBeCloseTo(want.c, 3);
    }
  });

  it("clears every contrast floor in both faces", () => {
    for (const mode of ["dark", "light"] as const) {
      expect(contrastMisses(theme[mode]!, mode, CONTRAST_RANGE.default, derivationFor("absolutely")), mode).toEqual([]);
    }
  });
});

describe("Absolutely, light", () => {
  const hex = (v: string): string => oklchToHex(parseOklch(v));

  it("is the Codex app's light variant: its surface and ink, the dark face's accent, Codex's light set for the rest", () => {
    const v = themeVars("absolutely", "light");
    expect(hex(v["--canvas"]!)).toBe("#f9f9f7");
    expect(hex(v["--ink"]!)).toBe("#2d2d2b");
    const [got, want] = [parseOklch(v["--accent"]!), hexToOklch(SOURCE.theme.accent)];
    expect(got.h).toBeCloseTo(want.h, 0);
    expect(got.c).toBeCloseTo(want.c, 3);
    const { bg: _bg, ink: _ink, accent: _accent, skill: _skill, ...rest } = THEMES.find((t) => t.name === "absolutely")!.light!;
    const { bg: _b, ink: _i, accent: _a, ...codex } = CODEX_LIGHT_SEED;
    expect(rest).toEqual(codex);
  });

  it("is drawn by Codex's light derivation, as the Codex theme is", () => {
    const seed = THEMES.find((t) => t.name === "absolutely")!.light!;
    const { "--accent": _mark, "--accent-ink": _text, ...rest } = deriveCodex(seed, CONTRAST_RANGE.default);
    expect(themeVars("absolutely", "light")).toMatchObject(rest);
  });
});

describe("the skill colour", () => {
  const hex = (v: string): string => oklchToHex(parseOklch(v));

  it("is the export's purple in both of Absolutely's faces", () => {
    for (const mode of ["dark", "light"] as const) {
      expect(hex(themeVars("absolutely", mode)["--skill"]!), mode).toBe("#ad7bf9");
    }
  });

  it("reads as text on the prompter and on a sent message, in both faces", () => {
    for (const mode of ["dark", "light"] as const) {
      const v = themeVars("absolutely", mode);
      for (const ground of ["--prompter-ground", "--fill-1"]) {
        const ratio = paletteContrast(parseOklch(v["--skill-ink"]!), v[ground]!, v["--canvas"]!);
        expect(ratio, `${mode} ${ground}`).toBeGreaterThanOrEqual(CONTRAST_FLOOR.accentInk);
      }
    }
  });

  it("is written by no other theme, so their skills keep the accent", () => {
    for (const t of THEMES.filter((t) => t.name !== "absolutely")) {
      for (const mode of themeModes(t.name)) {
        const v = themeVars(t.name, mode);
        for (const k of SKILL_VARS) expect(v[k], `${t.name} ${mode} ${k}`).toBeUndefined();
      }
    }
  });
});
