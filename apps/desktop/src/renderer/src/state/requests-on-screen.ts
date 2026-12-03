import { useCallback, useRef, useSyncExternalStore } from "react";

/**
 * Which request cards this window is drawing where someone can see them — the transcript's own
 * cards, in view. The approval popups leave those out: a request answered on screen already does not
 * need a second card in the corner.
 *
 * Window-local on purpose. Each window has its own renderer and its own idea of what is in front of
 * it, and a card visible in another window is not one this window's reader is looking at.
 */
const shown = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<string> = new Set();

function publish() {
  snapshot = new Set(shown.keys());
  for (const l of listeners) l();
}

function mark(requestId: string, visible: boolean) {
  // Counted, because one request can be drawn twice at once (a session open in two panes), and the
  // second card leaving view must not hide the first.
  const n = (shown.get(requestId) ?? 0) + (visible ? 1 : -1);
  if (n > 0) shown.set(requestId, n); else shown.delete(requestId);
  publish();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => snapshot;

export function useRequestsOnScreen(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, read);
}

/** A ref for the element a request card is drawn in, which reports whether any of it is in view. */
export function useOnScreenMark(requestId: string): (el: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    stop.current?.();
    stop.current = null;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    const io = new IntersectionObserver(([entry]) => {
      const now = entry?.isIntersecting ?? false;
      if (now !== visible) { visible = now; mark(requestId, now); }
    });
    io.observe(el);
    stop.current = () => { io.disconnect(); if (visible) mark(requestId, false); };
  }, [requestId]);
}
