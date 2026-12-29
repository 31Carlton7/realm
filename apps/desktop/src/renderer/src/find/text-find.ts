/**
 * Find in a drawn transcript: the ranges of a query in an element's text, and the highlight that
 * marks them.
 *
 * The text is every text node under the root end to end, so a phrase that runs across a bold word or
 * a link is still one match. Chrome inside the column — a button's label, a hidden glyph — is not
 * the transcript's words and is skipped. Matches are drawn with the CSS Custom Highlight API, which
 * paints over the text without rewriting a node React owns.
 */

import { flushSync } from "react-dom";
import { foldOpener } from "./fold";

const SKIP = "button, svg, [aria-hidden='true'], [data-find-skip]";

export function findRanges(root: Element, query: string): Range[] {
  const q = query.toLowerCase();
  if (!q.trim()) return [];
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    // A lowercase that changes a node's length would put every later offset out of step, so such a
    // node is matched as written.
    const lower = t.data.toLowerCase();
    nodes.push(t);
    starts.push(text.length);
    text += lower.length === t.data.length ? lower : t.data;
  }
  const at = (offset: number, end: boolean): [Text, number] => {
    // The last node starting at or before the offset; an end offset on a boundary stays in the node
    // it closes.
    let lo = 0, hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! < offset || (!end && starts[mid] === offset)) lo = mid; else hi = mid - 1;
    }
    return [nodes[lo]!, offset - starts[lo]!];
  };
  const ranges: Range[] = [];
  for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
    const range = root.ownerDocument.createRange();
    const [startNode, startOffset] = at(i, false);
    const [endNode, endOffset] = at(i + q.length, true);
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    ranges.push(range);
  }
  return ranges;
}

/** How far down the window a match is. One inside a fold that find holds hidden has no box of its
 *  own, so it is where the fold is. */
export function matchTop(range: Range): number {
  const r = range.getBoundingClientRect();
  if (r.width > 0 || r.height > 0) return r.top;
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    if (el.getClientRects().length > 0) return el.getBoundingClientRect().top;
  }
  return r.top;
}

/** Scroll every box between a match and the transcript's scroller so the match is in it: a long
 *  output scrolls in a box of its own, and the transcript alone cannot bring a line inside it up. */
export function revealIn(range: Range, outer: Element): void {
  for (let el = range.startContainer.parentElement; el && el !== outer; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    const r = range.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) el.scrollTop += r.top - (b.top + b.height / 2 - r.height / 2);
  }
}

/** Open every fold a match sits inside, so the step lands on words that are on screen. A transcript
 *  fold opens at once rather than on React's next pass, so the match can be scrolled to where it now
 *  lies. */
export function unfold(range: Range): void {
  const shut: (() => void)[] = [];
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
    const open = foldOpener(el);
    if (open) shut.push(open);
  }
  if (shut.length > 0) flushSync(() => { for (const open of shut) open(); });
}

const ALL = "realm-find";
const CURRENT = "realm-find-current";

/** Whether this renderer can draw the highlight at all. jsdom cannot, and nor could an old Chromium. */
const canHighlight = (): boolean => typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

/**
 * One bar's highlight at a time. Two panes each finding would otherwise share one registry name and
 * paint each other's matches out, so the bar that drew last owns it and clears only what it drew.
 */
let owner: object | null = null;

export function paintMatches(who: object, ranges: readonly Range[], current: number): void {
  if (!canHighlight()) return;
  owner = who;
  CSS.highlights.set(ALL, new Highlight(...ranges.filter((_, i) => i !== current)));
  const here = ranges[current];
  if (here) CSS.highlights.set(CURRENT, new Highlight(here));
  else CSS.highlights.delete(CURRENT);
}

export function clearMatches(who: object): void {
  if (!canHighlight() || owner !== who) return;
  owner = null;
  CSS.highlights.delete(ALL);
  CSS.highlights.delete(CURRENT);
}
