/**
 * While the chat's width is moving (a divider drag, a sidebar fold, a window resize), the rows far off
 * screen are skipped: `content-visibility: auto` at the height they had, so each new width lays out
 * only the rows near the reader. A long chat otherwise lays out and paints every row at every width.
 *
 * Once the width has settled, the skipped rows are laid out at the new width a few at a time, nearest
 * the reader first, with the reader's place held: the end for a reader at the end, else the row at the
 * top of the view. Then nothing is left on any row.
 */

/** How long the width stays still before it counts as settled. */
const SETTLE_MS = 200;
/** Rows within this many view heights of the view are left alone. */
const NEAR_VIEWS = 1;
/** The catch-up's share of a frame. */
const FRAME_BUDGET_MS = 6;
const BATCH = 6;

type Skipped = { row: HTMLElement; distance: number };

export function skipRowsWhileWidthMoves(scroller: HTMLElement, col: HTMLElement, wrap: HTMLElement | null): () => void {
  let width = scroller.clientWidth;
  let skipped: Skipped[] = [];
  let holding = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  const unskip = (row: HTMLElement) => {
    row.style.removeProperty("content-visibility");
    row.style.removeProperty("contain-intrinsic-block-size");
  };

  const start = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (wrap?.hasAttribute("data-finding")) return;
    const view = scroller.getBoundingClientRect();
    const margin = view.height * NEAR_VIEWS;
    const already = new Set(skipped.map((s) => s.row));
    const found: Array<Skipped & { height: number }> = [];
    for (const row of col.children) {
      if (!(row instanceof HTMLElement) || already.has(row)) continue;
      const r = row.getBoundingClientRect();
      const distance = r.bottom < view.top ? view.top - r.bottom : r.top > view.bottom ? r.top - view.bottom : 0;
      if (distance > margin) found.push({ row, distance, height: r.height });
    }
    for (const { row, height } of found) {
      row.style.setProperty("contain-intrinsic-block-size", `auto ${height}px`);
      row.style.setProperty("content-visibility", "auto");
    }
    skipped = [...skipped, ...found.map(({ row, distance }) => ({ row, distance }))];
  };

  /** The reader's place: how far from the end, or which row is at the top of the view and where. */
  const place = () => {
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4) return { end: true as const };
    const top = scroller.getBoundingClientRect().top;
    for (const row of col.children) {
      const r = row.getBoundingClientRect();
      if (r.bottom > top) return { end: false as const, row, at: r.top };
    }
    return null;
  };

  const catchUp = () => {
    frame = 0;
    if (holding) return;
    skipped.sort((a, b) => a.distance - b.distance);
    const step = () => {
      frame = 0;
      const t0 = performance.now();
      while (skipped.length && performance.now() - t0 < FRAME_BUDGET_MS) {
        const held = place();
        for (const { row } of skipped.splice(0, BATCH)) unskip(row);
        if (held?.end) scroller.scrollTop = scroller.scrollHeight;
        else if (held) scroller.scrollTop += held.row.getBoundingClientRect().top - held.at;
        else void col.offsetHeight;
      }
      if (skipped.length) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const moved = () => {
    clearTimeout(settle);
    settle = setTimeout(() => { if (!holding) catchUp(); }, SETTLE_MS);
  };

  const ro = new ResizeObserver(() => {
    if (scroller.clientWidth === width) return;
    width = scroller.clientWidth;
    if (frame || skipped.length === 0) start();
    moved();
  });
  ro.observe(scroller);

  const onDown = (e: PointerEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest(".resize-handle")) return;
    holding = true;
    start();
  };
  const onUp = () => {
    if (!holding) return;
    holding = false;
    moved();
  };
  document.addEventListener("pointerdown", onDown, true);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) window.addEventListener(type, onUp, true);
  window.addEventListener("blur", onUp);

  return () => {
    ro.disconnect();
    clearTimeout(settle);
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", onDown, true);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) window.removeEventListener(type, onUp, true);
    window.removeEventListener("blur", onUp);
    for (const { row } of skipped) unskip(row);
    skipped = [];
  };
}
