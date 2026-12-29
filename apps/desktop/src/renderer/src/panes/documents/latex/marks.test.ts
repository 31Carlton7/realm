import { afterEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markLatexError } from "./marks";

const SOURCE = "\\begin{equation}\n  \\frac{dT}{dt} = -k\\bigr, \\qquad k\n\\end{equation}\n";
let view: EditorView | null = null;
afterEach(() => { view?.destroy(); view = null; });

function editor(text = SOURCE): EditorView {
  view = new EditorView({ state: EditorState.create({ doc: text }), parent: document.body });
  return view;
}
/** The 1-based line the tint is on, or null. */
const markedLine = (v: EditorView) => {
  const lines = [...v.contentDOM.querySelectorAll(".cm-line")];
  const at = lines.findIndex((l) => l.classList.contains("cm-latex-error-line"));
  return at < 0 ? null : at + 1;
};

describe("the error mark in the source", () => {
  it("tints the line and squiggles the character TeX stopped after", () => {
    const v = editor();
    markLatexError(v, { line: 2, near: "  \\frac{dT}{dt} = -k\\bigr," });
    expect(markedLine(v)).toBe(2);
    expect(v.contentDOM.querySelector(".cm-latex-error-spot")?.textContent).toBe(",");
  });

  it("follows edits above it and on it, and goes when its line is cut", () => {
    const v = editor();
    markLatexError(v, { line: 2, near: null });
    v.dispatch({ changes: { from: 0, insert: "% a comment\n% another\n" } });
    expect(markedLine(v)).toBe(4);
    v.dispatch({ changes: { from: v.state.doc.line(4).from, insert: "  " } });
    expect(markedLine(v)).toBe(4);
    const line = v.state.doc.line(4);
    v.dispatch({ changes: { from: line.from - 1, to: line.to } });
    expect(markedLine(v)).toBeNull();
  });

  it("goes when the whole file is replaced, as an outside reload does", () => {
    const v = editor();
    markLatexError(v, { line: 2, near: null });
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: `% new\n${SOURCE}` } });
    expect(markedLine(v)).toBeNull();
  });

  it("marks nothing for a line past the end, and clears for null", () => {
    const v = editor();
    markLatexError(v, { line: 40, near: null });
    expect(markedLine(v)).toBeNull();
    markLatexError(v, { line: 1, near: null });
    expect(markedLine(v)).toBe(1);
    markLatexError(v, null);
    expect(markedLine(v)).toBeNull();
  });

  it("keeps the same editor: the mark is a state effect, not a new view", () => {
    const v = editor();
    const content = v.contentDOM;
    markLatexError(v, { line: 2, near: null });
    expect(v.contentDOM).toBe(content);
    expect(v.state.doc.toString()).toBe(SOURCE);
  });
});
