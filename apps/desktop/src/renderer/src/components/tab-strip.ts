import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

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
 * Where a strip scrolls to so a tab `width` wide at `left` (in the strip's content) stands clear of its
 * dissolve, `band` deep at each end; null when it already does. A tab wider than the room between the
 * bands lines up its start, where its title reads from.
 */
export function scrollToShow(left: number, width: number, scrollLeft: number, clientWidth: number, maxScroll: number, band: number): number | null {
  const to = left < scrollLeft + band || width > clientWidth - 2 * band ? left - band
    : left + width > scrollLeft + clientWidth - band ? left + width - clientWidth + band
    : scrollLeft;
  const clamped = Math.min(Math.max(to, 0), Math.max(maxScroll, 0));
  return clamped === scrollLeft ? null : clamped;
}

/**
 * The tab showing is brought clear of the strip's dissolve when it CHANGES (chosen, or opened past the
 * strip's end), and on whatever the returned function is called for: the strip starting to run over,
 * and its size settling after a resize (`useStripOverflows`). A strip someone has scrolled by hand
 * otherwise stays where they put it. It reads the shown tab's offsets and the strip's scroll box, and
 * writes only when the tab is out of view.
 */
export function useActiveTabInView(strip: RefObject<HTMLElement | null>, active: string | null, selector: string): () => void {
  const bring = useCallback(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>(selector);
    if (!el || !tab) return;
    const band = parseFloat(getComputedStyle(el).getPropertyValue("--fade-w")) || 0;
    // offsetLeft ignores the strip's scroll; it is measured from the strip only when the strip positions it.
    const left = tab.offsetParent === el ? tab.offsetLeft : tab.offsetLeft - el.offsetLeft - el.clientLeft;
    const to = scrollToShow(left, tab.offsetWidth, el.scrollLeft, el.clientWidth, el.scrollWidth - el.clientWidth, band);
    if (to !== null) el.scrollLeft = to;
  }, [strip, selector]);
  useLayoutEffect(bring, [active, bring]);
  return bring;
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
    // No pins never crowd, so there is nothing to watch: the strip resizes on every frame of a divider drag.
    if (!el || pins === 0) { setCrowd(false); return; }
    // The tokens are read once, the width on each resize: asking for styles on every frame of a drag
    // made the browser work them out again each time.
    const style = getComputedStyle(el);
    const token = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
    const pinnedWidth = token("--tab-w-pinned"), gap = parseFloat(style.columnGap) || 0, share = token("--tab-pins-share");
    const measure = () => setCrowd(pinsCrowd(pins, pinnedWidth, gap, el.clientWidth, share));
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

/** How long a strip's size stays still before a resize counts as settled. */
export const SETTLE_MS = 200;

/**
 * Whether any of a strip's scrollers runs past its room, which is when Show all tabs appears. The
 * tabs' own widths are the stylesheet's (an even share of the strip, down to the minimum), so a
 * resize needs no script; this only reads each scroller's two widths, on its resize and when the
 * tabs in them change (`tabs`, a key of each scroller's ids), never a tab's box. `settled` runs once
 * when the strip starts to run over and once after each resize settles, never per frame of one.
 * `pins` says whether the pinned tabs' scroller, drawn only some of the time, is there to watch.
 */
export function useStripOverflows(scrollers: readonly RefObject<HTMLElement | null>[], tabs: string, pins: boolean, settled?: () => void): boolean {
  const [over, setOver] = useState(false);
  const onSettled = useRef(settled);
  onSettled.current = settled;
  const drawn = () => scrollers.map((r) => r.current).filter((el): el is HTMLElement => !!el);
  const measure = () => setOver(drawn().some((el) => overflows(el.scrollWidth, el.clientWidth)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are stable; which tabs each holds is what moves
  useLayoutEffect(measure, [tabs]);
  /* One observer for as long as the scrollers last, never one per list of tabs: an observer reports
     every box it starts on, which would read as a resize and pull a strip scrolled by hand back to
     the tab showing. */
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      measure();
      clearTimeout(timer);
      timer = setTimeout(() => onSettled.current?.(), SETTLE_MS);
    });
    for (const el of drawn()) ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are stable; only the pins' scroller comes and goes
  }, [pins]);
  // After the render that brings Show all tabs in, which takes its width from the scroller.
  useLayoutEffect(() => { if (over) onSettled.current?.(); }, [over]);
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
  const press = {
    menuBack,
    /** The tab's pointerdown, which comes before the press moves the focus. */
    down: () => { from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; },
    /** What had the keyboard when the press began, once: a press that ends without a menu (a click, a drag) is over. */
    take: () => {
      const back = from.current;
      from.current = null;
      return back;
    },
    /** The tab's contextmenu. */
    menuOpened: () => {
      const back = press.take();
      menuBack.current = !back ? null : isField(back) ? back : document.body;
    },
  };
  return press;
}
