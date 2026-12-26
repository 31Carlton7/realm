import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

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
 * strip has no room left to answer, which goes on to whatever is under it. `mounted` says whether a
 * strip drawn only some of the time (the pinned tabs) is there to listen on.
 */
export function useWheelScrollsSideways(strip: RefObject<HTMLElement | null>, mounted = true): void {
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
  }, [strip, mounted]);
}

/** Whether `pins` tabs at the pinned width would take more than the share of the strip their group may
 *  have (`--tab-pins-share`). */
export const pinsCrowd = (pins: number, pinnedWidth: number, gap: number, stripWidth: number, share: number): boolean =>
  pins > 0 && pins * (pinnedWidth + gap) > stripWidth * share;

/**
 * Whether a strip's pinned tabs keep their glyphs alone, as they do at the panel's narrow rung: so many
 * that with their names they would crowd the tabs that scroll. Read off the strip's width and the
 * pinned tokens, never the pins' own drawn width, which this very answer changes.
 */
export function usePinsCrowd(strip: RefObject<HTMLElement | null>, pins: number): boolean {
  const [crowd, setCrowd] = useState(false);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const token = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
      setCrowd(pinsCrowd(pins, token("--tab-w-pinned"), parseFloat(style.columnGap) || 0, el.clientWidth, token("--tab-pins-share")));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [strip, pins]);
  return crowd;
}

/** Whether a strip's tabs run past it: they are at their minimum width and it scrolls. A pixel of
 *  slack, because a tab's width is fractional and the scroll width is rounded. */
export const overflows = (scrollWidth: number, clientWidth: number): boolean => scrollWidth - clientWidth > 1;

/**
 * Whether any of a strip's scrollers runs past its room, which is when Show all tabs appears. The
 * tabs' own widths are the stylesheet's (an even share between the minimum and maximum tokens), so a
 * resize needs no script; this only reads each scroller's two widths, on its resize and when the
 * tabs in them change (`tabs`, a key of each scroller's ids), never a tab's box.
 */
export function useStripOverflows(scrollers: readonly RefObject<HTMLElement | null>[], tabs: string): boolean {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const els = scrollers.map((r) => r.current).filter((el): el is HTMLElement => !!el);
    const measure = () => setOver(els.some((el) => overflows(el.scrollWidth, el.clientWidth)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    for (const el of els) ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are stable; which tabs each holds is what moves
  }, [tabs]);
  return over;
}

/** A field the keyboard was typing in, which a press on a tab hands back rather than keeping. */
export const isField = (el: Element | null): el is HTMLElement => el instanceof HTMLElement && el.matches("textarea, input, [contenteditable='true']");

/**
 * What a press on a tab does with the keyboard, for both strips. `from` is what had it when the press
 * began (a tab's click gives it back to a field there). A right-click menu hands it back the same way
 * when it closes, to that field or to nothing: given back to the tab's label, which the right-click
 * focused, an Escape out of the menu ringed the tab as keyboard focus (the owner's shot, 12-25). A menu
 * the keyboard opened had no press, so `menuBack` stays unset and it goes back to the tab.
 */
export function useTabPress() {
  const from = useRef<HTMLElement | null>(null);
  const menuBack = useRef<HTMLElement | null>(null);
  return {
    from,
    menuBack,
    /** The tab's pointerdown, which comes before the press moves the focus. */
    down: () => { from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; },
    /** The tab's contextmenu. */
    menuOpened: () => {
      const back = from.current;
      from.current = null;
      menuBack.current = !back ? null : isField(back) ? back : document.body;
    },
  };
}
