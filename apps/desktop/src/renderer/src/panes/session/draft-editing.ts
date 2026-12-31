import { baseKeymap, chainCommands, lift, liftEmptyBlock, newlineInCode, splitBlock, toggleMark, wrapIn } from "@tiptap/pm/commands";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import { Fragment, Slice, type Mark, type MarkType, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findWrapping } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { deleteChip, stepOver, undoChips } from "./draft-chips";
import { closesFence, draftSchema, fenceOf, parseDraft, serializeDraft } from "./draft-doc";

/**
 * How the rich prompter edits its draft: the rules that turn markdown into formatting as it is
 * typed, the keys, paste, and the three commands B2b binds to shortcuts.
 *
 * A rule never changes what the agent is sent. It hides the markers it acted on in the node or mark
 * it makes, and the markdown written back is the characters as typed. The very next Backspace or
 * ⌘Z puts those characters back, and typing goes on from there.
 */

const { line: LINE, quote: QUOTE, code_block: CODE_BLOCK } = draftSchema.nodes;
const MARK = draftSchema.marks;

type Undoable = { transform: Transaction; from: number; to: number; text: string; split: boolean };

const rules = new PluginKey<Undoable | null>("draft-rules");

function rulesPlugin(): Plugin<Undoable | null> {
  return new Plugin<Undoable | null>({
    key: rules,
    state: {
      init: () => null,
      apply: (tr, prev) => tr.getMeta(rules) ?? (tr.selectionSet || tr.docChanged ? null : prev),
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (view.composing) return false;
        const tr = typedRule(view.state, from, to, text);
        if (!tr) return false;
        view.dispatch(tr.setMeta(rules, { transform: tr, from, to, text, split: false }));
        return true;
      },
    },
  });
}

/** Puts back what the last rule hid, if a rule was the last thing done. */
const undoRule: Command = (state, dispatch) => {
  const last = rules.getState(state);
  if (!last) return false;
  if (dispatch) {
    const tr = state.tr;
    const done = last.transform;
    for (let j = done.steps.length - 1; j >= 0; j--) tr.step(done.steps[j]!.invert(done.docs[j]!));
    if (last.text) tr.replaceWith(last.from, last.to, draftSchema.text(last.text, tr.doc.resolve(last.from).marks()));
    let caret = last.from + last.text.length;
    if (last.split) { tr.split(caret); caret += 2; }
    dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
  }
  return true;
};

/** What the person typed into a line, if it completes a rule, as the rule's transaction. */
function typedRule(state: EditorState, from: number, to: number, text: string): Transaction | null {
  if (from !== to) return null;
  const $from = state.doc.resolve(from);
  const parent = $from.parent;
  if (parent.type === CODE_BLOCK) return closingFence(state, $from, text);
  if (parent.type !== LINE || $from.marks().some((m) => m.type.spec.code)) return null;
  const startOffset = Math.max(0, $from.parentOffset - 500);
  const before = parent.textBetween(startOffset, $from.parentOffset, undefined, "\ufffc");
  const base = $from.start() + startOffset;
  const after = parent.textBetween($from.parentOffset, Math.min(parent.content.size, $from.parentOffset + 1), undefined, "\ufffc");
  if (text === "`") return codeSpan(state, before, base, from, after);
  if (text === "*" || text === "_") return emphasisSpan(state, before, base, from, after, text);
  if (text === " " && startOffset === 0) return quote(state, before, $from.start(), from) ?? fence(state, before, $from.start(), from);
  return null;
}

/** Whether any text in [from, to) wears inline code. */
function touchesCode(state: EditorState, from: number, to: number): boolean {
  let found = false;
  state.doc.nodesBetween(from, to, (node) => { if (node.isText && node.marks.some((m) => m.type === MARK.code)) found = true; });
  return found;
}

/** A seam different from any same-kind mark touching [from, to), so the new span never merges. */
function seamBeside(state: EditorState, type: MarkType, from: number, to: number): number {
  const taken = new Set<number>();
  for (const node of [state.doc.resolve(from).nodeBefore, state.doc.resolve(to).nodeAfter]) {
    const mark = node?.marks.find((m: Mark) => m.type === type);
    if (mark) taken.add(mark.attrs.seam as number);
  }
  let seam = 0;
  while (taken.has(seam)) seam++;
  return seam;
}

