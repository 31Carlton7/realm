import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type RefObject } from "react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView, type NodeView, type ViewMutationRecord } from "@tiptap/pm/view";
import { useEdgeBlur, useScrollEdges } from "../../components/ScrollFades";
import { fenceLanguageName } from "../documents/code-languages";
import { type ComposerInput, type ComposerTextarea, type DraftRange } from "./ComposerInput";
import { DraftMap, draftSchema, fenceLanguage, parseDraft } from "./draft-doc";
import { draftCommands, draftPlugins, entersLine, inCodeBlock, type DraftCommand } from "./draft-editing";
import { paintDecorations, type DraftPaint } from "./draft-paint";
import { codeMark } from "./Markdown";
import { usePlaceholderFit } from "./placeholder-fit";

/** The rich box takes the textarea's props, so the prompter can swap one for the other, and the
 *  paint the textarea's mirror would have drawn (`children`, which this box ignores). */
type Props = ComponentPropsWithoutRef<typeof ComposerTextarea> & { paint?: readonly DraftPaint[] };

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

  const takeIn = (v: EditorView, text: string) => {
    current.current = text;
    const next = parseDraft(text);
    const doc = v.state.doc;
    const start = doc.content.findDiffStart(next.content);
    if (start === null) return;
    let { a, b } = doc.content.findDiffEnd(next.content)!;
    const overlap = start - Math.min(a, b);
    if (overlap > 0) { a += overlap; b += overlap; }
    let tr = v.state.tr.replace(start, a, next.slice(start, b));
    if (!tr.doc.eq(next)) tr = v.state.tr.replaceWith(0, doc.content.size, next.content);
    v.dispatch(tr.setMeta("addToHistory", false).setMeta(FROM_OUTSIDE, true));
  };
  const flushPending = (v: EditorView) => {
    if (pending.current === null || v.composing) return;
    const text = pending.current;
    pending.current = null;
    if (text !== current.current) takeIn(v, text);
  };

  useLayoutEffect(() => {
    const v = new EditorView(mount.current!, {
      state: EditorState.create({ doc: parseDraft(current.current), plugins: draftPlugins() }),
      nodeViews: { code_block: (node) => new CodeCard(node) },
      attributes: () => attributesOf(latest.current, fittedRef.current),
      editable: () => latest.current.heard === null,
      decorations: (state) => {
        const paint = latest.current.paint;
        const decos = paint?.length ? paintDecorations(state.doc, mapOf(state.doc), paint) : [];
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
  }, [fitted, heard, chipSelected, props.paint, props["aria-describedby"], props["aria-controls"], props["aria-activedescendant"]]);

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
    insert: (text, at) => {
      const md = current.current;
      const caret = at.start + text.length;
      latest.current.onEdit({ text: md.slice(0, at.start) + text + md.slice(at.end), start: caret, end: caret });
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
