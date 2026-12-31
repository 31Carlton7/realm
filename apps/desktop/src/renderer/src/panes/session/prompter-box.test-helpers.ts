import { act, fireEvent, screen } from "@testing-library/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { beforeEach, vi } from "vitest";
import { DraftMap, parseDraft } from "./draft-doc";

/**
 * The prompter's box in a test, whichever one Format as you type draws, so the same composer tests
 * run against the textarea and the rich box. What a person does to either goes in as the browser
 * would deliver it: a changed value with the caret where it landed, a selection, a key.
 */
export const BOXES = [{ rich: false, name: "the textarea" }, { rich: true, name: "the rich box" }] as const;

/** The prompter's box. */
export const box = (): HTMLElement => screen.getByRole("textbox", { name: /message/i });

const views = new Set<EditorView>();
/* The rich box keeps its EditorView to itself; every view announces itself with `setProps` when it
   mounts, which is where these tests pick it up. */
beforeEach(() => {
  views.clear();
  const setProps = EditorView.prototype.setProps;
  vi.spyOn(EditorView.prototype, "setProps").mockImplementation(function (this: EditorView, props) {
    views.add(this);
    return setProps.call(this, props);
  });
});

function viewOf(el: HTMLElement): EditorView {
  const view = [...views].find((v) => v.dom === el);
  if (!view) throw new Error("no editor view for the prompter's box");
  return view;
}

const isTextarea = (el: HTMLElement): el is HTMLTextAreaElement => el instanceof HTMLTextAreaElement;

/** The draft as the box holds it. */
export function boxValue(): string {
  const el = box();
  return isTextarea(el) ? el.value : new DraftMap(viewOf(el).state.doc).text;
}

/** Whether the box takes no typing (while words are being dictated into it). */
export function readOnly(): boolean {
  const el = box();
  return isTextarea(el) ? el.readOnly : el.getAttribute("aria-readonly") === "true";
}

/** The placeholder the box shows, or "" for none. */
export function placeholder(): string {
  const el = box();
  return isTextarea(el) ? el.placeholder : el.getAttribute("aria-placeholder") ?? "";
}

/** The draft typed into the box, with the caret at `at` (the end unless said). */
export function typeAt(value: string, at = value.length): void {
  const el = box();
  if (isTextarea(el)) {
    fireEvent.change(el, { target: { value, selectionStart: at, selectionEnd: at } });
    el.setSelectionRange(at, at);
    fireEvent.select(el);
    return;
  }
  act(() => {
    const view = viewOf(el);
    const doc = parseDraft(value);
    const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content);
    const map = new DraftMap(tr.doc);
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, map.posAt(at))));
  });
}

/** A selection the person made, as offsets into the draft. */
export function selectIn(start: number, end = start): void {
  const el = box();
  if (isTextarea(el)) { el.setSelectionRange(start, end); fireEvent.select(el); return; }
  act(() => {
    const view = viewOf(el);
    const map = new DraftMap(view.state.doc);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, map.posAt(start), map.posAt(end))));
  });
}

/** Where the selection is, as offsets into the draft. */
export function selection(): [number, number] {
  const el = box();
  if (isTextarea(el)) return [el.selectionStart, el.selectionEnd];
  const view = viewOf(el);
  const map = new DraftMap(view.state.doc);
  return [map.offsetAt(view.state.selection.from), map.offsetAt(view.state.selection.to)];
}

/** A click landing at the offset the browser would have resolved the point to. In the rich box a click
 *  on a chip selects the chip, as the editor's own mouse handling does where there is layout. */
export function clickAt(at: number): void {
  const el = box();
  if (!isTextarea(el)) {
    const view = viewOf(el);
    const map = new DraftMap(view.state.doc);
    let chip = -1;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "chip" && map.offsetAt(pos) < at && at < map.offsetAt(pos + 1)) chip = pos;
      return chip < 0;
    });
    if (chip >= 0) {
      act(() => { view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, chip))); });
      fireEvent.click(el);
      return;
    }
  }
  selectIn(at);
  fireEvent.click(el);
}

/** A painted chip's mark: inside its run under the textarea, hung beside it in the rich box. */
export function chipMark(run: Element): Element | null {
  const chip = (run as HTMLElement).dataset.chip;
  return run.querySelector(".chip-mark") ?? document.querySelector(`[data-chip-mark="${chip}"] > .chip-mark`);
}
