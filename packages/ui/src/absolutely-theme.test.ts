import { describe, expect, it } from "vitest";
import { hexToOklch, parseOklch, vscodeToSeed } from "@realm/contracts";
import { CONTRAST_RANGE, contrastMisses, deriveVars, THEMES, themeModes, themeVars } from "./themes";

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

  it("is dark only, like the export", () => {
    expect(theme.label).toBe("Absolutely");
    expect(themeModes("absolutely")).toEqual(["dark"]);
  });

  it("is what importing the export would make, token for token", () => {
    const { seed } = vscodeToSeed(FILE, "dark");
    expect(theme.dark).toEqual(seed);
    expect(themeVars("absolutely", "dark")).toEqual(deriveVars(seed, "dark", SOURCE.theme.contrast));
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

  it("clears every contrast floor", () => {
    expect(contrastMisses(theme.dark!, "dark")).toEqual([]);
  });
});
