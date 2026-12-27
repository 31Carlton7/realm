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
 *
 * Coming back to a chat that was hidden behind another does the same: its slot was `display: none`, so
 * showing it would lay out every row at once. The rows far from where the reader left are skipped at the
 * heights they last had, and caught up as above. Those heights come from an observer on the rows while
 * the chat is on screen, so nothing is read on the way out, and they stay right as rows are added or
 * grow. Nothing is skipped with find open or text selected, as in a drag.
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
export type WidthSkip = (() => void) & { shown: () => void };

/**
 * `atEnd` says whether the transcript is keeping its reader at the end. That reader's place is the
 * transcript's own `stick` to keep, after every layout, including the catch-up's: it alone knows a
 * folding permission card holds the end above the bottom.
 */
export function skipRowsWhileWidthMoves(scroller: HTMLElement, col: HTMLElement, wrap: HTMLElement | null, atEnd: () => boolean): WidthSkip {
  let width = scroller.clientWidth;
  let view = scroller.clientHeight;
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

  /** Each row's height as it was last laid out on screen, and how much of it is padding and border. */
  const heights = new WeakMap<Element, number>();
  const edges = new WeakMap<Element, number>();

  /** The intrinsic size stands in for the row's content: its padding and border still come on top. */
  const skip = (row: HTMLElement, height: number) => {
    row.style.setProperty("contain-intrinsic-block-size", `auto ${height - (edges.get(row) ?? 0)}px`);
    row.style.setProperty("content-visibility", "auto");
  };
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
    for (const { row, height } of found) skip(row, height);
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
    const by = held && !held.end ? held.row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - held.at : 0;
    // Any write to the offset, even of the one it has, stops a smooth scroll under way (the scroll track's jump).
    if (by) scroller.scrollTop += by;
    written = scroller.scrollTop;
  };

  const catchUp = () => {
    frame = 0;
    if (holding) return;
    skipped.sort((a, b) => a.distance - b.distance);
    const step = () => {
      frame = 0;
      // Hidden since the last frame, and the observer has not said so yet: nothing here is laid out.
      if (scroller.clientWidth === 0) { hidden = true; return; }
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
    // An offset written since the last hold and not reported yet (Find going to its match) is the place now.
    if (scroller.scrollTop !== written) scrolledAway = true;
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

  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const box = entry.borderBoxSize[0];
      // A hidden chat's rows have no box: they keep the height they had.
      if (!box || box.inlineSize === 0) continue;
      heights.set(entry.target, box.blockSize);
      edges.set(entry.target, box.blockSize - (entry.contentBoxSize[0]?.blockSize ?? box.blockSize));
    }
  });
  for (const row of col.children) sizes.observe(row);
  const rowsChanged = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) if (node instanceof Element) sizes.observe(node);
      for (const node of record.removedNodes) if (node instanceof Element) sizes.unobserve(node);
    }
  });
  rowsChanged.observe(col, { childList: true });

  /**
   * The chat is shown again, before anything reads its layout. Where each row is comes from the kept
   * heights, laid end to end from the row the reader left at the top of the view, or from the end. The
   * gaps between rows are left out, so a row is never nearer than it looks here. A row with no kept
   * height (new since) is laid out.
   *
   * Left again part way through a catch-up, every row it had laid out lost that layout while hidden: the
   * far ones among them are skipped again, from the place the catch-up holds, and it goes on.
   */
  const shown = () => {
    if (holding || wrap?.hasAttribute("data-finding")) return;
    // `rest` is taken only with nothing under way. A reader who scrolled during the catch-up has a place
    // nothing has read yet, so that chat is laid out as it is.
    const from = moving() ? (scrolledAway ? null : held) : atEnd() ? { end: true as const } : rest?.end ? null : rest;
    if (!from) return;
    const rows = [...col.children];
    const left = from.end ? -1 : rows.indexOf(from.row);
    if (!from.end && left < 0) return;
    const tops: number[] = [];
    let y = 0;
    for (const row of rows) { tops.push(y); y += heights.get(row) ?? 0; }
    const top = from.end ? y - view : tops[left]! - from.at;
    const found: Array<Skipped & { height: number }> = [];
    rows.forEach((row, i) => {
      const height = heights.get(row);
      if (!(row instanceof HTMLElement) || height === undefined) return;
      const bottom = tops[i]! + height;
      const distance = bottom < top ? top - bottom : tops[i]! > top + view ? tops[i]! - (top + view) : 0;
      if (distance > view * NEAR_VIEWS) found.push({ row, distance, height });
    });
    // A chat most of whose rows are near the reader is short: laying it all out costs little, so it is left as it is.
    if (found.length * 2 <= rows.length) return;
    const already = new Set(skipped.map((s) => s.row));
    const marked = found.filter(({ row }) => !already.has(row));
    for (const { row, height } of marked) skip(row, height);
    // Asked only once the far rows are skipped: reading the selection lays the chat out first.
    if (selected()) {
      for (const { row } of marked) unskip(row);
      return;
    }
    const far = new Set(found.map((f) => f.row));
    skipped = [...found.map(({ row, distance }) => ({ row, distance })), ...skipped.filter((s) => !far.has(s.row))];
    held = from;
    scrolledAway = false;
    moved();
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
    view = scroller.clientHeight;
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

  /**
   * The view was moved during a catch-up by someone else (a jump to a message, the scroll track): the
   * skipped rows near where it is now are laid out before it is drawn. The browser would draw them blank
   * for a frame, as it only lays out a skipped row once it has seen it on screen.
   */
  const reveal = () => {
    const box = scroller.getBoundingClientRect();
    const margin = box.height * NEAR_VIEWS;
    const near = skipped.filter(({ row }) => {
      const r = row.getBoundingClientRect();
      return r.bottom > box.top - margin && r.top < box.bottom + margin;
    });
    if (!near.length) return;
    retake();
    for (const { row } of near) unskip(row);
    skipped = skipped.filter((s) => !near.includes(s));
    hold();
  };

  const onScroll = () => {
    // A scroll reported at a width the observer has not seen yet is the layout's: scroll anchoring keeps
    // a line inside the row, not the row. The observer puts the row back next.
    if (scroller.clientWidth !== width) return;
    if (!moving()) rest = place();
    else if (scroller.scrollTop !== written) { scrolledAway = true; reveal(); }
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

  const stop = () => {
    ro.disconnect();
    sizes.disconnect();
    rowsChanged.disconnect();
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
  return Object.assign(stop, { shown });
}
