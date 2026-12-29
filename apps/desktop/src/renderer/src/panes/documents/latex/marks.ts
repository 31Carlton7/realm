import { MapMode, RangeSet, StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, WidgetType, gutterLineClass } from "@codemirror/view";

/** Where a compile stopped in this file: the start of its line, and the character TeX stopped after
 *  when the log shows it. Kept as positions so they follow the edits made since. */
type Mark = { line: number; spot: { from: number; to: number } | null };

const setMark = StateEffect.define<Mark | null>();

const markField = StateField.define<Mark | null>({
  create: () => null,
  update(mark, tr) {
    for (const e of tr.effects) if (e.is(setMark)) return e.value;
    if (!mark || !tr.docChanged) return mark;
    // A line whose start was deleted (a reload of the whole file, a cut of the lines round it) is not
    // the line the compile meant any more, so the mark goes rather than land on another one.
    const at = tr.changes.mapPos(mark.line, -1, MapMode.TrackDel);
    if (at === null) return null;
    const from = mark.spot && tr.changes.mapPos(mark.spot.from, 1, MapMode.TrackDel);
    const to = mark.spot && tr.changes.mapPos(mark.spot.to, -1, MapMode.TrackDel);
    const line = tr.state.doc.lineAt(at);
    const spot = from != null && to != null && to > from && to <= line.to ? { from, to } : null;
    return { line: line.from, spot };
  },
});

class ErrorLine extends GutterMarker {
  override elementClass = "cm-latex-error";
}
const errorLine = new ErrorLine();
const lineMark = Decoration.line({ class: "cm-latex-error-line" });
const spotMark = Decoration.mark({ class: "cm-latex-error-spot" });

const marks: Extension = [
  markField,
  EditorView.decorations.compute([markField], (state) => {
    const mark = state.field(markField);
    if (!mark) return Decoration.none;
    const ranges: Range<Decoration>[] = [lineMark.range(mark.line)];
    if (mark.spot) ranges.push(spotMark.range(mark.spot.from, mark.spot.to));
    return Decoration.set(ranges, true);
  }),
  gutterLineClass.compute([markField], (state) => {
    const mark = state.field(markField);
    return mark ? RangeSet.of([errorLine.range(mark.line)]) : RangeSet.empty;
  }),
];

/** The source editor inside `el`, if it has been drawn. */
export function editorIn(el: Element | null): EditorView | null {
  const host = el?.querySelector<HTMLElement>(".cm-editor");
  return host ? EditorView.findFromDOM(host) : null;
}

/**
 * Marks `line` (1-based) as where the compile stopped, or clears the mark for null. `near` is the text
 * TeX had read on that line when it stopped (its `l.N` context), which puts a squiggle under the last
 * character of it when the line still starts that way. A line past the end of the file is not marked.
 * The marks come in by a state effect, so the editor is never rebuilt for them, and they move with
 * every edit after that.
 */
export function markLatexError(view: EditorView, at: { line: number; near: string | null } | null): void {
  if (view.state.field(markField, false) === undefined) {
    if (!at) return;
    // Its own transaction: a field added by a transaction does not see that transaction's effects.
    view.dispatch({ effects: StateEffect.appendConfig.of(marks) });
  }
  let mark: Mark | null = null;
  if (at && at.line >= 1 && at.line <= view.state.doc.lines) {
    const line = view.state.doc.line(at.line);
    const near = at.near?.replace(/^\.\.\./, "") ?? "";
    const end = near ? line.text.indexOf(near) : -1;
    const stop = end < 0 ? 0 : end + near.length;
    mark = { line: line.from, spot: stop > 0 ? { from: line.from + stop - 1, to: line.from + stop } : null };
  }
  view.dispatch({ effects: setMark.of(mark) });
}

const setShown = StateEffect.define<number | null>();
/** The start of the line a jump from the PDF landed on, shown for a moment. */
const shownField = StateField.define<number | null>({
  create: () => null,
  update(at, tr) {
    for (const e of tr.effects) if (e.is(setShown)) return e.value;
    if (at === null || !tr.docChanged) return at;
    const moved = tr.changes.mapPos(at, -1, MapMode.TrackDel);
    return moved === null ? null : tr.state.doc.lineAt(moved).from;
  },
});
class ShownLine extends GutterMarker {
  override elementClass = "cm-latex-sync";
}
const shownLine = new ShownLine();
const shownMark = Decoration.line({ class: "cm-latex-sync-line" });
const shown: Extension = [
  shownField,
  EditorView.decorations.compute([shownField], (state) => {
    const at = state.field(shownField);
    return at === null ? Decoration.none : Decoration.set([shownMark.range(at)]);
  }),
  gutterLineClass.compute([shownField], (state) => {
    const at = state.field(shownField);
    return at === null ? RangeSet.empty : RangeSet.of([shownLine.range(at)]);
  }),
];

/** Shows `line` (1-based) for `ms`, as the place a jump from the PDF landed. */
export function showJumpedLine(view: EditorView, line: number, ms: number): void {
  if (line < 1 || line > view.state.doc.lines) return;
  if (view.state.field(shownField, false) === undefined) view.dispatch({ effects: StateEffect.appendConfig.of(shown) });
  const from = view.state.doc.line(line).from;
  view.dispatch({ effects: setShown.of(from) });
  setTimeout(() => {
    if (view.state.field(shownField, false) === from) view.dispatch({ effects: setShown.of(null) });
  }, ms);
}

const setHint = StateEffect.define<boolean>();
const hintField = StateField.define<boolean>({
  create: () => false,
  update(on, tr) {
    for (const e of tr.effects) if (e.is(setHint)) return e.value;
    return on;
  },
});
/** "Show in PDF ⌘J" after the end of the caret's line: past the text, so it never covers what is typed,
 *  and outside the text, so it takes no click and no caret. */
class PdfHint extends WidgetType {
  constructor(readonly key: string) { super(); }
  override eq(other: PdfHint) { return other.key === this.key; }
  override toDOM() {
    const chip = document.createElement("span");
    chip.className = "latex-hint cm-latex-hint";
    chip.setAttribute("aria-hidden", "true");
    const key = document.createElement("kbd");
    key.textContent = this.key;
    chip.append("Show in PDF", key);
    return chip;
  }
  override ignoreEvent() { return true; }
}
const pdfHint = (key: string): Extension => [
  hintField,
  EditorView.decorations.compute([hintField, "selection"], (state) => {
    if (!state.field(hintField)) return Decoration.none;
    const end = state.doc.lineAt(state.selection.main.head).to;
    return Decoration.set([Decoration.widget({ widget: new PdfHint(key), side: 1 }).range(end)]);
  }),
];

/** Shows or takes away the "Show in PDF" hint by the caret's line. `key` is the chord as the platform spells it. */
export function showPdfHint(view: EditorView, on: boolean, key: string): void {
  if (view.state.field(hintField, false) === undefined) {
    if (!on) return;
    view.dispatch({ effects: StateEffect.appendConfig.of(pdfHint(key)) });
  }
  if (view.state.field(hintField) !== on) view.dispatch({ effects: setHint.of(on) });
}
