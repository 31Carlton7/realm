import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { intersects, placeAnchored, placeBeside, roomAround } from "../state/no-overlay";
import { useAppStoreMaybe, useBrowserRects } from "../state/store";
import { prefersReducedMotion } from "../reduced-motion";

export type PopoverPosition = { left: number; top: number; origin: string };
export type AnchoredPopover = {
  /** `null` until the surface has been measured. */
  pos: PopoverPosition | null;
  /** The exit is running: the surface is still in the DOM but is on its way out. */
  closing: boolean;
  /** Dismiss. Where the surface has an exit this holds it on screen for `EXIT_MS` first. */
  close: () => void;
  /** The height free on each side of the anchor, inside the same bounds the placement keeps to.
   *  `null` until placed, and for a surface placed at a point. */
  room: { above: number; below: number } | null;
};

const MARGIN = 6;
/** How long a closing surface stays in the DOM. This is the same fact as `rl-menu-out`'s duration —
 *  a timer shorter than the animation clips the exit, a longer one parks a finished surface on
 *  screen — so styles.test.ts pins the two together against the `--dur-press` rung. */
const EXIT_MS = 120;

/** One anchored surface while it is up. */
type Open = { surface: RefObject<HTMLElement | null>; anchor?: RefObject<HTMLElement | null> };
/**
 * The anchored surfaces up now, oldest first. A surface opened from INSIDE another — the model picker
 * from a row of Code review's instructions — is part of it while both are up: a press in it is not a
 * press outside the first, and Escape is the newest one's. Each listens on the window, where Escape
 * reached them in the order they mounted, so the one underneath closed first and took the one on top
 * with it (design.md, the two overlays that both answer Escape).
 */
const opened: Open[] = [];

/** Whether an anchored surface is up and `target` is in none of them: the app behind a menu. */
export function behindOpenSurface(target: Node): boolean {
  return opened.length > 0 && !opened.some((s) => holds(s, target));
}

/** Whether `target` is in `s`, or in a surface opened from inside it. */
function holds(s: Open, target: Node): boolean {
  if (s.surface.current?.contains(target)) return true;
  return opened.slice(opened.indexOf(s) + 1).some((later) => {
    const anchor = later.anchor?.current;
    return !!anchor && !!s.surface.current?.contains(anchor) && holds(later, target);
  });
}

/**
 * Placement and dismissal for a portalled surface anchored to a control — everything `Menu` and the
 * prompter's `ModelPicker` share, minus the contents and minus each one's own focus model (a menu
 * roves across its items; the picker starts in its search field).
 *
 * `pos` is `null` until the surface has been measured; render at `-9999` and `visibility: hidden`
 * until then, so the flip decision is never visible as a jump.
 *
 * `exit` opts the surface into §6's popover exit. React unmounts a `{open && <Popover/>}` child the
 * instant its parent says so, which leaves no frame for an exit to run in, so the delay lives here:
 * `close()` marks the surface closing, hands focus back, and only then tells the parent. The caller
 * must render that state as inert and pointer-transparent — a surface that is visually gone but
 * still hit-testable is worse than no exit at all. Surfaces that enter instantly close instantly:
 * enter and exit are one decision per surface, not two.
 */