/** The closing backtick: content back to a run of exactly as many backticks becomes inline code. */
function codeSpan(state: EditorState, before: string, base: number, caret: number, after: string): Transaction | null {
  if (after === "`") return null;
  let end = before.length;
  while (end > 0 && before[end - 1] === "`") end--;
  const ticks = before.length - end + 1;
  let open = -1;
  for (let j = end - 1; j >= 0;) {
    if (before[j] !== "`") { j--; continue; }
    let s = j;
    while (s > 0 && before[s - 1] === "`") s--;
    if (j - s + 1 === ticks) { open = s; break; }
    j = s - 1;
  }
  if (open < 0 || open + ticks >= end) return null;
  const from = base + open;
  if (touchesCode(state, from, caret)) return null;
  const contentEnd = base + end;
  const tr = state.tr.delete(contentEnd, caret).delete(from, from + ticks);
  const length = end - open - ticks;
  const seam = seamBeside(state, MARK.code!, from, caret);
  return tr.addMark(from, from + length, MARK.code!.create({ ticks: "`".repeat(ticks), seam }));
}

const SPACE = /\s/;
const WORD = /\w/;

/** The closing `*`/`_` (italic) or `**`/`__` (bold). Content may hold code; the markers may not. */
function emphasisSpan(state: EditorState, before: string, base: number, caret: number, after: string, c: "*" | "_"): Transaction | null {
  if (c === "_" && after && WORD.test(after)) return null;
  const bold = before.endsWith(c);
  const n = bold ? 2 : 1;
  const close = before.length - (n - 1);
  const last = before[close - 1];
  if (last === undefined || last === c || SPACE.test(last)) return null;
  let open = -1;
  for (let o = close - n - 1; o >= 0; o--) {
    if (!before.startsWith(c.repeat(n), o) || (o > 0 && before[o - 1] === c)) continue;
    const first = before[o + n];
    if (first === undefined || first === c || SPACE.test(first)) continue;
    if (c === "_" && o > 0 && WORD.test(before[o - 1]!)) continue;
    open = o;
    break;
  }
  if (open < 0) return null;
  const from = base + open;
  if (touchesCode(state, from, from + n) || touchesCode(state, base + close, caret)) return null;
  const type = bold ? MARK.bold! : MARK.italic!;
  const tr = state.tr.delete(base + close, caret).delete(from, from + n);
  const length = close - open - n;
  return tr.addMark(from, from + length, type.create({ delim: c.repeat(n), seam: seamBeside(state, type, from, caret) }));
}

/** "> " at the start of a line makes the line a quote. */
function quote(state: EditorState, before: string, start: number, caret: number): Transaction | null {
  if (!/^ {0,3}>$/.test(before)) return null;
  const tr = state.tr.delete(start, caret);
  const range = tr.doc.resolve(start).blockRange();
  const wrapping = range && findWrapping(range, QUOTE!, { prefixes: [`${before} `] });
  return wrapping ? tr.wrap(range!, wrapping) : null;
}

/** "```lang" and a space at the start of a line make the line a code block. */
function fence(state: EditorState, before: string, start: number, caret: number): Transaction | null {
  const run = /^ {0,3}(`{3,}|~{3,})([^`\s]*)$/.exec(before);
  if (!run) return null;
  return state.tr.delete(start, caret).setBlockType(start, start, CODE_BLOCK!, { open: before, close: run[1], bare: false });
}

/** The last backtick of a closing fence, on the code's last line: the block ends there, with the fence
 *  as typed, and the caret goes to a line under it. */
function closingFence(state: EditorState, $from: ResolvedPos, text: string): Transaction | null {
  const code = $from.parent;
  const open = code.attrs.open as string;
  if ((text !== "`" && text !== "~") || $from.parentOffset !== code.content.size) return null;
  const cut = code.textContent.lastIndexOf("\n");
  const close = code.textContent.slice(cut + 1) + text;
  if (!closesFence(close, fenceOf(open)!)) return null;
  const at = $from.before();
  const tr = state.tr.delete($from.start() + Math.max(cut, 0), $from.pos).setNodeMarkup(at, null, { open, close, bare: cut < 0 });
  const below = at + tr.doc.nodeAt(at)!.nodeSize;
  tr.insert(below, LINE!.create());
  return tr.setSelection(TextSelection.create(tr.doc, below + 1)).scrollIntoView();
}

