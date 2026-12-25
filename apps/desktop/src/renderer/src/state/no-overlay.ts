/**
 * Plan 11 W2 — the no-overlay layout, as pure geometry.
 *
 * The native browser view composites over EVERY piece of renderer DOM inside its rectangle
 * (proven by W1's screen-sampled live check), so "position the popover above the view" is not a
 * thing that exists. The invariant — no floating surface may intersect a browser view's rect —
 * is enforced here, in the two positioning primitives every floating surface goes through, not by
 * per-callsite discipline:
 *
 *   - anchored surfaces (menus, pickers): `placeAnchored` — preferred side, flip, slide along the
 *     anchor edge, and only then a complement-centered fallback;
 *   - centered surfaces (palette, sheets) need none of this: they are modals, and every browser
 *     view steps aside for a modal (`useModalLayer`);
 *   - the toast stack: `placeToastStack`, along the window's foot (and `yieldViewTo` where nothing
 *     along it is clear); the tooltip: `placeTooltip`, beside its anchor or not at all.
 *
 * Everything here is pure and jsdom-free so the numbers are testable directly (jsdom rects are all
 * zero, so wiring-level tests must mock measurements — these functions are where the real
 * arithmetic lives).
 */

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * The widest non-browser COLUMN of `win`: the widest x-interval not covered by the union of the
 * browser rects' x-projections, as a full-height rect. The union matters — two browser panes
 * side by side must not leave the seam between them looking "free" (each rect individually avoids
 * it, their union does not). Degenerate layouts (browsers spanning the full width) return a
 * zero-width column at the left edge; callers treat that as "no room" rather than dividing by it.
 */
export function complementOf(win: Rect, browserRects: readonly Rect[]): Rect {
  const spans = browserRects
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r): [number, number] => [Math.max(win.x, r.x), Math.min(win.x + win.width, r.x + r.width)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of spans) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  let best: [number, number] = [win.x, win.x]; // zero-width fallback when browsers cover everything
  let cursor = win.x;
  for (const [a, b] of merged) {
    if (a - cursor > best[1] - best[0]) best = [cursor, a];
    cursor = Math.max(cursor, b);
  }
  if (win.x + win.width - cursor > best[1] - best[0]) best = [cursor, win.x + win.width];
  return { x: best[0], y: win.y, width: best[1] - best[0], height: win.height };
}

export type AnchoredInput = {
  /** The trigger's rect; a point-placed (context) menu passes a zero-size rect at the point. */
  anchor: Rect;
  /** The surface's own measured size — a 0×0 size would make every position "clear" and the whole
   *  function untestable, so callers measure first (render hidden, then place). */
  size: Size;
  win: Size;
  align: "left" | "right";
  placement: "down" | "up";
  /** Gap between the anchor edge and the surface: 4 for anchored menus, 0 for point placement. */
  gap: number;
  margin: number;
  /** Browser view rects. Empty reproduces the pre-W2 behavior exactly. */
  avoid: readonly Rect[];
  /** The highest the surface may reach, as the window's top would be. A picker opened from a session's
   *  prompter stops at its pane's top rather than climbing over the bar above it. Default 0. */
  top?: number;
};
export type AnchoredPlacement = {
  left: number; top: number;
  /** The surface sits above its anchor (drives transform-origin). */
  above: boolean;
  /** No position along the anchor edge was clear of the browser views on either side; the surface
   *  was centered over the complement instead. */
  fallback: boolean;
};

/**
 * Anchored placement with rect-avoidance. Order: preferred placement → flipped placement → slid
 * along the anchor edge (nearest clear spot, preferred side first) → complement-centered fallback.
 * The window-edge flip rule is byte-for-byte the pre-W2 one, so with no browser rects nothing
 * about menu placement changes.
 */
