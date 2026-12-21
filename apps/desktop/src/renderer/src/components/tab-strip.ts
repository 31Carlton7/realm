import { useEffect, useLayoutEffect, type RefObject } from "react";

/**
 * What a tab menu's Close others and Close to the right take from a strip, read in the order the strip
 * draws its tabs (pinned first). A pinned tab is never among them, as a browser's are not: a pin is
 * the person saying "keep this one", and only its own Close takes it.
 */
export function tabsToClose<T>(shown: readonly T[], at: T, which: "others" | "right", pinned: (t: T) => boolean): T[] {
  const from = which === "right" ? shown.slice(shown.indexOf(at) + 1) : shown.filter((t) => t !== at);
  return from.filter((t) => !pinned(t));
}

/**
 * The tab showing is brought clear of the strip's dissolve when it CHANGES (chosen, or opened past the
 * strip's end), so it is never the one selected under the fade or off the edge. Only then: a strip
 * someone has scrolled by hand stays where they put it.
 */
export function useActiveTabInView(strip: RefObject<HTMLElement | null>, active: string | null, selector: string): void {
  useLayoutEffect(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>(selector);
    if (!el || !tab) return;
    const band = parseFloat(getComputedStyle(el).getPropertyValue("--fade-w")) || 0;
    const s = el.getBoundingClientRect(), t = tab.getBoundingClientRect();
    // A tab wider than the room left between the bands lines up its start, where its title reads from.
    if (t.left < s.left + band || t.width > s.width - 2 * band) el.scrollLeft -= s.left + band - t.left;
    else if (t.right > s.right - band) el.scrollLeft += t.right - (s.right - band);
  }, [active]);
}

/** Pixels one notch of a wheel that reports in lines moves, as Chromium scrolls a line. */
const LINE_PX = 40;

/**
 * A mouse wheel turns the strip sideways. A wheel sends only vertical deltas, which a row that scrolls
 * sideways ignores, so a strip of tabs past its room could be reached by trackpad alone. A gesture
 * with a sideways part of its own (a trackpad's swipe) is left to the browser, and so is a wheel the
 * strip has no room left to answer, which goes on to whatever is under it.
 */
export function useWheelScrollsSideways(strip: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX !== 0 || e.deltaY === 0 || e.ctrlKey) return;
      const dx = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * LINE_PX : e.deltaY;
      const room = dx > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
      if (room <= 0) return;
      e.preventDefault();
      el.scrollLeft += dx;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [strip]);
}