/** Enter at the end of a line that is a whole opening fence: the same rule, ended by Enter. */
const enterFence: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const parent = $from.parent;
  if (!empty || parent.type !== LINE || $from.parentOffset !== parent.content.size) return false;
  const text = parent.textContent;
  let plain = true;
  parent.forEach((n) => { if (n.marks.length) plain = false; });
  const run = plain ? fenceOf(text) : null;
  if (!run) return false;
  if (dispatch) {
    const start = $from.start();
    const tr = state.tr.delete(start, $from.pos).setBlockType(start, start, CODE_BLOCK!, { open: text, close: run, bare: false });
    dispatch(tr.setMeta(rules, { transform: tr, from: $from.pos, to: $from.pos, text: "", split: true }).scrollIntoView());
  }
  return true;
};

/** Enter in code is a new line in it, unless the last line is already empty: then it leaves. */
const enterInCode: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  if (!empty || !$head.parent.type.spec.code) return false;
  const code = $head.parent;
  if ($head.parentOffset === code.content.size && code.textContent.endsWith("\n")) {
    if (dispatch) {
      const tr = state.tr.delete($head.pos - 1, $head.pos);
      const below = $head.after() - 1;
      tr.insert(below, LINE!.create());
      dispatch(tr.setSelection(TextSelection.create(tr.doc, below + 1)).scrollIntoView());
    }
    return true;
  }
  return newlineInCode(state, dispatch);
};

/** Down from a code block's last line, with nothing under the block, makes a line to land on. */
const downOutOfCode: Command = (state, dispatch, view) => {
  const { $head, empty } = state.selection;
  if (!empty || !$head.parent.type.spec.code) return false;
  if ($head.parent.textBetween($head.parentOffset, $head.parent.content.size).includes("\n")) return false;
  if ($head.index($head.depth - 1) < $head.node($head.depth - 1).childCount - 1) return false;
  if (view && !atLastVisualLine(view)) return false;
  if (dispatch) {
    const below = $head.after();
    const tr = state.tr.insert(below, LINE!.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, below + 1)).scrollIntoView());
  }
  return true;
};

function atLastVisualLine(view: EditorView): boolean {
  try { return view.endOfTextblock("down"); } catch { return true; }
}

/** Backspace at the start of a line in a quote takes the line out of the quote. */
const liftOutOfQuote: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset !== 0 || $cursor.depth < 2 || $cursor.node($cursor.depth - 1).type !== QUOTE) return false;
  return lift(state, dispatch);
};

/** Backspace at the start of a code block: an empty one becomes a line; otherwise the caret steps up
 *  rather than pulling the code into the line above. */
const backOutOfCode: Command = (state, dispatch) => {
  const { $cursor } = state.selection as TextSelection;
  if (!$cursor || $cursor.parentOffset !== 0 || !$cursor.parent.type.spec.code) return false;
  if (dispatch) {
    if ($cursor.parent.content.size === 0) dispatch(state.tr.setBlockType($cursor.pos, $cursor.pos, LINE!));
    else {
      const above = TextSelection.findFrom(state.doc.resolve($cursor.before()), -1, true);
      if (above) dispatch(state.tr.setSelection(above));
    }
  }
  return true;
};

/* ── The three commands B2b binds to keys ───────────────────────────────────────────────────── */

const inlineCode: Command = toggleMark(MARK.code!);