export function placeAnchored(i: AnchoredInput): AnchoredPlacement {
  const { anchor: a, size, win, margin, gap } = i;
  const clampX = (x: number) => Math.max(margin, Math.min(x, win.width - size.width - margin));
  const minY = (i.top ?? 0) + margin;
  const clampY = (y: number) => Math.max(minY, Math.min(y, win.height - size.height - margin));
  const baseLeft = clampX(i.align === "right" ? a.x + a.width - size.width : a.x);
  const below = { top: a.y + a.height + gap, above: false };
  const above = { top: a.y - size.height - gap, above: true };
  const fitsBelow = below.top + size.height <= win.height - margin;
  const fitsAbove = above.top >= minY;
  const primary = i.placement === "down" ? (fitsBelow || !fitsAbove ? below : above)
    : (fitsAbove || !fitsBelow ? above : below);
  const secondary = primary === below ? above : below;
  // The other side only where it FITS. Clamped back into the window, a flip with no room is drawn
  // over the anchor itself: a menu off a strip under the window's top edge, with a browser view below,
  // came up over its own "+" and the tabs beside it. Sliding along the edge keeps both in sight.
  const sides = (secondary.above ? fitsAbove : fitsBelow) ? [primary, secondary] : [primary];
  const clear = (r: Rect) => !i.avoid.some((b) => b.width > 0 && b.height > 0 && intersects(r, b));
  const at = (left: number, top: number): Rect => ({ x: left, y: clampY(top), width: size.width, height: size.height });

  for (const s of sides) {
    if (clear(at(baseLeft, s.top))) return { left: baseLeft, top: clampY(s.top), above: s.above, fallback: false };
  }
  // Slide along the (horizontal) anchor edge: candidate lefts are just past the far edges of the
  // offending rects; the nearest clear one to the anchor-aligned left wins.
  for (const s of sides) {
    const top = clampY(s.top);
    const slid = i.avoid
      .flatMap((b) => [b.x - size.width - margin, b.x + b.width + margin])
      .filter((x) => x >= margin && x <= win.width - size.width - margin)
      .filter((x) => clear({ x, y: top, width: size.width, height: size.height }))
      .sort((p, q) => Math.abs(p - baseLeft) - Math.abs(q - baseLeft));
    if (slid.length > 0) return { left: slid[0]!, top, above: s.above, fallback: false };
  }
  // Literally no clear position along the anchor edge on either side: center over the complement
  // rather than cover the view.
  const col = complementOf({ x: 0, y: 0, width: win.width, height: win.height }, i.avoid);
  return {
    left: clampX(col.x + (col.width - size.width) / 2),
    top: clampY((win.height - size.height) / 2),
    above: false, fallback: true,
  };
}

/**
 * A submenu's spot: right of its menu with its first row level with the row that opened it, as an
 * OS submenu stands, or left of the menu where the right side runs off the window or onto a browser
 * view. Null where neither side is clear; the caller then places it as an anchored surface.
 */
export function placeBeside(i: {
  menu: { left: number; right: number }; top: number; size: Size; win: Size; gap: number; margin: number; avoid: readonly Rect[];
}): { left: number; top: number } | null {
  const { size, win, margin } = i;
  const top = Math.max(margin, Math.min(i.top, win.height - size.height - margin));
  for (const left of [i.menu.right + i.gap, i.menu.left - i.gap - size.width]) {
    if (left < margin || left + size.width > win.width - margin) continue;
    const box = { x: left, y: top, width: size.width, height: size.height };
    if (!i.avoid.some((b) => b.width > 0 && b.height > 0 && intersects(box, b))) return { left, top };
  }
  return null;
}

/** The whole pixels free above and below an anchor: inside the window's margins, and under `top`.
 *  Whole, because a surface capped at a fraction lays out a pixel taller and no longer fits. */
export function roomAround(anchor: Rect, winHeight: number, gap: number, margin: number, top = 0): { above: number; below: number } {
  return {
    above: Math.max(0, Math.floor(anchor.y - gap - top - margin)),
    below: Math.max(0, Math.floor(winHeight - margin - anchor.y - anchor.height - gap)),
  };
}

/**
 * How tall a surface whose list can give way may be. It keeps its preferred side while that side
 * holds `floor`, and the list loses rows rather than the surface jumping across its anchor; with
 * less than that it takes the roomier side, as a picker that does not fit either way does.
 */
export function listCap(room: { above: number; below: number }, placement: "down" | "up", floor: number): number {
  const preferred = placement === "up" ? room.above : room.below;
  return preferred >= floor ? preferred : Math.max(room.above, room.below);
}

/** `[lo, hi]` with every blocked span taken out of it, left to right. */
export function freeSpans(lo: number, hi: number, blocked: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  let cursor = lo;
  for (const [a, b] of [...blocked].sort((p, q) => p[0] - q[0])) {
    if (a > cursor) out.push([cursor, Math.min(a, hi)]);
    cursor = Math.max(cursor, b);
    if (cursor >= hi) break;
  }
  if (cursor < hi) out.push([cursor, hi]);
  return out.filter(([a, b]) => b > a);
}

export type ToastPlacement = { left: number; bottom: number; width: number };

/** Dispatched on `document` by a surface the toasts or approvals stand above when it moves without
 *  changing size, which no ResizeObserver hears: the Running tray going to another corner, or the
 *  toast stack moving up over it (the approvals stand above the toasts). Its own motion ending (`transitionend`) is heard as well, since a glide measured
 *  mid-way is where it was, not where it lands. */
export const LIFT_MOVED = "realm:lift-moved";

