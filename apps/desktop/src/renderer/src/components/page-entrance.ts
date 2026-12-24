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
 */
export function replayEntrance(el: HTMLElement): void {
  el.style.setProperty("animation-name", "none", "important");
  void getComputedStyle(el).animationName;
  el.style.removeProperty("animation-name");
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