export function useAnchoredPopover({ ref, anchorRef, at, beside, align = "left", placement = "down", onClose, onEscape, returnFocusRef, exit = false, exitMs = EXIT_MS, onPlace, withinPane = false }: {
  ref: RefObject<HTMLElement | null>;
  anchorRef?: RefObject<HTMLElement | null>;
  /** Place at a point instead of against an anchor (context menus). */
  at?: { x: number; y: number };
  /** Place beside a menu, level with `top` (a submenu): right of it, or left where the right is not
   *  clear. `anchorRef` is then the row it opened from. */
  beside?: { left: number; right: number; top: number };
  align?: "left" | "right";
  placement?: "down" | "up";
  onClose: () => void;
  /** Escape, before it closes the surface: true keeps it open, the key spent — a list showing one of
   *  its own levels steps back out of it rather than going. */
  onEscape?: () => boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  exit?: boolean;
  /** How long the exit holds the surface, when it runs one: the length of the stylesheet's exit. */
  exitMs?: number;
  /** Told which side of its anchor the surface landed on, each time it is placed. */
  onPlace?: (above: boolean) => void;
  /** Keep to the anchor's pane: never above the top of its `.panel-body`, so a picker opened upward
   *  from a prompter stops under the pane's bar. Everything else keeps to the window. */
  withinPane?: boolean;
}): AnchoredPopover {
  const [pos, setPos] = useState<PopoverPosition | null>(null);
  const [closing, setClosing] = useState(false);
  const [room, setRoom] = useState<{ above: number; below: number } | null>(null);
  const closingRef = useRef(false);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const self = useRef<Open>({ surface: ref, anchor: anchorRef }).current;
  self.anchor = anchorRef;
  /** Off the stack: once it is on its way out, the key and the presses are the ones under it again. */
  const leave = useCallback(() => {
    const at = opened.indexOf(self);
    if (at >= 0) opened.splice(at, 1);
  }, [self]);
  // W2's no-overlay invariant, enforced in the primitive: browser view rects are avoided by every
  // anchored surface (preferred side → flip → slide along the anchor edge → complement fallback).
  // [] outside the provider, which makes placeAnchored the pre-W2 placement exactly.
  const browserRects = useBrowserRects();
  const onPlaceRef = useRef(onPlace);
  onPlaceRef.current = onPlace;
  /* Where no spot round the anchor is clear of every browser view (a page filling the window beside a
     folded sidebar, or a column too narrow for the surface), the views step aside as they do for a
     sheet (`useModalLayer`), each leaving a still of its page, and the surface waits for them to go
     before it shows. No row is ever drawn under a page. Once asked, they stay aside until it closes:
     coming back would put the surface's spot in question again. */
  const store = useAppStoreMaybe();
  const [covered, setCovered] = useState(false);
  const coveredRef = useRef(false);
  useLayoutEffect(() => (covered ? store?.getState().openModalLayer() : undefined), [covered, store]);
  const besideLeft = beside?.left, besideRight = beside?.right, besideTop = beside?.top;

  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const place = () => {
      // A closing surface is frozen where it was dismissed. Its anchor may already have gone with
      // the action that dismissed it (a menu item that closes its own pane), and re-placing against
      // a missing anchor would fling the surface to the window corner mid-fade.
      if (closingRef.current) return;
      /* The LAID-OUT size, not the painted one. A surface is first measured while its entrance is
         still running — §6's scale-in from .97 — and a box read through that transform is 3% small:
         the model picker opened 11px right of its chip and 15px down over it, and sat there until its
         content next changed size, when it jumped to where it belonged — taking the fast-mode bolt
         out from under the pointer that had just pressed it. jsdom lays nothing out (its offsets are
         all 0), and there the rect is the size. */
      const box = el.getBoundingClientRect();
      const width = el.offsetWidth || box.width, height = el.offsetHeight || box.height;
      const win = { width: window.innerWidth, height: window.innerHeight };
      const views = browserRects.filter((b) => b.width > 0 && b.height > 0);
      if (coveredRef.current && views.length > 0) return;
      const stepAside = () => { coveredRef.current = true; setCovered(true); };
      if (besideLeft !== undefined && besideRight !== undefined && besideTop !== undefined) {
        const beside = { menu: { left: besideLeft, right: besideRight }, top: besideTop, size: { width, height }, win, gap: 4, margin: MARGIN };
        const spot = placeBeside({ ...beside, avoid: views });
        if (spot) {
          setPos((prev) => prev && prev.left === spot.left && prev.top === spot.top ? prev : { ...spot, origin: "top left" });
          return;
        }
        if (placeBeside({ ...beside, avoid: [] })) { stepAside(); return; }
      }
      const a = at ? { x: at.x, y: at.y, width: 0, height: 0 } : anchorRef?.current?.getBoundingClientRect();
      if (!a) { setPos({ left: MARGIN, top: MARGIN, origin: "top left" }); return; }
      const top = withinPane && !at ? anchorRef?.current?.closest(".panel-body")?.getBoundingClientRect().top ?? 0 : 0;
      // The portalled picker needs to know whether its anchor is over a session picture.
      const pane = anchorRef?.current?.closest<HTMLElement>(".session-pane");
      el.toggleAttribute("data-over-picture", !!pane?.querySelector(":scope > .hero-backdrop"));
      const placed = placeAnchored({
        anchor: { x: a.x, y: a.y, width: a.width, height: a.height },
        size: { width, height },
        win,
        align, placement: at ? "down" : placement, gap: at ? 0 : 4, margin: MARGIN,
        avoid: views, top,
      });
      if (views.some((b) => intersects({ x: placed.left, y: placed.top, width, height }, b))) { stepAside(); return; }
      if (!at && besideTop === undefined) {
        const r = roomAround(a, window.innerHeight, 4, MARGIN, top);
        setRoom((prev) => prev && prev.above === r.above && prev.below === r.below ? prev : r);
      }
      // §6: the 140ms scale-in is origin-aware — the surface grows out of the corner nearest its
      // trigger. The vertical half flips with the surface itself (one that flipped above its anchor
      // grows upward); the horizontal half follows `align`. A point-placed menu grows from its point.
      const origin = `${placed.above ? "bottom" : "top"} ${align === "right" ? "right" : "left"}`;
      onPlaceRef.current?.(placed.above);
      // Same numbers → same object, so the ResizeObserver's synchronous first callback (and any
      // resize that does not actually move the surface) costs nothing and cannot cycle.
      setPos((prev) => prev && prev.left === placed.left && prev.top === placed.top && prev.origin === origin
        ? prev : { left: placed.left, top: placed.top, origin });
    };
    place();
    // A surface whose CONTENT changes height after mount was placed against the height it had at
    // mount, and the flip/clamp decision goes stale: the icon picker's tabs swing it between ~150px
    // (Generated) and ~470px (Emoji), which off a low anchor hangs it off the bottom of the window.
    // Re-place on its own resize — menus, whose contents never move, observe a size that never fires.
    // The browser calls the observer after layout and paints as soon as it returns, and a state update
    // made there renders in a later task, a frame late: the `/` list was painted once below the
    // prompter as it opened (placed at its uncapped height, before `room` capped it) and once at a
    // taller list's top as it narrowed. So the new place, and the side `onPlace` reports, are
    // committed before the observer returns.
    const ro = new ResizeObserver(() => flushSync(place));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, at, anchorRef, besideLeft, besideRight, besideTop, align, placement, browserRects, withinPane]);

  // Focus restore. The target is captured once at mount, before any roving focus moves into the
  // surface, so it is the trigger unless the caller overrides it. It runs exactly once: an exiting
  // surface hands focus back when it is dismissed rather than when it finally unmounts, so the two
  // paths both come through here and the second one is a no-op.
  const restore = useRef<HTMLElement | null>(null);
  const restored = useRef(false);
  const restoreFocus = useCallback(() => {
    if (restored.current) return;
    restored.current = true;
    const target = returnFocusRef?.current ?? restore.current;
    // The trigger may have unmounted with the surface (e.g. a menu's own Close removed the pane):
    // fall back to the focused panel — a deliberate body-safe no-op when it isn't focusable.
    if (target?.isConnected) target.focus?.();
    else document.querySelector<HTMLElement>(".panel[data-focused]")?.focus?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- returnFocusRef is a ref, read at call time
  }, []);

  // `onClose` is read through a ref so the exit timer, armed once, cannot fire a stale one.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Commit a running exit now. An exit is a courtesy and it stops being one the moment the user
   *  does something else, so the next press ends it rather than waiting it out.
   *
   *  Called from pointerdown and keydown, and deliberately NOT from the click that follows a
   *  pointerdown: the parent has to be told BETWEEN the two events. React then unmounts the surface
   *  before the click toggles it back open, and the re-opened one is a fresh mount with its own
   *  focus and its own state. Told during the click instead, the parent re-opens the very element
   *  that is mid-exit — React reuses it, `closing` never clears, and the menu is stuck invisible and
   *  inert forever, which is precisely the leak this feature must not introduce. */
  const flush = useCallback(() => {
    if (!closingRef.current || !timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    onCloseRef.current();
  }, []);

  const close = useCallback(() => {
    if (closingRef.current) return;
    // Reduced motion skips the hold rather than running it at zero duration. The global
    // `animation: none !important` would otherwise leave the surface fully painted and merely
    // unusable for the length of an exit nobody asked to see.
    if (!exit || prefersReducedMotion()) { onCloseRef.current(); return; }
    closingRef.current = true;
    leave();
    setClosing(true);
    // Focus leaves with the gesture, not with the unmount: the surface goes inert this frame, and a
    // keystroke in the gap between the two would otherwise land on <body>.
    restoreFocus();
    timer.current = setTimeout(() => onCloseRef.current(), exitMs);
  }, [exit, exitMs, restoreFocus, leave]);

  useLayoutEffect(() => {
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opened.push(self);
    return () => {
      leave();
      // The parent may unmount the surface out from under a running exit (its pane closed, the
      // session switched). Dropping the timer here is what keeps that from calling `onClose` on a
      // parent that has already moved on.
      if (timer.current) clearTimeout(timer.current);
      restoreFocus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only
  }, []);

  useLayoutEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (closingRef.current) { flush(); return; }
      const target = e.target as Node;
      if (holds(self, target)) return;
      // The trigger lives OUTSIDE the portal, so an anchored surface would otherwise close on its own
      // trigger's pointerdown and the following click would reopen it — flicker, focus ping-pong, and
      // no way to dismiss by clicking the control again. Leave the trigger to its own toggle.
      if (anchorRef?.current?.contains(target)) return;
      close();
    };
    // A surface already on its way out must not keep swallowing Escape: the key belongs to whatever
    // is behind it for the rest of the exit.
    const onKey = (e: KeyboardEvent) => {
      if (closingRef.current) { flush(); return; } // and Escape passes through: the key is the app's again
      if (e.key !== "Escape") return;
      // A surface opened over this one takes the key first; this one answers the next.
      if (opened[opened.length - 1] !== self) return;
      e.stopPropagation();
      if (onEscapeRef.current?.()) { e.preventDefault(); return; }
      close();
    };
    // The press is deferred so the click that opened the surface doesn't immediately close it. The key
    // is not: an Escape typed straight after the press would otherwise reach no one.
    window.addEventListener("keydown", onKey, true);
    const id = setTimeout(() => { window.addEventListener("pointerdown", onDown); }, 0);
    // A press in a browser pane's page is outside every surface, and only main hears it.
    const offPage = window.realm?.onPagePressed?.(() => { if (closingRef.current) flush(); else close(); });
    return () => { clearTimeout(id); offPage?.(); window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey, true); };
  }, [ref, close, flush, anchorRef, self]);

  return { pos, closing, close, room };
}
