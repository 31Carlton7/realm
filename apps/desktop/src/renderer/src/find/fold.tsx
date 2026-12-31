import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/**
 * Folded text that ⌘F can still find.
 *
 * A fold draws its body only once opened, and find reads drawn words, so while the bar has words to
 * find every fold in the transcript draws its body hidden. Stepping to a match inside one opens it.
 * The hidden body is the same element the open fold shows, so a match found in it is still a match
 * once it is on screen.
 */

/** Whether the find bar is finding in this transcript: it marks `.transcript-wrap` with `data-finding`. */
export const Finding = createContext(false);

export function useFinding(wrap: RefObject<HTMLElement | null>): boolean {
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = () => setFinding(el.hasAttribute("data-finding"));
    read();
    const observer = new MutationObserver(read);
    observer.observe(el, { attributes: true, attributeFilter: ["data-finding"] });
    return () => observer.disconnect();
  }, [wrap]);
  return finding;
}

const openers = new WeakMap<Element, () => void>();

/** How to open the fold whose body is `el`, or null when it is not a fold or is open already. A body
 *  drawn cut short rather than hidden (a thought's title past its third line) says so with
 *  `data-folded`. */
export function foldOpener(el: Element): (() => void) | null {
  const open = openers.get(el);
  return open && (el.hasAttribute("hidden") || el.hasAttribute("inert") || el.hasAttribute("data-folded")) ? open : null;
}

/** For a fold that hides its body some other way than `hidden` (a tool card's `inert` clip): whether
 *  to draw the body, and the ref for the element that is hidden while the fold is shut. */
export function useFold(open: boolean, onOpen: () => void): { drawn: boolean; ref: (el: HTMLElement | null) => (() => void) | undefined } {
  const finding = useContext(Finding);
  const latest = useRef(onOpen);
  latest.current = onOpen;
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    openers.set(el, () => latest.current());
    return () => { openers.delete(el); };
  }, []);
  return { drawn: open || finding, ref };
}

/** A fold's body: nothing while shut, unless find is looking, and then drawn hidden. */
export function Fold({ open, onOpen, children }: { open: boolean; onOpen: () => void; children: ReactNode }) {
  const fold = useFold(open, onOpen);
  return fold.drawn ? <div className="find-fold" ref={fold.ref} hidden={!open}>{children}</div> : null;
}
