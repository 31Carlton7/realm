import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { attachEdgeBlur } from "./edge-blur";
import { afterWindowResize, windowResizing } from "../window-resize";

/**
 * The two ends of a scroller, dissolved when there is something under them.
 *
 * A fade that is always drawn softens the first line of a list that has not been scrolled — which on
 * a settings page means the section heading arrives smudged, reading as a rendering fault rather
 * than as depth. The dissolve's whole job is to say "there is more this way", so it appears exactly
 * when that is true.
 *
 * `scrollTop` rather than an IntersectionObserver: the question is about the SCROLLER's position,
 * not about any particular child's visibility, and a list whose first row is taller than the
 * viewport would never trip an observer at all.
 *
 * `axis` picks which pair of ends is being asked about. A horizontal strip has exactly the same
 * question to answer — "is there more of me off to the side" — and answering it with a second copy
 * of this hook would be two implementations of one tolerance.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>, axis: "y" | "x" = "y", holdEnd?: () => boolean): { start: boolean; end: boolean } {
  const [edges, setEdges] = useState({ start: false, end: false });
  /* While `holdEnd` answers yes, the far end stays as it was, and it catches up on the first render
     after. The transcript holds it while a card folds: the turn closing under the card runs the column
     past the scroller for a moment, and an end opened for that moment builds the edge blur. */
  const hold = useRef(holdEnd);
  const held = useRef(false);
  const shownEnd = useRef(false);
  /* No dependency array, and an identity check instead. The element a ref points at is not a
     dependency React can see: a pane that reads "Reading the working tree…" first and renders its
     list a beat later has a null ref on the mount this would otherwise have run on, and an effect
     keyed on `[ref, axis]` never runs again — so the scroller that finally appeared was never
     listened to and never dissolved. Running on every render costs an identity comparison in the
     case where nothing changed, which is every render but one. */
  const attached = useRef<{ el: HTMLElement | null; axis: string; off: () => void; measure: () => void } | null>(null);
  useEffect(() => {
    hold.current = holdEnd;
    const el = ref.current;
    if (attached.current && attached.current.el === el && attached.current.axis === axis) {
      if (held.current) attached.current.measure();
      return;
    }
    attached.current?.off();
    if (!el) { attached.current = null; return; }
    const measure = () => {
      const slack = axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
      const at = axis === "y" ? el.scrollTop : el.scrollLeft;
      const start = at > 2;
      // 2px of tolerance at both ends: sub-pixel layout and elastic scrolling both land a pixel
      // short of the exact number, and an end that flickers on at rest is worse than none.
      const open = slack > 2 && at < slack - 2;
      // Asked only when the end would change, so a scroll or a streamed token does not pay for it.
      held.current = open !== shownEnd.current && (hold.current?.() ?? false);
      const end = held.current ? shownEnd.current : open;
      shownEnd.current = end;
      // The same answer keeps the same state. A new object per scroll event re-rendered whoever owns
      // the scroller on every frame of a scroll — in a session pane, the whole transcript.
      setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    // Content arriving (a list loading, a card unfolding) changes whether there is anything below
    // without any scrolling happening.
    // Reading scrollHeight lays the column out, so while the window is resized the ends wait for it to
    // settle: every row reports each new width, and the ends do not change with it.
    let waiting = () => {};
    const sized = () => { if (windowResizing()) waiting = afterWindowResize(measure); else measure(); };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sized);
    ro?.observe(el);
    for (const child of Array.from(el.children)) ro?.observe(child);
    attached.current = { el, axis, measure, off: () => { el.removeEventListener("scroll", measure); ro?.disconnect(); waiting(); } };
  });
  useEffect(() => () => { attached.current?.off(); attached.current = null; }, []);
  return edges;
}

/**
 * The dissolve itself: a MASK on the scroller, marked up as `data-dissolve` for the stylesheet.
 *
 * A mask paints nothing. Over its last `--fade-h` the content's own alpha runs to zero and what is
 * revealed is whatever was always behind it — the pane's ground, the material under the sidebar, or
 * the opaque page tone under reduced transparency — so it is right on every surface without being
 * told which one it is on. Where chrome sits over the scroller, `EdgeBlur` (below) softens the
 * content on its way out as well.
 *
 * Written as an attribute rather than as an inline style so the depths stay in the stylesheet with
 * the rest of the fade tokens: a surface that wants a shallower top band sets `--fade-top-h`, and
 * the mask follows it.
 */
