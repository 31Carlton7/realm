/**
 * Whether the window is being resized: true from its first 'resize' event until none has come for
 * SETTLE_MS. A window dragged by its edge fires one per frame, and each frame the page has to lay out
 * at the new size before it can draw it. Work that only refines what is already on screen (a fade's
 * ends, a filter's width, a picture's pixels) waits for the size to settle and runs once then.
 *
 * The event is dispatched before the frame's ResizeObservers run, so an observer that asks already
 * knows. A divider dragged or a sidebar folded changes a pane's size without resizing the window, and
 * is not this.
 */

/** How long the window's size stays still before it counts as settled. */
export const SETTLE_MS = 200;

let resizing = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const waiting = new Set<() => void>();

const onResize = () => {
  resizing = true;
  clearTimeout(timer);
  timer = setTimeout(settle, SETTLE_MS);
};

function settle() {
  resizing = false;
  const due = [...waiting];
  waiting.clear();
  for (const run of due) run();
}

if (typeof window !== "undefined") window.addEventListener("resize", onResize);

export const windowResizing = (): boolean => resizing;

/** Runs `run` once the window's size settles; the same function asked for twice runs once. Returns
 *  the cancel. */
export function afterWindowResize(run: () => void): () => void {
  waiting.add(run);
  return () => waiting.delete(run);
}
