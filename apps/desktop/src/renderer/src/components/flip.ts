import { ms } from "./edge-blur";

/**
 * A reordered list moving into its new order (FLIP): note where each item stands before the order
 * changes, then once the new order is laid out, start each one from its old place and let it travel
 * to its new one. Places are measured in the scroller's content, so a scroll between the two readings
 * moves nothing.
 *
 * An item that was not there before, or that arrives from off screen, fades in where it lands, as long
 * as at least half of what is on screen after was on screen before: a tile starting thousands of px away
 * would streak across an empty grid. When fewer than half were, the page has been replaced and the new
 * order is a cut, since fading nearly every tile in at once leaves the grid empty. Under Reduce motion
 * nothing travels or fades: the new order is a cut. The duration and the spring are the motion tokens'
 * (`--dur-move`, `--spring-smooth`), read off the root, so a moment drawn in script spends the same
 * numbers as CSS.
 */
export type FlipPlaces = Map<string, { x: number; y: number }>;

const ITEM = "[data-entry]";

export function flipPlaces(scroller: HTMLElement): FlipPlaces {
  const box = scroller.getBoundingClientRect();
  const places: FlipPlaces = new Map();
  for (const el of scroller.querySelectorAll<HTMLElement>(ITEM)) {
    const r = el.getBoundingClientRect();
    places.set(el.dataset.entry!, { x: r.left - box.left + scroller.scrollLeft, y: r.top - box.top + scroller.scrollTop });
  }
  return places;
}

export function flipPlay(scroller: HTMLElement, before: FlipPlaces): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const root = getComputedStyle(document.documentElement);
  const duration = ms(root.getPropertyValue("--dur-move"));
  const easing = root.getPropertyValue("--spring-smooth").trim() || "ease-out";
  if (duration === 0) return;
  const box = scroller.getBoundingClientRect();
  const now = flipPlaces(scroller);
  const seen = { top: scroller.scrollTop, bottom: scroller.scrollTop + box.height };
  const items = [...scroller.querySelectorAll<HTMLElement>(ITEM)];
  if (items.some((el) => typeof el.animate !== "function")) return;
  const onScreen = (el: HTMLElement, y: number) => y + el.offsetHeight > seen.top && y < seen.bottom;
  /* Only what is on screen after: a page of sixty tiles below the fold has nothing to show. */
  const shown = items.filter((el) => onScreen(el, now.get(el.dataset.entry!)!.y));
  const stayed = new Set(shown.filter((el) => {
    const from = before.get(el.dataset.entry!);
    return from !== undefined && onScreen(el, from.y);
  }));
  /* Fewer than half were on screen before: the page is new, so cut to it. */
  if (stayed.size * 2 < shown.length) return;
  const moves: { el: HTMLElement; dx: number; dy: number }[] = [];
  for (const el of shown) {
    const to = now.get(el.dataset.entry!)!;
    if (!stayed.has(el)) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: "ease-out" });
      continue;
    }
    const from = before.get(el.dataset.entry!)!;
    const dx = from.x - to.x, dy = from.y - to.y;
    if (dx !== 0 || dy !== 0) moves.push({ el, dx, dy });
  }
  /* The farther an item travels, the higher it rides, so one crossing the grid passes over the ones
     stepping aside for it rather than under whichever comes later in the page. */
  moves.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  moves.forEach(({ el, dx, dy }, i) => {
    el.animate([{ transform: `translate(${dx}px, ${dy}px)`, zIndex: i + 1 }, { transform: "none", zIndex: i + 1 }], { duration, easing });
  });
}
