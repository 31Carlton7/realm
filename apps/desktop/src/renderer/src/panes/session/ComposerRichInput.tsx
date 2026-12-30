import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from "react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView, type NodeView, type ViewMutationRecord } from "@tiptap/pm/view";
import { useEdgeBlur, useScrollEdges } from "../../components/ScrollFades";
import { fenceLanguageName } from "../documents/code-languages";
import { type ComposerInput, type ComposerTextarea, type DraftRange } from "./ComposerInput";
import { ChipView, FORM_ALL, chipPlugin, resyncChips, type ChipLook } from "./draft-chips";
import { DraftMap, draftSchema, fenceLanguage, parseDraft, type ChipRange } from "./draft-doc";
import { draftCommands, draftPlugins, entersLine, inCodeBlock, type DraftCommand } from "./draft-editing";
import { paintDecorations, type DraftPaint } from "./draft-paint";
import { codeMark } from "./Markdown";
import { usePlaceholderFit } from "./placeholder-fit";

/** The rich box takes the textarea's props, so the prompter can swap one for the other, and the
 *  paint the textarea's mirror would have drawn (`children`, which this box ignores). */
type Props = ComponentPropsWithoutRef<typeof ComposerTextarea> & {
  paint?: readonly DraftPaint[];
  /** The runs of the markdown the prompter draws as chips. Absent, the box makes none. */
  chipsIn?: (markdown: string) => readonly ChipRange[];
  /** How a chip is drawn: the sent message's token for the same characters. */
  chipLook?: ChipLook;
  /** The chip under the pointer, by where its markdown starts: its mark gives way to the ×. */
  hotChip?: number | null;
};

const CHIP = draftSchema.nodes.chip!;

/** A chip with no look given: its characters. */
const plainLook: ChipLook = (text) => Object.assign(document.createElement("span"), { textContent: text });

export interface ComposerRichHandle extends ComposerInput {
  /** Whether the caret is in a code block, where the list keys stay out. */
  inCodeBlock(): boolean;
  /** Whether Enter makes a line here even when Enter sends: in a code block, or after a fence that
   *  opens one. */
  entersLine(): boolean;
  /** Runs one of the formatting commands on the selection. */
  run(command: DraftCommand): boolean;
}

/** Marks a transaction that takes in a value from outside: no report back, no undo entry. */
const FROM_OUTSIDE = "draft-from-outside";

/** A fenced block drawn as the reply draws one: its language's logo and name over the code, with no
 *  Copy. A fence with no language has no head. */
class CodeCard implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private head: HTMLElement;
  private lang: string | null = null;

  constructor(node: PMNode) {
    this.dom = document.createElement("div");
    this.dom.className = "cr-code";
    this.head = this.dom.appendChild(document.createElement("div"));
    this.head.className = "cr-code-head";
    this.head.contentEditable = "false";
    this.head.setAttribute("aria-hidden", "true");
    const pre = this.dom.appendChild(document.createElement("pre"));
    pre.className = "cr-code-body";
    this.contentDOM = pre.appendChild(document.createElement("code"));
    this.update(node);
  }

  update(node: PMNode): boolean {
    if (node.type !== draftSchema.nodes.code_block) return false;
    const lang = fenceLanguage(node.attrs.open as string);
    if (lang !== this.lang) {
      this.lang = lang;
      this.head.hidden = !lang;
      const name = document.createElement("span");
      name.className = "md-code-lang";
      name.textContent = fenceLanguageName(lang);
      this.head.replaceChildren(codeMark(document, lang), name);
    }
    return true;
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    return !this.contentDOM.contains(m.target);
  }
}

function rangeIn(map: DraftMap, state: EditorState): DraftRange {
  return { start: map.offsetAt(state.selection.from), end: map.offsetAt(state.selection.to) };
}

/**
 * The prompter's attributes on each chip: where its markdown starts (`data-chip`, what the hover and
 * the × read), whether the pointer is on it, and whether the selection takes it. A selection that is
 * exactly one chip is the chip's to draw (`data-selected`); one that runs across it lights it whole
 * (`data-in-selection`), so the highlight has no seam where the chip is. A chip opening the draft
 * marks its line, which then needs no indent for a command's mark.
 */
function chipDecorations(state: EditorState, map: DraftMap, hot: number | null, look: number): Decoration[] {
  const out: Decoration[] = [];
  const { from, to } = state.selection;
  state.doc.descendants((node, pos) => {
    if (node.type !== CHIP) return !node.type.spec.code;
    const at = map.offsetAt(pos);
    const attrs: Record<string, string> = { "data-chip": String(at), "data-look": String(look) };
    if (at === hot) attrs["data-hot"] = "";
    if (from === pos && to === pos + 1) attrs["data-selected"] = "";
    else if (from <= pos && to >= pos + 1 && from < to) attrs["data-in-selection"] = "";
    out.push(Decoration.node(pos, pos + 1, attrs));
    return false;
  });
  const first = state.doc.firstChild;
  if (first?.type === draftSchema.nodes.line && first.firstChild?.type === CHIP) out.push(Decoration.node(0, first.nodeSize, { class: "cr-lead-chip" }));
  return out;
}

