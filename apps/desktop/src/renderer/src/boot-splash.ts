import type { BootColors } from "../../main/boot-colors";

/**
 * The boot mark in `index.html`: the theme's ground with Realm's mark on it, in a tint of that ground.
 *
 * The mark covers the gap between the window appearing and Realm having painted. That gap is NOT
 * "until React mounts": `App` mounts and then awaits `boot()`, so mounting early would hand the reader
 * the sidebar and panes arriving one at a time, the thing the mark exists to cover. The honest signal
 * is the store's `booted`, which is already what the onboarding sheet waits for so it does not flash
 * on every launch, and then the frame that draws what `booted` rendered.
 *
 * Removed rather than hidden, and after its fade: it is a fixed, full-window layer, and one left in
 * the tree is a permanent sheet over the app. `pointer-events: none` means a leak would not swallow
 * clicks, which is exactly what would keep it from ever being noticed — so a boot that never ends
 * still takes it down (`BOOT_SPLASH_LIMIT_MS`).
 */

/** Matches the `boot-out` duration in `index.html`. */
const FADE_MS = 200;

/**
 * The longest the mark may stand. Not a wait for anything: a boot that finishes takes it down the
 * frame after it paints. This is only so a boot that hangs (a server that never answers) leaves the
 * window showing what Realm can say about that, rather than a mark forever.
 */
export const BOOT_SPLASH_LIMIT_MS = 10_000;

let taken = false;

export function dismissBootSplash(doc: Document = document): void {
  if (taken) return;
  const el = doc.getElementById("boot");
  if (!el) { taken = true; return; }
  taken = true;
  el.setAttribute("data-done", "");
  // `remove()` on a timer rather than on `animationend`: a window that never composites — hidden,
  // occluded, or under `prefers-reduced-motion` with the animation cut to 1ms — may not fire the
  // event at all, and the node would stay forever.
  setTimeout(() => el.remove(), FADE_MS + 50);
}

/**
 * Take the mark down once what is under it has been drawn: the faces it will be set in (a font still
 * loading lays the sidebar out twice), then the frame that paints the booted tree and the one after,
 * so the first frame without the mark is a finished one.
 */
export function dismissBootSplashOncePainted(doc: Document = document, win: Pick<Window, "requestAnimationFrame"> = window): void {
  void (doc.fonts?.ready ?? Promise.resolve()).then(() => {
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => dismissBootSplash(doc)));
  });
}

/** Take the mark down after `BOOT_SPLASH_LIMIT_MS` whatever boot is doing. Returns the cancel. */
export function armBootSplashLimit(doc: Document = document, onLimit?: () => void): () => void {
  const timer = setTimeout(() => { onLimit?.(); dismissBootSplash(doc); }, BOOT_SPLASH_LIMIT_MS);
  return () => clearTimeout(timer);
}

/**
 * Keep the mark out of the layout, or put it back. A page made in a hidden window ahead of its first
 * open (the quick chat panel) is drawn at full rate all the same, and the shimmer crossing the mark
 * would run there unseen until then. Putting it back starts its animations over, so the delay before it
 * appears is counted from the open.
 */
export function holdBootSplash(held: boolean, doc: Document = document): void {
  doc.getElementById("boot")?.toggleAttribute("data-held", held);
}

/** Paints CSS colours one over another on one pixel and reads it back as `#rrggbb`, or null where
 *  there is no canvas to paint on. */
export type Painter = (layers: string[]) => string | null;

export const paintPixel: Painter = (layers) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  for (const fill of layers) { ctx.fillStyle = fill; ctx.fillRect(0, 0, 1, 1); }
  const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
};

/**
 * What the next window's boot mark is drawn in, from the theme on screen now: the ground is the page
 * the window's chrome stands on, the mark is the pressed fill laid on it (a tint of the ground a step
 * toward the ink, lighter in dark and greyer in light). The stored palette retains the old quiet ink field for compatibility.
 * Each is solved to one opaque colour, since the page that draws them has no tokens yet.
 */
export function bootColors(style: Pick<CSSStyleDeclaration, "getPropertyValue">, paint: Painter = paintPixel): BootColors | null {
  const token = (name: string) => style.getPropertyValue(name).trim();
  const page = token("--page");
  if (!page) return null;
  const ground = paint([page]);
  const mark = paint([page, token("--fill-3")]);
  const shine = paint([page, token("--ink-3")]);
  return ground && mark && shine ? { ground, mark, shine } : null;
}

/** Tests only: the module-level latch is what makes a second call a no-op. */
export function resetBootSplashForTests(): void { taken = false; }
