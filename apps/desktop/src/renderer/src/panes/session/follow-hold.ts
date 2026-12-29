/** A view's head in a reply: its buttons are what a reader aims at while the view below takes its height. */
export const VIEW_HEAD = ".agent-view .app-view-head";

const inHead = (target: EventTarget | null) => target instanceof Element && target.closest(VIEW_HEAD) !== null;

/**
 * Whether the transcript should leave its offset alone for now: while the pointer is over a view's head,
 * and while a press made in the transcript is held. Following the end moves everything above it by what
 * grew below, so a press aimed at a head as its view takes its height would land on whatever moved under
 * the pointer. `resume` is called when the hold ends, to catch up with what grew meanwhile.
 */
export function followHold(scroller: HTMLElement, resume: () => void) {
  let head: Element | null = null;
  let pressed = false;
  const held = () => pressed || (head !== null && head.isConnected);
  const release = () => { if (!held()) resume(); };
  const over = (e: PointerEvent) => { if (inHead(e.target)) head = (e.target as Element).closest(VIEW_HEAD); };
  const out = (e: PointerEvent) => {
    if (head === null || inHead(e.relatedTarget)) return;
    head = null;
    release();
  };
  // A press with the main button: a right-click's menu holds nothing.
  const down = (e: PointerEvent) => { if (!(e.button > 0)) pressed = true; };
  const up = () => {
    if (!pressed) return;
    pressed = false;
    release();
  };
  scroller.addEventListener("pointerover", over);
  scroller.addEventListener("pointerout", out);
  scroller.addEventListener("pointerdown", down);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  return {
    held,
    stop: () => {
      scroller.removeEventListener("pointerover", over);
      scroller.removeEventListener("pointerout", out);
      scroller.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    },
  };
}
