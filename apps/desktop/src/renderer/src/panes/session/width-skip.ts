/**
 * While a divider is dragged or the window resized, the rows far off screen are skipped:
 * `content-visibility: auto` at the height they had, so each new width lays out only the rows near the
 * reader. A long chat otherwise lays out and paints every row at every width.
 *
 * A one-off width change (a sidebar fold, the side pane opening) skips nothing. Its slide is a few
 * frames long, and giving rows `content-visibility` part way through costs more than it saves.
 *
 * Once the width has settled, the skipped rows are laid out at the new width a few at a time, nearest
 * the reader first. Then nothing is left on any row.
 *
 * A scrolled-up reader's place is held from before the width first moved until it has settled and the
 * last row is laid out: the row at the top of the view, kept the same distance from the view's top. So
 * once the width is back where it was, every row is exactly where it was. The place is taken again
 * whenever the view scrolls by anything but this hold: the reader, the scroll track, a jump to a
 * message or to the end.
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
  let scrolledAway = false;
  /** The offset this hold last left the scroller at: a scroll to anywhere else was someone else's. */
  let written = 0;
  let hidden = false;
  /** The window is being resized: a width change that comes many times, like a drag. */
  let resizing = false;
  let resized: ReturnType<typeof setTimeout> | undefined;
  /** A one-off width change is under way: the place is held, nothing is skipped. */
  let placing = false;

  const unskip = (row: HTMLElement) => {
    row.style.removeProperty("content-visibility");
    row.style.removeProperty("contain-intrinsic-block-size");
  };

  /** Text selected in the chat: copied from the rows' text, so every row must be laid out. */
  const selected = () => {
    const selection = getSelection();
    return !!selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(col);
  };

  const start = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    // Find scrolls to matches by their place: it wants every row laid out too.
    if (wrap?.hasAttribute("data-finding") || selected()) return;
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

  const moving = () => holding || placing || skipped.length > 0;

  /** Takes the place afresh when the view was scrolled by anything but the hold, or the held row has gone. */
  const retake = () => {
    if (!scrolledAway && held && (held.end || held.row.isConnected)) return false;
    scrolledAway = false;
    held = place();
    return true;
  };
  /** Puts the held place back after a layout. */
  const hold = () => {
    if (held && !held.end) scroller.scrollTop += held.row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - held.at;
    written = scroller.scrollTop;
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
      else { held = null; placing = false; rest = place(); }
    };
    frame = requestAnimationFrame(step);
  };

  /** Lays every skipped row out now, the place held. */
  const finish = () => {
    clearTimeout(settle);
    cancelAnimationFrame(frame);
    frame = 0;
    placing = false;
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
    if (moving()) return;
    held = rest && (rest.end || rest.row.isConnected) ? rest : place();
    written = scroller.scrollTop;
  };

  const ro = new ResizeObserver(() => {
    // A hidden pane (another tab in front) has no layout to read: the catch-up waits, rows and place
    // as they were. Shown again at the width it had, it only goes on with what was left.
    if (scroller.clientWidth === 0) {
      hidden = true;
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      frame = 0;
      return;
    }
    const back = hidden;
    hidden = false;
    if (scroller.clientWidth === width) {
      if (back && (skipped.length || placing)) moved();
      return;
    }
    width = scroller.clientWidth;
    begin();
    const dragged = holding || resizing;
    if (!dragged) {
      // Paused, not restarted: a catch-up under way goes on once this width has settled.
      cancelAnimationFrame(frame);
      frame = 0;
      placing = true;
    } else if (frame || skipped.length === 0) start();
    // A drag with nothing skipped is a short chat: the layout is the browser's own, and so is keeping the place.
    if (dragged && !skipped.length) held = null;
    else if (!retake()) hold();
    moved();
  });
  ro.observe(scroller);

  const finding = new MutationObserver(() => { if (wrap?.hasAttribute("data-finding")) finish(); });
  if (wrap) finding.observe(wrap, { attributes: true, attributeFilter: ["data-finding"] });

  const onScroll = () => {
    // A scroll reported at a width the observer has not seen yet is the layout's: scroll anchoring keeps
    // a line inside the row, not the row. The observer puts the row back next.
    if (scroller.clientWidth !== width) return;
    if (!moving()) rest = place();
    else if (scroller.scrollTop !== written) scrolledAway = true;
  };
  const onSelect = () => { if (moving() && selected()) finish(); };
  document.addEventListener("selectionchange", onSelect);
  scroller.addEventListener("scroll", onScroll, { passive: true });

  const onDown = (e: PointerEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest(".resize-handle, .sb-resize")) return;
    if (!moving()) { held = place(); written = scroller.scrollTop; }
    holding = true;
    start();
    if (!skipped.length) held = null;
  };
  const onUp = () => {
    if (!holding) return;
    holding = false;
    moved();
  };
  // Dispatched before the frame's layout, so the observer already knows the window is resizing.
  const onResize = () => {
    resizing = true;
    clearTimeout(resized);
    resized = setTimeout(() => { resizing = false; }, SETTLE_MS);
  };
  document.addEventListener("pointerdown", onDown, true);
  window.addEventListener("resize", onResize);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) window.addEventListener(type, onUp, true);
  window.addEventListener("blur", onUp);

  return () => {
    ro.disconnect();
    finding.disconnect();
    clearTimeout(settle);
    clearTimeout(resized);
    cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("resize", onResize);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) window.removeEventListener(type, onUp, true);
    window.removeEventListener("blur", onUp);
    scroller.removeEventListener("scroll", onScroll);
    document.removeEventListener("selectionchange", onSelect);
    for (const { row } of skipped) unskip(row);
    skipped = [];
  };
}