/**
 * Where the toast stack stands (v2): the window's bottom-right corner, unless something there must
 * not be covered.
 *
 * - `avoid` — the browser views. A toast drawn over one is a toast nobody sees, so the stack moves
 *   along the window's foot to the right-most stretch no view covers, shrinking to `minWidth` before
 *   it gives up.
 * - `lift` — the prompters. The stack may stand ABOVE one, never on it: the send button is at the
 *   corner a bottom-right toast would land on, and a notice that covers the next action is in its way.
 *
 * `height` is the stack's height FANNED OUT, because that is what it becomes under the pointer — a spot
 * clear only of the collapsed stack would let the hover push its upper toasts under a view.
 *
 * The order is the corner's: the right-most stretch the views leave, then the lowest spot in it no
 * prompter is under, as wide as the stretch allows down to `minWidth`. A view moves the stack
 * sideways and a prompter moves it up — never the other way round, which would send a toast across
 * the window to dodge a send button it could simply have stood over. Null when no spot along the foot
 * is clear at all: views cover it end to end, which with the sidebar open cannot happen (its column is
 * never a view), so it means a browser filling a window whose sidebar is folded away. The caller then
 * asks the view beneath to give up the corner instead (`yieldViewTo`).
 */
export function placeToastStack(i: {
  win: Size; width: number; minWidth: number; height: number; margin: number;
  avoid: readonly Rect[]; lift: readonly Rect[];
}): ToastPlacement | null {
  const { win, height, margin } = i;
  const live = (r: Rect) => r.width > 0 && r.height > 0;
  const lifts = i.lift.filter(live);
  const bottoms = [margin, ...lifts.map((r) => win.height - r.y + margin)]
    .filter((b, k, all) => all.indexOf(b) === k && b + height + margin <= win.height)
    .sort((a, b) => a - b);
  let best: (ToastPlacement & { right: number }) | null = null;
  for (const bottom of bottoms) {
    const top = win.height - bottom - height;
    const views = i.avoid
      .filter((r) => live(r) && r.y < top + height && top < r.y + r.height)
      .map((r) => [r.x - margin, r.x + r.width + margin] as const);
    for (const [a, b] of freeSpans(margin, win.width - margin, views)) {
      if (b - a < i.minWidth) continue;
      const width = Math.min(i.width, b - a);
      if (lifts.some((r) => intersects({ x: b - width, y: top, width, height }, r))) continue;
      // Bottoms run lowest first, so on a tie the lower spot is the one already held.
      if (!best || b > best.right) best = { left: b - width, bottom, width, right: b };
    }
  }
  return best && { left: best.left, bottom: best.bottom, width: best.width };
}

/**
 * The bounds a browser view takes while the toasts hold `reserve`: its own, with the bottom given up
 * down to the reserve's top wherever the two overlap. Only ever reached when `placeToastStack` had no
 * spot — the view yields a strip for a few seconds, as the page gives the find bar its height, rather
 * than painting over the one thing the window is trying to say.
 */
export function yieldViewTo(view: Rect, reserve: Rect | null): Rect {
  if (!reserve || !intersects(view, reserve)) return view;
  return { ...view, height: Math.max(0, Math.min(view.height, reserve.y - view.y)) };
}

/** The smallest rect holding every one of `rects`; null for none. */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

export type TooltipSide = "below" | "above" | "right" | "left";

/**
 * A tooltip's spot against its anchor (v2): centred under it; over it where the window's foot or a
 * browser view is in the way below; and beside it — right, then left — where neither is clear, which
 * is a browser toolbar's button with the page under it and the window's top edge over it. Null where
 * no side is: a tooltip is only worth anything next to the thing it names, so there is no further
 * place to go, and the caller hands the element back to the system's own tooltip, which macOS draws
 * above every view. `sides` changes the order the sides are tried in.
 */
export function placeTooltip(i: {
  anchor: Rect; size: Size; win: Size; gap: number; margin: number; avoid: readonly Rect[]; sides?: readonly TooltipSide[];
}): { left: number; top: number; side: TooltipSide } | null {
  const { anchor: a, size, win, gap, margin } = i;
  const clear = (left: number, top: number) => left >= margin && left + size.width <= win.width - margin
    && top >= margin && top + size.height <= win.height - margin
    && !i.avoid.some((b) => b.width > 0 && b.height > 0 && intersects({ x: left, y: top, width: size.width, height: size.height }, b));
  const across = Math.max(margin, Math.min(a.x + (a.width - size.width) / 2, win.width - size.width - margin));
  const level = Math.max(margin, Math.min(a.y + (a.height - size.height) / 2, win.height - size.height - margin));
  const spots: Record<TooltipSide, [number, number]> = {
    below: [across, a.y + a.height + gap],
    above: [across, a.y - gap - size.height],
    right: [a.x + a.width + gap, level],
    left: [a.x - gap - size.width, level],
  };
  for (const side of i.sides ?? ["below", "above", "right", "left"] as const) {
    const [left, top] = spots[side];
    if (clear(left, top)) return { left, top, side };
  }
  return null;
}
