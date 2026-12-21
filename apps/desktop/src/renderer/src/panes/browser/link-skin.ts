/**
 * The link bubble's look (`.browser-link-bubble` in browser.css), for main.
 *
 * Main draws the bubble in a view of its own over the page, because the page's view composites
 * above this whole document. That view is a document with none of Realm's CSS, so the rule is
 * resolved here, against the theme in force, and its values are sent across whenever the theme moves.
 */

/** Mirrors `LinkSkin` in main/browser-host.ts, which checks what arrives (`linkSkinFrom`). */
export type LinkSkin = { style: Record<string, string>; inset: number; fadeIn: string; fadeOut: string; fadeOutMs: number };

/** What of the rule the bubble wears. */
const PROPS = [
  "background-color", "color", "box-shadow", "border-radius", "corner-shape",
  "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "font-feature-settings",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
] as const;

/** A transition's duration in milliseconds: the longest it names, delay included. */
export function transitionMs(transition: string): number {
  let longest = 0;
  for (const part of transition.split(",")) {
    const times = [...part.matchAll(/(-?[\d.]+)(ms|s)\b/g)].map(([, n, unit]) => Number(n) * (unit === "s" ? 1000 : 1));
    longest = Math.max(longest, times.reduce((sum, t) => sum + Math.max(0, t), 0));
  }
  return Math.round(longest);
}

export function readLinkSkin(probe: Element): LinkSkin {
  const css = getComputedStyle(probe);
  const style: Record<string, string> = {};
  for (const name of PROPS) {
    const value = css.getPropertyValue(name).trim();
    if (value) style[name] = value;
  }
  const fadeOut = css.getPropertyValue("--link-bubble-out").trim();
  return {
    style,
    inset: parseFloat(css.getPropertyValue("--link-bubble-inset")) || 0,
    fadeIn: css.getPropertyValue("--link-bubble-in").trim(),
    fadeOut,
    fadeOutMs: transitionMs(fadeOut),
  };
}

let users = 0;
let stop: (() => void) | null = null;

/**
 * Keep main's skin in step with the theme while any browser pane is mounted. One probe and one
 * observer for the window however many panes there are; each pane holds it and lets it go. The skin
 * is sent when it changes, read a frame after the root's attributes do (the theme is applied there).
 */
export function holdLinkSkin(send: ((skin: LinkSkin) => void) | undefined): () => void {
  if (!send) return () => {};
  users++;
  if (!stop) {
    const probe = Object.assign(document.createElement("div"), { className: "browser-link-bubble" });
    probe.setAttribute("aria-hidden", "true");
    document.body.appendChild(probe);
    let last = "";
    let frame = 0;
    const push = () => {
      frame = 0;
      const skin = readLinkSkin(probe);
      const json = JSON.stringify(skin);
      if (json === last) return;
      last = json;
      send(skin);
    };
    const observer = new MutationObserver(() => { frame ||= requestAnimationFrame(push); });
    observer.observe(document.documentElement, { attributes: true });
    push();
    stop = () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); probe.remove(); };
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--users === 0) { stop?.(); stop = null; }
  };
}