export function useDissolve(ref: RefObject<HTMLElement | null>, axis: "y" | "x" = "y", holdEnd?: () => boolean) {
  const edges = useScrollEdges(ref, axis, holdEnd);
  const { start, end } = edges;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const key = axis === "y" ? "dissolve" : "dissolveX";
    // Every render, for the reason above: the element may not have existed on the last one.
    /* Set even when neither end is active, and left set on the way out. The attribute is what
       declares the mask, and the depths inside it are what animate: remove it and the mask goes in
       one frame, which is the pop the bands' opacity transition used to cover. With it in place and
       no ends named, both depths run to zero and the dissolve fades out instead. */
    const ends = [start ? "start" : "", end ? "end" : ""].filter(Boolean).join(" ");
    // Only when it changes: rewriting the same value on every render still costs a style recalc.
    if (el.dataset[key] !== ends) el.dataset[key] = ends;
  });
  return edges;
}

/**
 * The edge blur: the progressive blur a scroller wears where chrome sits over it — the pane bar
 * above the transcript, the prompter below it, a page's column under the pane bar. Content blurs
 * softly as it nears the bar, the way Photos dissolves a grid under its toolbar, and no slab is
 * drawn: the blur is a filter on the scroller itself (`edge-blur.ts`), so what passes under the bar
 * is replaced by its blurred self rather than having a blurred copy laid over it. The fade is still
 * the mask's (`useDissolve`). Only chrome over content gets one: a menu, a sheet or a list in a card
 * keeps the mask alone on its plain surface.
 */
export function useEdgeBlur(ref: RefObject<HTMLElement | null>, { start, end }: { start: boolean; end: boolean }) {
  const blur = useRef<{ el: HTMLElement; set: (start: boolean, end: boolean) => void; stop: () => void } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (blur.current?.el !== el) {
      blur.current?.stop();
      blur.current = el ? { el, ...attachEdgeBlur(el) } : null;
    }
    blur.current?.set(start, end);
  });
  useEffect(() => () => { blur.current?.stop(); blur.current = null; }, []);
}

/**
 * The dissolve as a component, so the call sites that already stand one beside their scroller keep
 * reading the way they did. It renders nothing: what it does is mark the scroller it was given.
 */
export function ScrollFades({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  useDissolve(scroller);
  return null;
}

/** The same, for a strip that scrolls sideways. Same primitive, same tokens, same gating — a
 *  horizontal scroller that dissolved differently from every vertical one would read as a different
 *  material. */
export function ScrollFadesX({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  useDissolve(scroller, "x");
  return null;
}

/** Convenience for the common case: one ref, wired to one scrolling column. */
export function useFadedScroller() {
  const ref = useRef<HTMLDivElement>(null);
  return { ref, fades: <ScrollFades scroller={ref} /> };
}

/**
 * The page pattern's reading column, with its dissolve.
 *
 * The dissolve belongs to the SCROLLER, not to `.page-body`, which is the column AND the rail beside
 * it: a band hung off the parent was drawn over the rail — over the first tab wide, and over the
 * whole tab strip once the body stands its parts up into a column at narrow widths. A smeared
 * navigation row reads as a rendering fault, and it is the one thing on the page that must stay
 * legible while the content under it scrolls. Masking the scroller cannot reach the rail at all.
 *
 * It owns the ref as well, because every page that had one used it for nothing else.
 *
 * A page's head goes IN here, as its first child, and scrolls away with what it names: a head pinned
 * above the column read as a sticky header on every page (the owner, 10-05: "the header shouldn't be
 * sticky at all"). Inside the column it already starts where the content does, past the rail, so it
 * needs no indent of its own to line up with it.
 */
export function PageScroll({ children, wide = false }: { children: ReactNode;
  /** Opt out of the reading measure, for a column of work that wants the width — the Library's grid
   *  of files, the Tasks lens — rather than one of prose. */
  wide?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  useEdgeBlur(scroller, useDissolve(scroller));
  return (
    <div className="page-scroll">
      <div className="page-content" ref={scroller} data-wide={wide || undefined}>{children}</div>
    </div>
  );
}
