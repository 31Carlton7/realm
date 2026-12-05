import { vscodeToSeed, type ThemeSeed, type VsCodeTheme } from "@realm/contracts";
import { CODEX_LIGHT_SEED } from "./codex-theme";

/** "Absolutely", dark, as the Codex desktop app's theme sheet exports it. */
const ABSOLUTELY_EXPORT = {
  codeThemeId: "absolutely",
  theme: {
    accent: "#cc7d5e", accentSource: "custom", contrast: 60, fonts: { code: null, ui: null }, ink: "#f9f9f7",
    opaqueWindows: false, semanticColors: { diffAdded: "#00c853", diffRemoved: "#ff5f38", skill: "#ad7bf9" },
    surface: "#2d2d2b",
  },
  variant: "dark",
} as const;

/** The token colours of the code theme the export names by `codeThemeId` and does not carry: Codex's
 *  own "Absolutely Dark". */
const ABSOLUTELY_TOKENS = [
  { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#b2b2b0" } },
  { scope: ["string", "constant.other.symbol"], settings: { foreground: "#00c853" } },
  { scope: ["constant.numeric", "constant.language.boolean"], settings: { foreground: "#ff5f38" } },
  { scope: ["keyword", "keyword.control", "storage", "storage.type", "storage.modifier"], settings: { foreground: "#ff5f38" } },
  { scope: ["entity.name.type", "entity.other.inherited-class", "support.class", "support.type"], settings: { foreground: "#d28e73" } },
  { scope: ["entity.name.function", "support.function", "variable.function", "meta.function-call"], settings: { foreground: "#f9f9f7" } },
];

/* The export as a VS Code theme, so the read `theme_import` does turns it into a seed. A VS Code
   theme has no skill colour, so that one is carried over by hand; contrast 60 and see-through
   windows are Realm's own defaults. */
const { surface, ink, accent, semanticColors } = ABSOLUTELY_EXPORT.theme;
const asVsCode: VsCodeTheme = {
  colors: {
    "editor.background": surface,
    "editor.foreground": ink,
    "textLink.foreground": accent,
    "gitDecoration.addedResourceForeground": semanticColors.diffAdded,
    "gitDecoration.deletedResourceForeground": semanticColors.diffRemoved,
  },
  tokenColors: ABSOLUTELY_TOKENS,
};

export const ABSOLUTELY_DARK_SEED: ThemeSeed = { ...vscodeToSeed(asVsCode, ABSOLUTELY_EXPORT.variant).seed, skill: semanticColors.skill };

/** "Absolutely", light: the Codex app's light variant of it swaps the surface and the ink and keeps
 *  the accent and the skill colour. Everything else is Codex's own light set, and the theme is drawn
 *  by Codex's light derivation (codex-theme.ts), as the Codex theme is. */
export const ABSOLUTELY_LIGHT_SEED: ThemeSeed = {
  ...CODEX_LIGHT_SEED,
  bg: "#f9f9f7", ink: "#2d2d2b", accent, skill: semanticColors.skill,
};
