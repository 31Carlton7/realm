import { getSearchQuery, searchPanelOpen, setSearchQuery, SearchQuery } from "@codemirror/search";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/**
 * What the code editor's find bar and its ruler know about the open search: the matches of the query
 * CodeMirror holds, found with CodeMirror's own query so a case, whole-word or regex toggle means
 * what it means in the engine. Nothing here searches on its own.
 */

/** The most matches listed. A query that hits every character of a large file would otherwise cost a
 *  list as long as the file, for a bar that shows a count and a ruler that has a few hundred rows. */
export const MATCH_CAP = 5000;

export type Match = { from: number; to: number };

export type Found = {
  query: SearchQuery;
  matches: Match[];
  /** The 1-based line of each match, in step with `matches`. */
  lines: number[];
  /** More matches exist than `MATCH_CAP` lists. */
  capped: boolean;
};

const NOTHING = (query: SearchQuery): Found => ({ query, matches: [], lines: [], capped: false });

/** The matches of the query in the document, in order, up to `cap`. Include zero-width matches just as Replace all does. */
export function collectMatches(state: EditorState, query: SearchQuery, cap = MATCH_CAP): Found {
  if (!query.valid) return NOTHING(query);
  const matches: Match[] = [];
  const lines: number[] = [];
  let capped = false;
  const cursor = query.getCursor(state);
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    const { from, to } = step.value;
    if (matches.length === cap) { capped = true; break; }
    matches.push({ from, to });
    lines.push(state.doc.lineAt(from).number);
  }
  return { query, matches, lines, capped };
}

// CodeMirror preserves the document and query across selection changes.
const memo = new WeakMap<EditorState["doc"], Found>();

function matchesFor(state: EditorState, query: SearchQuery): Found {
  const known = memo.get(state.doc);
  if (known?.query === query) return known;
  const found = collectMatches(state, query);
  memo.set(state.doc, found);
  return found;
}

export function foundIn(state: EditorState): Found {
  const query = getSearchQuery(state);
  return searchPanelOpen(state) ? matchesFor(state, query) : NOTHING(query);
}

/** The match the selection is on, as a step leaves it, or -1 when it is on none. */
export function currentIndex(matches: readonly Match[], selection: { from: number; to: number }): number {
  const at = nearestIndex(matches, selection.from);
  const m = matches[at];
  return m && m.from === selection.from && m.to === selection.to ? at : -1;
}

/** The first match starting at or after `pos`, wrapping to the first when none does; -1 for no
 *  matches. A binary search, because a long file can list thousands. */
export function nearestIndex(matches: readonly Match[], pos: number): number {
  if (matches.length === 0) return -1;
  let lo = 0, hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (matches[mid]!.from < pos) lo = mid + 1; else hi = mid;
  }
  return lo === matches.length ? 0 : lo;
}

/** "3 of 12", "12 matches" before a step has landed on one, and what is true when there are none. */
export function countLabel(found: Found, current: number, searched: string): string {
  if (searched === "") return "";
  if (!found.query.valid) return "Invalid pattern";
  const total = found.matches.length;
  if (total === 0) return "No matches";
  const n = `${total}${found.capped ? "+" : ""}`;
  if (current >= 0) return `${current + 1} of ${n}`;
  return total === 1 && !found.capped ? "1 match" : `${n} matches`;
}

/**
 * Where the ruler draws: one row of pixels per `height`, each holding the index of the first match
 * on a line that falls in it, or -1. The work is the number of matches (capped), and what is drawn
 * is at most `height` ticks however many matches there are.
 */
export function rulerRows(lines: readonly number[], totalLines: number, height: number): Int32Array {
  const rows = new Int32Array(Math.max(0, Math.floor(height))).fill(-1);
  if (rows.length === 0 || totalLines <= 0) return rows;
  for (let i = 0; i < lines.length; i++) {
    const row = Math.min(rows.length - 1, Math.floor(((lines[i]! - 1) / totalLines) * rows.length));
    if (rows[row] === -1) rows[row] = i;
  }
  return rows;
}

/** The match nearest a press at `y`, looking `reach` rows either way, or -1. */
export function matchAtRow(rows: Int32Array, y: number, reach = 3): number {
  const at = Math.floor(y);
  for (let d = 0; d <= reach; d++) {
    const below = rows[at + d];
    if (below !== undefined && below >= 0) return below;
    const above = rows[at - d];
    if (above !== undefined && above >= 0) return above;
  }
  return -1;
}

