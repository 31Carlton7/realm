/**
 * Press tracking, the way an NSButton does it: the highlight follows the pointer for as long as the
 * button is held. Drag off and it lets go at once; drag back on and it takes the highlight again;
 * release off it and nothing is clicked. The last part the browser already does. The first two it
 * cannot: Chromium drops `:active` the moment a held pointer leaves the element and never hands it
 * back, and the fill it drops fades out on the hover rung instead of snapping.
 *
 * So the press is marked up rather than inferred: `data-pressed` while the pointer is down AND over
 * the control, and `data-press-tracking` for the whole of the press, which is what lets the
 * stylesheet zero the transition in both directions while a press is being tracked (styles.css,
 * Press). A keyboard press on a button is left alone — Space on a focused button is still `:active`,
 * and the stylesheet asks for that separately.
 *
 * A control laid over its whole row, like the Library's `.library-open`, carries `data-press-row`,
 * and its press is marked on the row too, the keyboard's included. The row's fill then needs no
 * `:has()` on a press state, which made every press anywhere in the app restyle the page.
 */
export const PRESSABLE = [
  "button", '[role="button"]', '[role^="menuitem"]', '[role="option"]', '[role="tab"]', '[role="switch"]',
  'input[type="checkbox"]',
].join(", ");

export function installPressTracking(doc: Document): () => void {
  const win = doc.defaultView!;
  let held: HTMLElement | null = null;
  let keyed: Element | null = null;

  const inside = (el: Element, x: number, y: number) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  };
  const rowOf = (el: Element) => (el.hasAttribute("data-press-row") ? el.parentElement : null);
  const mark = (el: Element, pressed: boolean) => {
    el.toggleAttribute("data-pressed", pressed);
    rowOf(el)?.toggleAttribute("data-pressed", pressed);
  };
  const end = () => {
    if (!held) return;
    mark(held, false);
    held.removeAttribute("data-press-tracking");
    held = null;
  };
  // Space presses a focused button only when nothing before the page took the key (Quick Look does).
  const keyDown = (e: KeyboardEvent) => {
    if (e.key !== " " || e.defaultPrevented || !(e.target instanceof Element)) return;
    const row = rowOf(e.target);
    if (!row || !e.target.matches(":focus-visible")) return;
    keyed = row;
    row.setAttribute("data-pressed", "");
  };
  const keyEnd = (e: Event) => {
    if (!keyed || (e instanceof KeyboardEvent && e.key !== " ")) return;
    keyed.removeAttribute("data-pressed");
    keyed = null;
  };
  const down = (e: PointerEvent) => {
    end();
    if (e.button !== 0 || e.pointerType === "touch") return;
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>(PRESSABLE) : null;
    if (!target || target.matches(":disabled, [aria-disabled='true']")) return;
    held = target;
    held.setAttribute("data-press-tracking", "");
    mark(held, true);
  };
  const move = (e: PointerEvent) => {
    if (!held) return;
    if (!held.isConnected) { held = null; return; }
    mark(held, inside(held, e.clientX, e.clientY));
  };

  doc.addEventListener("pointerdown", down, { capture: true, passive: true });
  doc.addEventListener("pointermove", move, { capture: true, passive: true });
  doc.addEventListener("pointerup", end, { capture: true, passive: true });
  doc.addEventListener("pointercancel", end, { capture: true, passive: true });
  doc.addEventListener("keydown", keyDown);
  doc.addEventListener("keyup", keyEnd);
  doc.addEventListener("focusout", keyEnd);
  // A press that ends somewhere the page never hears about — over another app, or in an OS menu.
  win.addEventListener("blur", end);
  win.addEventListener("blur", keyEnd);
  return () => {
    end();
    if (keyed) keyed.removeAttribute("data-pressed");
    doc.removeEventListener("keydown", keyDown);
    doc.removeEventListener("keyup", keyEnd);
    doc.removeEventListener("focusout", keyEnd);
    win.removeEventListener("blur", keyEnd);
    doc.removeEventListener("pointerdown", down, { capture: true });
    doc.removeEventListener("pointermove", move, { capture: true });
    doc.removeEventListener("pointerup", end, { capture: true });
    doc.removeEventListener("pointercancel", end, { capture: true });
    win.removeEventListener("blur", end);
  };
}
