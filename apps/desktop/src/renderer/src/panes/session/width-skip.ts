/**
 * While the chat's width is moving (a divider drag, a sidebar fold, a window resize), the rows far off
 * screen are skipped: `content-visibility: auto` at the height they had, so each new width lays out
 * only the rows near the reader. A long chat otherwise lays out and paints every row at every width.
 *
 * Once the width has settled, the skipped rows are laid out at the new width a few at a time, nearest
 * the reader first. Then nothing is left on any row.
 *
 * A scrolled-up reader's place is held from before the width first moved until the last row is laid
 * out: the row at the top of the view, kept the same distance from the view's top. So once the width is back where it was, every row is exactly where it was. The place is taken
 * again only when the reader scrolls themselves.
 */

/** How long the width stays still before it counts as settled. */
const SETTLE_MS = 200;
/** Rows within this many view heights of the view are left alone. */
const NEAR_VIEWS = 1;
/** The catch-up's share of a frame. */
const FRAME_BUDGET_MS = 6;
const BATCH = 6;

type Skipped = { row: HTMLElement; distance: number };
type Place = { end: true } | { end: false; row: Element; at: number };

/**
 * `atEnd` says whether the transcript is keeping its reader at the end. That reader's place is the
 * transcript's own `stick` to keep, after every layout, including the catch-up's: it alone knows a
 * folding permission card holds the end above the bottom.
 */
export function skipRowsWhileWidthMoves(scroller: HTMLElement, col: HTMLElement, wrap: HTMLElement | null, atEnd: () => boolean): () => void {
  let width = scroller.clientWidth;
  let skipped: Skipped[] = [];
  let holding = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  /** Where the reader was when the view last scrolled with the width still: what a width change holds. */
  let rest: Place | null = null;
  /** The place held while the width moves and the rows catch up. */
  let held: Place | null = null;
  let readerScrolled = false;

  const unskip = (row: HTMLElement) => {
    row.style.removeProperty("content-visibility");
    row.style.removeProperty("contain-intrinsic-block-size");
  };

  const start = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    // Find scrolls to matches by their place, and a selection is copied from the rows' text: both want
    // every row laid out.
    const selection = getSelection();
    if (wrap?.hasAttribute("data-finding") || (selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(col))) return;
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

  /** The reader's place: at the end, or which row is at the top of the view and how far below the top. */
  const place = (): Place | null => {
    if (atEnd()) return { end: true };
    const top = scroller.getBoundingClientRect().top;
    const rows = col.children;
    // The first row whose bottom is below the view's top. Rows are in order, so halve the search.
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]!.getBoundingClientRect().bottom > top) hi = mid; else lo = mid + 1;
    }
    const row = rows[lo];
    return row ? { end: false, row, at: row.getBoundingClientRect().top - top } : null;
  };

  const moving = () => holding || skipped.length > 0;

  /** Takes the reader's place afresh when they have scrolled, or the held row has gone. */
  const retake = () => {
    if (!readerScrolled && held && (held.end || held.row.isConnected)) return false;
    readerScrolled = false;
    held = place();
    return true;
  };
  /** Puts the held place back after a layout. */
  const hold = () => {
    if (held && !held.end) scroller.scrollTop += held.row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - held.at;
  };

  const catchUp = () => {
    frame = 0;
    if (holding) return;
    skipped.sort((a, b) => a.distance - b.distance);
    const step = () => {
      frame = 0;
      const t0 = performance.now();
      while (skipped.length && performance.now() - t0 < FRAME_BUDGET_MS) {
        retake();
        for (const { row } of skipped.splice(0, BATCH)) unskip(row);
        hold();
      }
      if (skipped.length) frame = requestAnimationFrame(step);
      else { held = null; rest = place(); }
    };
    frame = requestAnimationFrame(step);
  };

  /** Lays every skipped row out now, the place held. */
  const finish = () => {
    clearTimeout(settle);
    cancelAnimationFrame(frame);
    frame = 0;
    if (!skipped.length) return;
    retake();
    for (const { row } of skipped) unskip(row);
    skipped = [];
    hold();
    held = null;
  };

  const moved = () => {
    clearTimeout(settle);
    settle = setTimeout(() => { if (!holding) catchUp(); }, SETTLE_MS);
  };

  /** The first width change of a move holds the place the reader had before it. */
  const begin = () => {
    if (!moving()) held = rest && (rest.end || rest.row.isConnected) ? rest : place();
  };

  const ro = new ResizeObserver(() => {
    if (scroller.clientWidth === width) return;
    width = scroller.clientWidth;
    // A hidden pane (another tab in front) has no layout to read: the catch-up waits, rows and place
    // as they were, until it is shown again, which reads as a width change.
    if (width === 0) {
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      frame = 0;
      return;
    }
    begin();
    if (frame || skipped.length === 0) start();
    // With nothing skipped, the layout is the browser's own, and so is keeping the place.
    if (!skipped.length) held = null;
    else if (!retake()) hold();
    moved();
  });
  ro.observe(scroller);

  const finding = new MutationObserver(() => { if (wrap?.hasAttribute("data-finding")) finish(); });
  if (wrap) finding.observe(wrap, { attributes: true, attributeFilter: ["data-finding"] });

  const onScroll = () => { if (!moving()) rest = place(); };
  const onReader = () => { if (moving()) readerScrolled = true; };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  for (const type of ["wheel", "touchmove", "keydown"]) scroller.addEventListener(type, onReader, { passive: true });

  const onDown = (e: PointerEvent) => {
    if (!(e.target instanceof Element)) return;
    if (e.target === scroller) onReader();
    if (!e.target.closest(".resize-handle")) return;
    if (!moving()) held = place();
    holding = true;
    start();
    if (!skipped.length) held = null;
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
    finding.disconnect();
    clearTimeout(settle);
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", onDown, true);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) window.removeEventListener(type, onUp, true);
    window.removeEventListener("blur", onUp);
    scroller.removeEventListener("scroll", onScroll);
    for (const type of ["wheel", "touchmove", "keydown"]) scroller.removeEventListener(type, onReader);
    for (const { row } of skipped) unskip(row);
    skipped = [];
  };
}
