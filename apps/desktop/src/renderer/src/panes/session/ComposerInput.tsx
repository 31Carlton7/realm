import { forwardRef, useImperativeHandle, useRef, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { useEdgeBlur, useScrollEdges } from "../../components/ScrollFades";
import type { DraftEdit } from "./draft-format";
import { usePlaceholderFit } from "./placeholder-fit";

/** A selection as offsets into the draft's markdown. */
export type DraftRange = { start: number; end: number };

/**
 * What the prompter needs of the box the draft is typed into, and all it may reach into. The draft
 * itself stays the store's: the box is handed `value` and reports each change, so a pane remount or a
 * layout reshape never loses it.
 */
export interface ComposerInput {
  /** The box the `@` and `/` lists open from, and what a press outside them is measured against. */
  readonly element: HTMLElement | null;
  /** Where the selection is, or null before the box has mounted. */
  selection(): DraftRange | null;
  select(start: number, end: number): void;
  focus(): void;
  /** Put `text` in place of `at`, the caret after it and the keyboard in the box. */
  insert(text: string, at: DraftRange): void;
}

/** Puts the keyboard in the prompter's box with the caret after the last character, in either box. */
export function focusAtEnd(box: HTMLElement): void {
  box.focus();
  if (box instanceof HTMLTextAreaElement) { box.setSelectionRange(box.value.length, box.value.length); return; }
  const sel = box.ownerDocument.getSelection();
  sel?.selectAllChildren(box);
  sel?.collapseToEnd();
}

/** Whether `el` is a prompter's box with nothing typed in it, in either box. */
export function emptyPrompter(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement) || !el.classList.contains("composer-input")) return false;
  return el instanceof HTMLTextAreaElement ? el.value === "" : el.textContent === "";
}

type Passed = Pick<TextareaHTMLAttributes<HTMLTextAreaElement>, "aria-describedby" | "aria-controls" | "aria-activedescendant">;

/**
 * The prompter's box as a textarea with a highlight mirror under it.
 *
 * The textarea keeps every character; what it does NOT keep is its own colour. Its text is painted
 * transparent and the mirror — same font, same padding box, same wrapping, one layer below — draws
 * the identical string in coloured runs (`children`). The caret, the selection, undo, IME and every
 * existing key handler stay the textarea's, which is the whole reason for the mirror over a
 * contenteditable.
 */
export const ComposerTextarea = forwardRef<ComposerInput, Passed & {
  value: string;
  /** The draft as typed, and where the selection landed. */
  onChange: (value: string, selection: DraftRange) => void;
  onSelect: (selection: DraftRange) => void;
  /** A rewrite of the draft and the selection it leaves, which the prompter applies. */
  onEdit: (edit: DraftEdit) => void;
  /** While dictating, the draft with the words heard so far at the caret: shown in its place and
   *  read-only until they land. */
  heard: string | null;
  /** The placeholder, longest first: the first that fits the box is shown, and the last when none does. */
  placeholder: readonly string[];
  /** The draft as the mirror paints it. */
  children: ReactNode;
  /** Drawn in the placeholder's place, between the two layers. */
  hint: ReactNode;
  chipSelected: boolean;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onPaste: (e: ClipboardEvent<HTMLElement>) => void;
  onClick: () => void;
  onMouseMove: (e: ReactMouseEvent<HTMLElement>) => void;
  onMouseLeave: (e: ReactMouseEvent<HTMLElement>) => void;
  onScroll: () => void;
}>(function ComposerTextarea({ value, onChange, onSelect, onEdit, heard, placeholder, children, hint, chipSelected, onKeyDown, onPaste, onClick, onMouseMove, onMouseLeave, onScroll, ...aria }, ref) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const hl = useRef<HTMLDivElement>(null);
  const fitted = usePlaceholderFit(ta, placeholder);
  useImperativeHandle(ref, (): ComposerInput => ({
    get element() { return ta.current; },
    selection: () => (ta.current ? { start: ta.current.selectionStart, end: ta.current.selectionEnd } : null),
    select: (start, end) => ta.current?.setSelectionRange(start, end),
    focus: () => ta.current?.focus(),
    insert: (text, at) => {
      const caret = at.start + text.length;
      onEdit({ text: value.slice(0, at.start) + text + value.slice(at.end), start: caret, end: caret });
    },
  }), [value, onEdit]);
  /** The mirror has no scrollbar of its own; it is scrolled to wherever the textarea is. */
  const syncScroll = () => {
    const el = ta.current, m = hl.current;
    if (el && m) { m.scrollTop = el.scrollTop; m.scrollLeft = el.scrollLeft; }
  };
  /* A draft past the cap blurs where it leaves the box, as every scroller under chrome does. The
     textarea scrolls but paints nothing; the mirror draws the glyphs at the same scroll, so it wears
     the filter. */
  useEdgeBlur(hl, useScrollEdges(ta));
  /* The box sizes itself to its content in the stylesheet (`field-sizing: content` on .composer-input),
     between its min- and max-height. It was measured here, on every keystroke, by reading the height
     of a hidden copy — a forced style and layout pass in the middle of the input event, over
     everything the keystroke had dirtied (about 5 ms a key). Layout now does it once, in the frame,
     and follows a pane resize and the webfont landing without being told. */
  return (
    <>
      <div ref={hl} className="composer-highlight" aria-hidden="true" data-caret-mirror>
        {children}
      </div>
      {hint}
      <textarea ref={ta} className="composer-input" aria-label="Message" placeholder={fitted} rows={1}
        value={heard ?? value} readOnly={heard !== null}
        onChange={(e) => onChange(e.target.value, { start: e.target.selectionStart ?? e.target.value.length, end: e.target.selectionEnd ?? e.target.value.length })}
        onSelect={(e) => onSelect({ start: e.currentTarget.selectionStart ?? 0, end: e.currentTarget.selectionEnd ?? 0 })}
        onClick={onClick} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave}
        onKeyDown={onKeyDown} onPaste={onPaste} onScroll={() => { syncScroll(); onScroll(); }}
        data-chip-selected={chipSelected ? "" : undefined}
        {...aria} />
    </>
  );
});
