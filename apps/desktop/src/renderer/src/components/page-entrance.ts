import { createContext, useContext, useLayoutEffect, useRef } from "react";

/**
 * A page's content settles in when it opens, and again when one of its sections is picked.
 *
 * A page that mounts plays its entrance from the stylesheet (`rl-page-in` on the overlay's `.page`).
 * A section is not a mount: Settings, the Library and the rest swap what is under the same `.page`,
 * so a picked section was a hard cut (the owner, 12-24: "a slight animation whenever any new page
 * opens up instead just throwing it on the screen"). Remounting the page to replay it would cost its
 * scroll, its search and a render, so the page says which section it shows and the overlay replays
 * the same animation on the element already there.
 */
const ReplayContext = createContext<(() => void) | null>(null);

/** Given by the overlay: replays the entrance on the page it holds. */
export const PageEntranceProvider = ReplayContext.Provider;

/**
 * Starts `el`'s entrance again from its first frame, dropping one still running, so sections picked
 * quickly never queue. The name is cleared with `!important` because Reduce motion's fade is an
 * `!important` rule, and read back so the clear is styled before it is undone: in one style pass the
 * two cancel out and nothing restarts.
 *
 * The entrance is then started from this frame. Left to itself it starts once the new section has
 * been drawn, and a section that takes a long frame to draw (Settings' Appearance, measured at 100 to
 * 300 ms on CI) showed its first frame at opacity 0 and arrived later than the cut did. Started here,
 * a slow section spends the entrance drawing and lands no later than it would have without one.
 */
export function replayEntrance(el: HTMLElement): void {
  el.style.setProperty("animation-name", "none", "important");
  void getComputedStyle(el).animationName;
  el.style.removeProperty("animation-name");
  startNow(el);
}

/** Starts the animations on `el` from the current frame rather than from when they are first drawn. */
export function startNow(el: HTMLElement): void {
  const now = document.timeline?.currentTime ?? null;
  if (now === null) return;
  for (const a of el.getAnimations?.() ?? []) a.startTime = now;
}

/** Replays the page's entrance whenever `section` changes. Outside a page overlay it does nothing. */
export function usePageSection(section: string): void {
  const replay = useContext(ReplayContext);
  const shown = useRef(section);
  // Before paint, so the new section's first frame is already the entrance's first frame.
  useLayoutEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    replay?.();
  }, [section, replay]);
}
