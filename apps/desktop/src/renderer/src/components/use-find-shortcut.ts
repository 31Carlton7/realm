import { useEffect, useRef, type RefObject } from "react";

/** ⌘F focuses the page's own search field and selects what it holds, but only on the focused
 *  pane and only when no other handler has taken the key. A pane that is mounted but hidden has no
 *  layout, so it leaves the chord alone. `reveal` opens a field that is not drawn yet; `anchor` is
 *  what to measure while it is not. */
export function useFindShortcut(field: RefObject<HTMLInputElement | null>, focused: boolean, reveal?: () => void, anchor?: RefObject<HTMLElement | null>) {
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    if (!focused) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.metaKey || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f") return;
      const input = field.current;
      if (!(input ?? anchor?.current)?.getClientRects().length) return;
      event.preventDefault();
      if (!input) { latest.current?.(); return; }
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [field, anchor, focused]);
}
