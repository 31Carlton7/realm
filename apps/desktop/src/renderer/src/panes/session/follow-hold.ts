/** A view's head in a reply: its buttons are what a reader aims at while the view below takes its height. */
export const VIEW_HEAD = ".agent-view .app-view-head";

/**
 * Whether the transcript should leave its offset alone for now: while the pointer is over a view's head,
 * and while a press made in the transcript is held. Following the end moves everything above it by what
 * grew below, so a press aimed at a head as its view takes its height would land on whatever moved under
 * the pointer. `resume` is called when the hold ends, to catch up with what grew meanwhile.
 *
 * What is under the pointer is read where it rests when asked, not kept as the element it entered: a
 * reply that settles draws its view's head anew under a pointer that has not moved.
 */
export function followHold(scroller: HTMLElement, resume: () => void) {
  let point: { x: number; y: number; target: Element } | null = null;
  let pressed = false;
  const overHead = () => {
    if (!point) return false;
    const at = document.elementFromPoint?.(point.x, point.y) ?? point.target;
    return at.isConnected && scroller.contains(at) && at.closest(VIEW_HEAD) !== null;
  };
  const held = () => pressed || overHead();
  let wasHeld = false;
  // The browser follows too: its scroll anchoring keeps the row under the view (the reply's actions) where it
  // was as the view grows, which scrolls everything above up just the same. It is off while the hold is on.
  const anchor = (on: boolean) => { scroller.style.overflowAnchor = on ? "" : "none"; };
  const changed = () => {
    const now = held();
    anchor(!now);
    if (wasHeld && !now) resume();
    wasHeld = now;
  };
  const move = (e: PointerEvent) => {
    // A press whose release never came here (a Control-click's menu took it) is over once the pointer moves with no button down.
    if (!e.buttons) pressed = false;
    point = e.target instanceof Element ? { x: e.clientX, y: e.clientY, target: e.target } : null;
    changed();
  };
  const out = (e: PointerEvent) => {
    // Into another of the head's own elements, its pointerover comes next. Anywhere else, the frame below
    // included (whose own document hears the pointer from there on), the head is left.
    if (e.relatedTarget instanceof Element && e.relatedTarget.closest(VIEW_HEAD) && scroller.contains(e.relatedTarget)) return;
    point = null;
    changed();
  };
  // A press with the main button: a right-click's menu holds nothing.
  const down = (e: PointerEvent) => { if (!(e.button > 0)) { pressed = true; wasHeld = true; anchor(false); } };
  const up = () => {
    if (!pressed) return;
    pressed = false;
    changed();
  };
  scroller.addEventListener("pointerover", move);
  scroller.addEventListener("pointermove", move);
  scroller.addEventListener("pointerout", out);
  scroller.addEventListener("pointerdown", down);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  return {
    held: () => (wasHeld = held()),
    stop: () => {
      anchor(true);
      scroller.removeEventListener("pointerover", move);
      scroller.removeEventListener("pointermove", move);
      scroller.removeEventListener("pointerout", out);
      scroller.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    },
  };
}
