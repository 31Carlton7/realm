/**
 * A run of this many calls or more draws only the rows near the view (ToolSteps). A long agent run is
 * hundreds of calls in one run, and drawn whole its ledger was most of the pane's DOM: 1,500 streamed
 * calls held about 8,500 nodes, and every keystroke in the prompter waited a quarter of a second on
 * the layout of rows nobody could see. A shorter run is drawn whole, as it always was.
 */
export const STEPS_WINDOW_MIN = 40;
/** A collapsed card's height before it is measured: a 32px row. Opened cards are measured. */
export const STEP_ESTIMATE = 32;
/** Rows drawn past each edge of the view, so a fast scroll or Tab lands on rows already there. */
export const STEP_OVERSCAN = 12;
/** `.tool-group-steps`' own `gap`, which the window has to count between the rows it does not draw. */
export const STEP_GAP = 2;

/** The nearest ancestor that scrolls: the transcript, or a sub-agent viewer's own scroller. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === "auto" || y === "scroll" || y === "overlay") return p;
  }
  return null;
}

/** Where `list` starts in its scroller's scrolled content, which is what the window is measured from. */
export function offsetIn(list: HTMLElement, scroller: HTMLElement): number {
  return list.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop + scroller.scrollTop;
}
