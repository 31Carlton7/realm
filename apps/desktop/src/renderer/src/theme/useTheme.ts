import { useEffect, useLayoutEffect, useState } from "react";
import { CONTRAST_RANGE, DEFAULT_FONTS, DEFAULT_GROUND_ALPHA, DEFAULT_PANE_ALPHA, DEFAULT_SELECTION, GROUND_ALPHA_RANGE, PANE_ALPHA_RANGE, applyTheme, overrideKey,
  paletteFor, type FontPref, type Mode, type ThemeOverrides, type ThemeSelection } from "@realm/ui";
import { capabilities } from "../platform";

export type ThemePref = "system" | "light" | "dark";

/** Tracks the OS color scheme via `prefers-color-scheme`. Falls back to light where matchMedia is unavailable (tests). */
export function useSystemMode(): Mode {
  const mq = () => window.matchMedia?.("(prefers-color-scheme: dark)");
  const [mode, setMode] = useState<Mode>(() => (mq()?.matches ? "dark" : "light"));
  useEffect(() => {
    const m = mq(); if (!m) return;
    const fn = () => setMode(m.matches ? "dark" : "light");
    m.addEventListener("change", fn);
    return () => m.removeEventListener("change", fn);
  }, []);
  return mode;
}

/** The face on screen: the preference, resolved against the OS only where it defers to it. Every
 *  control that offers "the palette for the mode you are looking at" needs this same answer, and one
 *  of them computing it differently would set the slot the user is not seeing. */
export function useResolvedMode(pref: ThemePref): Mode {
  const sys = useSystemMode();
  return pref === "system" ? sys : pref;
}

/** How long the no-transition guard holds. Long enough for the new palette to paint, short enough
 *  that a hover started right after a theme switch still animates. */
const SETTLE_MS = 60;

/** §6 does not animate theme/mode switching. Rewriting the palette changes the computed value of
 *  every colour at once, and the surfaces that carry a 100ms hover transition (rows, buttons, chips)
 *  would tween to the new theme while everything else snapped — a smear, not a transition. Suppress
 *  transitions for a beat around the swap so the whole window changes in one frame. */
export function suppressTransitions(root: HTMLElement, ms = SETTLE_MS): () => void {
  root.setAttribute("data-theme-switching", "");
  const id = setTimeout(() => root.removeAttribute("data-theme-switching"), ms);
  return () => { clearTimeout(id); root.removeAttribute("data-theme-switching"); };
}

/** Resolves the two axes — the user's light/dark preference, and the palette that face wears — and
 *  stamps the result (plus the space colour) on `:root`. On the default theme the palette is still
 *  static CSS (BUI tokens in theme/tokens.css keyed on `data-mode`). What is written on every apply,
 *  default theme included, is `--space-identity`, the three font properties and `--ground-alpha`, plus the
 *  two attributes — those are preferences rather than a second skin over a hand-tuned palette, so
 *  there is no static value that staying silent would preserve (see `fontVars`).
 *
 *  The mode is the preference and nothing else. A palette cannot move it: each slot is offered only
 *  palettes that have its face, so "Monokai, which has no light face" is settled by what the dark
 *  slot may hold rather than by overruling the other axis at paint time. */
export type AppliedTheme = {
  color: string | null;
  pref: ThemePref;
  themes?: ThemeSelection;
  /** Keyed by palette AND face, so the effect's dependency is the ONE override on screen rather than
   *  every override the user has ever set — editing Gruvbox's accent must not repaint One Dark. */
  overrides?: ThemeOverrides;
  contrast?: number;
  fonts?: FontPref;
  groundAlpha?: number;
  paneAlpha?: number;
  /** The face is dark whatever the preference says, and the app's native appearance stays the
   *  preference's: the meeting assistant's card is white type over black. */
  pinDark?: boolean;
  /** Whether the store holds the person's settings yet. Until it does, `pref` is the default. */
  booted?: boolean;
};

export function useApplyTheme({ color, pref, themes = DEFAULT_SELECTION, overrides = {},
  contrast = CONTRAST_RANGE.default, fonts = DEFAULT_FONTS, groundAlpha = DEFAULT_GROUND_ALPHA, paneAlpha = DEFAULT_PANE_ALPHA, pinDark = false, booted = true }: AppliedTheme): Mode {
  const mode = useResolvedMode(pinDark ? "dark" : pref);
  const theme = paletteFor(themes, mode);
  const override = overrides[overrideKey(theme, mode)];
  // Layout effect so the first paint already carries the mode (no flash of default vars).
  // The native side of the same preference: the window's material, menus and panels are drawn in the
  // APP's appearance, which otherwise stays the Mac's — Light on a Dark Mac laid a light ground over a
  // dark material and came out grey (main/appearance.ts). The PREFERENCE, not the resolved mode, so
  // "System" goes on following the Mac rather than being pinned to whatever it was at the time.
  // Nothing before boot: until then `pref` is the store's default, "system", and main would put the
  // material back on the Mac's appearance and save that for the next launch.
  useEffect(() => { if (booted) window.realm?.setAppearance?.(pref); }, [booted, pref]);
  useLayoutEffect(() => {
    const done = suppressTransitions(document.documentElement);
    // With no material behind the window a thinned sheet shows the window's own dark ground
    // (main/window-chrome.ts) in either face, so off a Mac both sheets are solid and the saved values wait.
    const { windowMaterial } = capabilities();
    applyTheme({ space: color ?? "#7c6cff", mode, theme, override, contrast, fonts,
      groundAlpha: windowMaterial ? groundAlpha : GROUND_ALPHA_RANGE.max, paneAlpha: windowMaterial ? paneAlpha : PANE_ALPHA_RANGE.max });
    return done;
  }, [color, mode, theme, override, contrast, fonts, groundAlpha, paneAlpha]);
  return mode;
}

/** macOS is the only platform with a material behind the window, so it is the only one where the
 *  sidebar's transparency reveals anything. An unknown platform answers false: this gates a control
 *  that would otherwise do nothing visible, and a control that appears and does nothing is worse
 *  than one that explains why it is not there. */
export const hasWindowMaterial = (): boolean => window.realm?.platform === "darwin";