/** A list line's dash, drawn as the sent message's bullet. */
const BULLET = /^[ \t]*(?=[-*+][ \t])/;

function bulletDecorations(doc: PMNode): Decoration[] {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type !== draftSchema.nodes.line) return !node.type.spec.code;
    const m = BULLET.exec(node.textContent);
    const at = m ? pos + 1 + m[0].length : -1;
    if (m && !doc.resolve(at + 1).marks().some((mark) => mark.type.spec.code)) out.push(Decoration.inline(at, at + 1, { class: "cr-bullet" }));
    return false;
  });
  return out;
}

function attributesOf(p: Props, placeholder: string): Record<string, string> {
  const attrs: Record<string, string> = {
    class: "composer-input composer-rich", role: "textbox", "aria-multiline": "true", "aria-label": "Message",
  };
  if (placeholder) attrs["aria-placeholder"] = placeholder;
  if (p["aria-describedby"]) attrs["aria-describedby"] = p["aria-describedby"];
  if (p["aria-controls"]) attrs["aria-controls"] = p["aria-controls"];
  if (p["aria-activedescendant"]) attrs["aria-activedescendant"] = p["aria-activedescendant"];
  if (p.heard !== null) attrs["aria-readonly"] = "true";
  if (p.chipSelected) attrs["data-chip-selected"] = "";
  return attrs;
}

/**
 * The prompter's box as a rich text editor: markdown turns into formatting as it is typed, and the
 * prompter still reads and writes the draft as markdown, through the same `ComposerInput` the
 * textarea implements.
 *
 * `value` in, `onChange(markdown, selection)` out, with offsets into that markdown (`DraftMap`). The
 * box never decides to send: `onKeyDown` and `onPaste` run before it does, and a key or paste the
 * prompter takes is not seen here. A value from outside (a draft restored, a queued message being
 * edited, dictation) replaces only what differs, leaves no step for ⌘Z to trip over, and keeps the
 * caret where it can. While an input method is composing, nothing is parsed or rewritten.
 */
