import { useEffect, type RefObject } from "react";
import { onThemeChange } from "../app-view/host-context";

/**
 * The window's theme, handed to a study guide's frame. The guide is a page on another origin, so it
 * cannot read Realm's tokens; the pane reads them off `:root` and sends them as the guide's own
 * `--rg-*` variables, which its stylesheet (`guide-runtime.ts`) draws from. A guide is then in the
 * theme the person picked, and follows when they change it, without the file knowing a theme exists.
 */

/** The guide's variable → the Realm token it is read from. Fills and lines are alphas of the ink, so
 *  they land on the canvas the frame is drawn on, as they do in the panes round it. */
const GUIDE_TOKENS: Record<string, string> = {
  "--rg-bg": "--canvas",
  "--rg-fg": "--ink",
  "--rg-muted": "--ink-2",
  "--rg-faint": "--ink-3",
  "--rg-line": "--line",
  "--rg-raised": "--fill-1",
  "--rg-raised-2": "--fill-2",
  "--rg-raised-3": "--fill-3",
  "--rg-accent": "--accent",
  "--rg-accent-ink": "--accent-ink",
  "--rg-accent-tint": "--accent-tint",
  "--rg-accent-fill": "--accent-fill",
  "--rg-on-accent": "--on-accent",
  "--rg-good": "--green",
  "--rg-good-bg": "--green-tint",
  "--rg-bad": "--red",
  "--rg-bad-bg": "--red-tint",
  "--rg-font": "--font-content",
  "--rg-mono": "--font-mono",
};

export type GuideTheme = { mode: "light" | "dark"; vars: Record<string, string> };

/** The guide's variables as the tokens stand on `doc` now. A token the stylesheet does not hold is
 *  left out, so the guide's own fallback is drawn rather than an empty value. */
export function guideTheme(doc: Document = document): GuideTheme | null {
  const style = doc.defaultView?.getComputedStyle(doc.documentElement);
  const vars: Record<string, string> = {};
  for (const [name, token] of Object.entries(GUIDE_TOKENS)) {
    const value = style?.getPropertyValue(token).trim();
    if (value) vars[name] = value;
  }
  if (!Object.keys(vars).length) return null;
  return { mode: doc.documentElement.getAttribute("data-mode") === "light" ? "light" : "dark", vars };
}

export const GUIDE_THEME_MESSAGE = "realm-guide:theme";

/**
 * Sends the theme to `frame` once it has loaded and again whenever the window's theme changes. The
 * frame's first paint is covered by the name it was made with (`guideEnvelope`); this keeps it current.
 */
export function useGuideTheme(frame: RefObject<HTMLIFrameElement | null>, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const send = () => {
      const theme = guideTheme();
      if (theme) frame.current?.contentWindow?.postMessage({ type: GUIDE_THEME_MESSAGE, theme }, "*");
    };
    const el = frame.current;
    el?.addEventListener("load", send);
    const off = onThemeChange(send);
    send();
    return () => { el?.removeEventListener("load", send); off(); };
  }, [frame, ready]);
}