/** Set the query, landing on its first match at or after the caret without taking the keyboard
 *  from the bar's field. */
export function applyQuery(view: EditorView, query: SearchQuery): void {
  const effects = [setSearchQuery.of(query)];
  const previous = foundIn(view.state);
  const found = matchesFor(view.state, query);
  const at = nearestIndex(found.matches, view.state.selection.main.from);
  const m = found.matches[at];
  if (!m) {
    const { main } = view.state.selection;
    const selection = currentIndex(previous.matches, main) >= 0 ? EditorSelection.single(main.from) : undefined;
    view.dispatch({ effects, selection });
    return;
  }
  view.dispatch({
    selection: EditorSelection.single(m.from, m.to),
    effects: [...effects, EditorView.scrollIntoView(EditorSelection.range(m.from, m.to), { y: "center" })],
    userEvent: "select.search",
  });
}

/** Put the selection on match `index` and bring it into view. */
export function selectMatch(view: EditorView, index: number): void {
  const m = foundIn(view.state).matches[index];
  if (!m) return;
  view.dispatch({
    selection: EditorSelection.single(m.from, m.to),
    effects: EditorView.scrollIntoView(EditorSelection.range(m.from, m.to), { y: "center" }),
    userEvent: "select.search",
  });
}

const RULER_WIDTH = 12;

/**
 * The ruler: a slim strip down the right edge of the editor with a tick for each match at its place in
 * the file, the current match longer and in full colour, a press on one going to it. One canvas drawn
 * from `rulerRows`, so a file with thousands of matches is still one element and at most a pixel's
 * row of ticks each. It exists only while the find bar is open and has matches.
 */
class Ruler {
  private readonly canvas = document.createElement("canvas");
  private rows: Int32Array = new Int32Array(0);
  private frame = 0;
  private readonly resize: ResizeObserver;
  private readonly retheme: MutationObserver;

  constructor(private readonly view: EditorView) {
    this.canvas.className = "code-find-ruler";
    this.canvas.hidden = true;
    this.canvas.addEventListener("pointerdown", this.press);
    view.dom.appendChild(this.canvas);
    this.resize = new ResizeObserver(() => this.schedule());
    this.resize.observe(view.scrollDOM);
    // The colours are read when drawn, so a theme or mode change redraws it in the new ones.
    this.retheme = new MutationObserver(() => this.schedule());
    this.retheme.observe(document.documentElement, { attributes: true });
    this.schedule();
  }

  update(u: ViewUpdate) {
    if (u.docChanged || u.selectionSet || u.geometryChanged || u.transactions.some((t) => t.effects.length > 0)) this.schedule();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.retheme.disconnect();
    this.canvas.remove();
  }

  private schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private readonly press = (e: PointerEvent) => {
    e.preventDefault();
    const at = matchAtRow(this.rows, e.clientY - this.canvas.getBoundingClientRect().top);
    if (at >= 0) selectMatch(this.view, at);
  };

  private draw() {
    const { view, canvas } = this;
    const found = foundIn(view.state);
    if (found.matches.length === 0) { canvas.hidden = true; this.rows = new Int32Array(0); return; }
    canvas.hidden = false;
    const height = view.scrollDOM.clientHeight;
    canvas.style.top = `${view.scrollDOM.offsetTop}px`;
    canvas.style.height = `${height}px`;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(RULER_WIDTH * scale);
    canvas.height = Math.round(height * scale);
    this.rows = rulerRows(found.lines, view.state.doc.lines, height);
    const here = currentIndex(found.matches, view.state.selection.main);
    const style = getComputedStyle(canvas);
    const accent = style.getPropertyValue("--accent").trim() || "currentColor";
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(scale, scale);
    g.fillStyle = accent;
    g.globalAlpha = 0.75;
    for (let y = 0; y < this.rows.length; y++) if (this.rows[y]! >= 0) g.fillRect(3, y, RULER_WIDTH - 6, 2);
    if (here >= 0) {
      g.globalAlpha = 1;
      const y = Math.min(this.rows.length - 1, Math.floor(((found.lines[here]! - 1) / view.state.doc.lines) * this.rows.length));
      g.fillRect(1, y - 1, RULER_WIDTH - 2, 4);
    }
  }
}

export const codeFindRuler = ViewPlugin.fromClass(Ruler);
