import { oklchToHex, SETTING_THEME_CONTRAST, SETTING_THEME_NAME, SETTING_THEME_OVERRIDES, type StoredTheme } from "@realm/contracts";
import { PHONE_THEME_TOKENS, type MacTheme } from "@realm/remote";
import type { Mode } from "@realm/ui/src/theme";
import {
  allThemes, clampContrast, CONTRAST_RANGE, DEFAULT_SELECTION, deriveVars, isThemeName, overrideKey, parseThemeOverrides, REALM_SEED,
  setCustomThemes, themeModes, themeVars,
} from "@realm/ui/src/themes";
import type { RpcPort } from "./rpc-port";

/** The palette names stored before each face had its own. */
const LEGACY_THEME_NAME = "ui.themeName";

/** What the Mac's theme is worked out from: its settings as stored, and the themes the person imported. */
export type ThemeSettings = {
  light: unknown;
  dark: unknown;
  legacy: unknown;
  overrides: unknown;
  contrast: unknown;
  imported: readonly StoredTheme[];
};

export async function readThemeSettings(rpc: RpcPort): Promise<ThemeSettings> {
  const value = async (key: string) => (await rpc.call("settings.get", { key })).value;
  const [light, dark, legacy, overrides, contrast, { themes }] = await Promise.all([
    value(SETTING_THEME_NAME.light), value(SETTING_THEME_NAME.dark), value(LEGACY_THEME_NAME),
    value(SETTING_THEME_OVERRIDES), value(SETTING_THEME_CONTRAST), rpc.call("themes.list", {}),
  ]);
  return { light, dark, legacy, overrides, contrast, imported: themes };
}

/** A CSS colour as `#rrggbb`, or `#rrggbbaa` when it is see-through; null for anything but the forms a
 *  theme writes its tokens in: oklch, hex and rgb(a). */
export function hexColour(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(text)) return text;
  const alpha = (a: number) => (a >= 1 ? "" : Math.round(Math.max(0, a) * 255).toString(16).padStart(2, "0"));
  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/.exec(text);
  if (oklch) return oklchToHex({ l: Number(oklch[1]), c: Number(oklch[2]), h: Number(oklch[3]) }) + alpha(Number(oklch[4] ?? 1));
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text);
  if (rgb) {
    const channel = (c: string) => Math.min(255, Number(c)).toString(16).padStart(2, "0");
    return `#${channel(rgb[1]!)}${channel(rgb[2]!)}${channel(rgb[3]!)}${alpha(Number(rgb[4] ?? 1))}`;
  }
  return null;
}

/** The Mac's theme, light and dark, as its windows paint it (`useApplyTheme`), in the tokens a phone wears. */
export function macTheme(s: ThemeSettings): MacTheme {
  // The desktop's own registry, filled as the window's `refreshCustomThemes` fills it, so an imported
  // theme's name resolves and is derived as the window derives it.
  setCustomThemes(s.imported.map((t) => ({
    name: t.id, label: t.label, credit: null, blurb: "",
    dark: t.mode === "dark" ? t.seed : null, light: t.mode === "light" ? t.seed : null,
  })));
  const overrides = parseThemeOverrides(s.overrides);
  const contrast = typeof s.contrast === "number" ? clampContrast(s.contrast) : CONTRAST_RANGE.default;
  const face = (mode: Mode): MacTheme["light"] => {
    const stored = s[mode];
    const chosen = isThemeName(stored) ? stored : isThemeName(s.legacy) ? s.legacy : DEFAULT_SELECTION[mode];
    const name = themeModes(chosen).includes(mode) ? chosen : DEFAULT_SELECTION[mode];
    const override = overrides[overrideKey(name, mode)] ?? {};
    // Realm's own palette is the static CSS, which `themeVars` leaves unwritten; its seeds derive exactly
    // that CSS, so they stand in for it.
    const vars = { ...(name === "realm" ? deriveVars(REALM_SEED[mode], mode, contrast) : {}), ...themeVars(name, mode, { override, contrast }) };
    const tokens: Record<string, string> = {};
    for (const token of PHONE_THEME_TOKENS) {
      const hex = vars[token] === undefined ? null : hexColour(vars[token]);
      if (hex) tokens[token] = hex;
    }
    return { name, label: allThemes().find((t) => t.name === name)?.label ?? name, tokens };
  };
  return { light: face("light"), dark: face("dark") };
}