export const ComposerRichInput = forwardRef<ComposerRichHandle, Props>(function ComposerRichInput(props, ref) {
  const { value, heard, placeholder, hint, chipSelected, onScroll, onMouseMove, onMouseLeave } = props;
  const latest = useRef(props);
  latest.current = props;
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const box = useRef<HTMLElement | null>(null);
  const shown = heard ?? value;
  /** The markdown the document stands for: the last reported, or the last taken in. */
  const current = useRef(shown);
  /** A value that arrived mid-composition, taken in once it ends. */
  const pending = useRef<string | null>(null);
  const cached = useRef<DraftMap | null>(null);
  const mapOf = (doc: PMNode) => {
    if (cached.current?.doc !== doc) cached.current = new DraftMap(doc);
    return cached.current;
  };
  const fittedRef = useRef("");
  /** Counts the looks the prompter has handed over, so each chip is drawn again when it changes. */
  const lookVersion = useRef(0);
  const chipsOf = (text: string) => latest.current.chipsIn?.(text) ?? [];

  const takeIn = (v: EditorView, text: string) => {
    current.current = text;
    const next = parseDraft(text, chipsOf(text));
    const doc = v.state.doc;
    const start = doc.content.findDiffStart(next.content);
    if (start === null) return;
    let { a, b } = doc.content.findDiffEnd(next.content)!;
    const overlap = start - Math.min(a, b);
    if (overlap > 0) { a += overlap; b += overlap; }
    let tr = v.state.tr.replace(start, a, next.slice(start, b));
    if (!tr.doc.eq(next)) tr = v.state.tr.replaceWith(0, doc.content.size, next.content);
    /* Not a step of its own, and never merged into the typing either side of it: ⌘Z after an edit to
       a restored draft takes that edit alone. */
    v.dispatch(closeHistory(tr).setMeta("addToHistory", false).setMeta(FROM_OUTSIDE, true));
  };
  const flushPending = (v: EditorView) => {
    if (pending.current === null || v.composing) return;
    const text = pending.current;
    pending.current = null;
    if (text !== current.current) takeIn(v, text);
  };

  useLayoutEffect(() => {
    const v = new EditorView(mount.current!, {
      state: EditorState.create({
        doc: parseDraft(current.current, chipsOf(current.current)),
        plugins: draftPlugins([chipPlugin({ chipsIn: chipsOf })]),
      }),
      nodeViews: {
        code_block: (node) => new CodeCard(node),
        chip: (node) => new ChipView(node, () => latest.current.chipLook ?? plainLook, () => lookVersion.current),
      },
      attributes: () => attributesOf(latest.current, fittedRef.current),
      editable: () => latest.current.heard === null,
      decorations: (state) => {
        const paint = latest.current.paint;
        const map = mapOf(state.doc);
        const decos = paint?.length ? paintDecorations(state.doc, map, paint) : [];
        decos.push(...chipDecorations(state, map, latest.current.hotChip ?? null, lookVersion.current), ...bulletDecorations(state.doc));
        const only = state.doc.childCount === 1 ? state.doc.firstChild! : null;
        if (fittedRef.current && only?.type === draftSchema.nodes.line && !only.content.size) {
          decos.push(Decoration.node(0, only.nodeSize, { class: "cr-placeholder", "data-placeholder": fittedRef.current }));
        }
        return decos.length ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
      },
      handleDOMEvents: {
        // Present so the view skips a key or a paste the prompter already took (defaultPrevented).
        keydown: () => false,
        paste: () => false,
        click: () => { latest.current.onClick(); return false; },
        compositionend: (v) => { setTimeout(() => flushPending(v), 0); return false; },
      },
      dispatchTransaction(this: EditorView, tr) {
        const state = this.state.apply(tr);
        this.updateState(state);
        if (!tr.getMeta(FROM_OUTSIDE)) {
          const p = latest.current;
          if (tr.docChanged) {
            const map = mapOf(state.doc);
            current.current = map.text;
            p.onChange(map.text, rangeIn(map, state));
          } else if (tr.selectionSet) p.onSelect(rangeIn(mapOf(state.doc), state));
        }
        flushPending(this);
      },
    });
    view.current = v;
    box.current = v.dom;
    return () => { v.destroy(); view.current = null; box.current = null; };
  }, []);

  /* The placeholder is measured against the box as the textarea's is. The hook reads only the box's
     width, padding and font, which a contenteditable has as a textarea does. */
  const fitted = usePlaceholderFit(box as RefObject<HTMLElement | null> as RefObject<HTMLTextAreaElement | null>, placeholder);

  useLayoutEffect(() => {
    const v = view.current;
    if (!v || shown === current.current) return;
    if (v.composing) { pending.current = shown; return; }
    takeIn(v, shown);
  }, [shown]);

  useLayoutEffect(() => {
    fittedRef.current = fitted;
    view.current?.setProps({});
  }, [fitted, heard, chipSelected, props.paint, props.hotChip, props["aria-describedby"], props["aria-controls"], props["aria-activedescendant"]]);

  /* What the prompter names changed with no typing (a skill turned off, the commands loaded): the
     chips follow. A new look draws each chip again. */
  useLayoutEffect(() => { if (view.current) resyncChips(view.current, chipsOf); }, [props.chipsIn]);
  useLayoutEffect(() => {
    lookVersion.current++;
    view.current?.setProps({});
  }, [props.chipLook]);

  /* A draft past the cap blurs where it leaves the box, as the textarea's mirror does. */
  useEdgeBlur(box, useScrollEdges(box));

  useImperativeHandle(ref, (): ComposerRichHandle => ({
    get element() { return view.current?.dom ?? null; },
    selection: () => {
      const v = view.current;
      return v ? rangeIn(mapOf(v.state.doc), v.state) : null;
    },
    select: (start, end) => {
      const v = view.current;
      if (!v) return;
      const map = mapOf(v.state.doc);
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, map.posAt(start), map.posAt(end))));
    },
    focus: () => view.current?.focus(),
    /* One step ⌘Z takes back whole, with the chips it names formed at once. Text across lines goes
       through the prompter, as a value from outside. */
    insert: (text, at) => {
      const v = view.current;
      const md = current.current;
      const caret = at.start + text.length;
      if (!v || text.includes("\n") || v.composing) {
        latest.current.onEdit({ text: md.slice(0, at.start) + text + md.slice(at.end), start: caret, end: caret });
        return;
      }
      const map = mapOf(v.state.doc);
      const tr = v.state.tr.insertText(text, map.posAt(at.start), map.posAt(at.end));
      v.focus();
      v.dispatch(closeHistory(tr).setMeta(FORM_ALL, true).scrollIntoView());
      const after = mapOf(v.state.doc);
      const pos = after.posAt(caret);
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, pos)));
    },
    inCodeBlock: () => !!view.current && inCodeBlock(view.current.state),
    entersLine: () => !!view.current && entersLine(view.current.state),
    run: (command) => {
      const v = view.current;
      return !!v && draftCommands[command](v.state, (tr) => v.dispatch(tr), v);
    },
  }), []);

  return (
    <>
      {hint}
      <div ref={mount} className="composer-rich-mount"
        onKeyDownCapture={(e) => latest.current.onKeyDown(e)} onPasteCapture={(e) => latest.current.onPaste(e)}
        onMouseMove={onMouseMove} onMouseLeave={onMouseLeave} onScrollCapture={onScroll} />
    </>
  );
});