/** Lines become one code block holding their markdown as typed; a code block becomes lines. */
const codeBlock: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if ($from.parent.type === CODE_BLOCK) {
    if (dispatch) {
      const lines = $from.parent.textContent.split("\n").map((t) => LINE!.create(null, t ? draftSchema.text(t) : null));
      dispatch(state.tr.replaceWith($from.before(), $from.after(), lines).scrollIntoView());
    }
    return true;
  }
  const range = $from.blockRange($to);
  if (!range) return false;
  const picked: PMNode[] = [];
  for (let i = range.startIndex; i < range.endIndex; i++) picked.push(range.parent.child(i));
  if (!picked.every((n) => n.type === LINE)) return false;
  if (dispatch) {
    const text = picked.map((n) => serializeDraft(Fragment.from(n))).join("\n");
    const node = CODE_BLOCK!.create({ open: "```", close: "```", bare: false }, text ? draftSchema.text(text) : null);
    const tr = state.tr.replaceWith(range.start, range.end, node);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, range.start + 1 + text.length)).scrollIntoView());
  }
  return true;
};

/** A quote around the lines, or the lines out of the quote they are in. */
const quoteLines: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === QUOTE) return lift(state, dispatch);
  return wrapIn(QUOTE!)(state, dispatch);
};

export const draftCommands = { inlineCode, codeBlock, quote: quoteLines } satisfies Record<string, Command>;
export type DraftCommand = keyof typeof draftCommands;

/* ── Paste ──────────────────────────────────────────────────────────────────────────────────── */

/** Pasted markdown as a slice: a line at either end joins the line the caret is in. */
function pastedSlice(text: string): Slice {
  const doc = parseDraft(text);
  return new Slice(doc.content, doc.firstChild!.type === LINE ? 1 : 0, doc.lastChild!.type === LINE ? 1 : 0);
}

/** Plain text arrives formatted, in one step ⌘Z takes back whole. In code it stays the text. */
function pasteMarkdown(view: EditorView, event: ClipboardEvent): boolean {
  const text = event.clipboardData?.getData("text/plain");
  if (!text) return false;
  const typed = text.replace(/\r\n?/g, "\n");
  const { state } = view;
  const literal = state.selection.$from.parent.type.spec.code || state.selection.$from.marks().some((m) => m.type.spec.code);
  const tr = literal ? state.tr.insertText(typed) : state.tr.replaceSelection(pastedSlice(typed));
  view.dispatch(closeHistory(tr).setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView());
  return true;
}

/** What a copy puts on the clipboard as text: the markdown of what was selected. */
function copiedText(slice: Slice): string {
  const first = slice.content.firstChild;
  const blocks = first?.isInline ? Fragment.from(LINE!.create(null, slice.content)) : slice.content;
  const doc = draftSchema.nodes.doc!.createAndFill(null, blocks);
  return doc ? serializeDraft(doc) : slice.content.textBetween(0, slice.content.size, "\n");
}

/* ── Together ───────────────────────────────────────────────────────────────────────────────── */

const enter = chainCommands(enterInCode, enterFence, liftEmptyBlock, splitBlock);

/** The editor's behaviour. `extra` goes in ahead of the base keys: the chips' plugin, in the prompter. */
export function draftPlugins(extra: readonly Plugin[] = []): Plugin[] {
  return [
    rulesPlugin(),
    history(),
    ...extra,
    keymap({
      "Mod-z": chainCommands(undoRule, undoChips, undo),
      "Shift-Mod-z": redo,
      "Mod-y": redo,
      Backspace: chainCommands(undoRule, liftOutOfQuote, backOutOfCode, deleteChip(-1)),
      Delete: deleteChip(1),
      Enter: enter,
      "Shift-Enter": enter,
      ArrowDown: downOutOfCode,
      ArrowLeft: stepOver(-1, false),
      ArrowRight: stepOver(1, false),
      "Shift-ArrowLeft": stepOver(-1, true),
      "Shift-ArrowRight": stepOver(1, true),
    }),
    keymap(baseKeymap),
    new Plugin({ props: { handlePaste: (view, event) => pasteMarkdown(view, event), clipboardTextSerializer: copiedText } }),
  ];
}

export function inCodeBlock(state: EditorState): boolean {
  return state.selection.$head.parent.type === CODE_BLOCK;
}

/** Whether Enter here makes a line rather than leaving the box: in a code block, or at the end of a
 *  line that opens one, which Enter turns into the block. */
export function entersLine(state: EditorState): boolean {
  return inCodeBlock(state) || enterFence(state);
}
