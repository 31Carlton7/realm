import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { DraftMap, draftSchema, type ChipRange } from "./draft-doc";

/**
 * Chips in the rich prompter: when a run of the draft becomes one, and how the keys treat it.
 *
 * What is a chip is the prompter's to say (`chipsIn`, the runs its paint comes from); this plugin only
 * decides when. A run forms as soon as it is whole: from a pick, a paste, a value from outside (a draft
 * restored, a queued message, dictation), and a typed one once the caret has left its end, which is
 * the space, Return or bracket after a URL or a name. Never in code, never during an input method's
 * composition. A chip the prompter stops naming (a command no longer at the draft's start, a skill
 * deleted) goes back to being its characters.
 *
 * ⌘Z right after a typed run forms gives back its characters, which then stay characters until they
 * change. After a pick or a paste, ⌘Z takes the whole step back.
 */

const CHIP = draftSchema.nodes.chip!;

/** Set on a transaction whose chips form even at the caret: a pick, or text put in whole. */
export const FORM_ALL = "draft-chips-form-all";

type Formed = { ranges: { from: number; to: number; text: string; kind: string; marks: readonly Mark[] }[] };
type ChipState = { formed: Formed | null; declined: { from: number; to: number }[] };

export const chipKey = new PluginKey<ChipState>("draft-chips");

export type ChipOptions = {
  /** The runs of `markdown` the prompter draws as chips. */
  chipsIn: (markdown: string) => readonly ChipRange[];
};

/** Every chip node in `doc`, with its position. */
function chipsOf(doc: PMNode): { node: PMNode; pos: number }[] {
  const out: { node: PMNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type === CHIP) out.push({ node, pos });
    return !node.type.spec.code;
  });
  return out;
}

/** The marks over [from, to) when the range is plain text in one line, all of it under the same
 *  marks and none of them code; otherwise null. */
function plainRun(doc: PMNode, from: number, to: number): readonly Mark[] | null {
  const $from = doc.resolve(from);
  if (!$from.parent.isTextblock || $from.parent.type.spec.code || !$from.sameParent(doc.resolve(to))) return null;
  let marks: readonly Mark[] | null = null;
  let ok = true;
  doc.nodesBetween(from, to, (node) => {
    if (!ok || node === $from.parent) return ok;
    if (!node.isText || node.marks.some((m) => m.type.spec.code)) { ok = false; return false; }
    if (marks === null) marks = node.marks;
    else if (!sameMarks(marks, node.marks)) ok = false;
    return false;
  });
  return ok ? marks ?? [] : null;
}

const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every((m, i) => m.eq(b[i]!));

/**
 * The transaction that brings the document's chips in line with what the prompter names, or null.
 * `atCaret` lets a run touching a collapsed caret form too.
 */
function syncChips(state: EditorState, chipsIn: ChipOptions["chipsIn"], atCaret: boolean, declined: ChipState["declined"]): { tr: Transaction; formed: Formed } | null {
  const map = new DraftMap(state.doc);
  const ranges = chipsIn(map.text);
  const wanted = new Map(ranges.map((r) => [`${r.start}:${r.end}`, r]));
  const { selection } = state;
  const caret = selection.empty ? map.offsetAt(selection.head) : null;
  const tr = state.tr;
  const formed: Formed = { ranges: [] };
  const placed: { at: number; steps: number; text: string; kind: string; marks: readonly Mark[] }[] = [];
  /* Chips the prompter no longer names go back to their characters; one whose kind moved (a skill
     turned off) takes the new kind. Last first, so earlier positions hold. */
  for (const { node, pos } of chipsOf(state.doc).reverse()) {
    const key = `${map.offsetAt(pos)}:${map.offsetAt(pos + 1)}`;
    const want = wanted.get(key);
    wanted.delete(key);
    if (!want) tr.replaceWith(pos, pos + 1, draftSchema.text(node.attrs.text as string, node.marks));
    else if (want.kind !== node.attrs.kind) tr.setNodeMarkup(pos, null, { ...node.attrs, kind: want.kind });
  }
  for (const r of [...wanted.values()].sort((a, b) => b.start - a.start)) {
    if (!atCaret && caret !== null && caret > r.start && caret <= r.end) continue;
    const from = map.posAt(r.start), to = map.posAt(r.end);
    if (from >= to || declined.some((d) => d.from === from && d.to === to)) continue;
    const text = map.text.slice(r.start, r.end);
    if (state.doc.textBetween(from, to, undefined, "\ufffc") !== text) continue;
    const marks = plainRun(state.doc, from, to);
    if (!marks) continue;
    const at = tr.mapping.map(from), end = tr.mapping.map(to);
    tr.replaceWith(at, end, CHIP.create({ text, kind: r.kind }, null, marks));
    placed.push({ at, steps: tr.steps.length, text, kind: r.kind, marks });
  }
  if (!tr.docChanged) return null;
  /* Each chip was placed before the edits that came after it: map it through those. */
  for (const p of placed) {
    const from = tr.mapping.slice(p.steps).map(p.at);
    formed.ranges.push({ from, to: from + 1, text: p.text, kind: p.kind, marks: p.marks });
  }
  return { tr, formed };
}

/** ⌘Z right after typed runs became chips: their characters back, and kept as characters. */
export const undoChips: Command = (state, dispatch) => {
  const last = chipKey.getState(state)?.formed;
  if (!last) return false;
  if (dispatch) {
    const tr = state.tr;
    const declined: ChipState["declined"] = [];
    for (const f of [...last.ranges].sort((a, b) => b.from - a.from)) {
      if (state.doc.nodeAt(f.from)?.type !== CHIP) continue;
      tr.replaceWith(f.from, f.to, draftSchema.text(f.text, f.marks));
    }
    for (const f of last.ranges) {
      const from = tr.mapping.map(f.from, -1);
      declined.push({ from, to: from + f.text.length });
    }
    dispatch(tr.setMeta(chipKey, { declined }).setMeta("addToHistory", false).scrollIntoView());
  }
  return true;
};

/** The chip right before (`dir` -1) or after (+1) a collapsed caret, with its position. */
function chipBeside(state: EditorState, dir: -1 | 1): number | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $at = selection.$head;
  const node = dir < 0 ? $at.nodeBefore : $at.nodeAfter;
  return node?.type === CHIP ? (dir < 0 ? $at.pos - 1 : $at.pos) : null;
}

/** ⌫ behind or ⌦ in front of a chip takes it whole, as the textarea takes an element chip. */
export const deleteChip = (dir: -1 | 1): Command => (state, dispatch) => {
  const at = chipBeside(state, dir);
  if (at === null) return false;
  dispatch?.(state.tr.delete(at, at + 1).scrollIntoView());
  return true;
};

/** ← and → step over a chip in one press; with ⇧ they take it whole into the selection. */
export const stepOver = (dir: -1 | 1, extend: boolean): Command => (state, dispatch) => {
  const { selection } = state;
  const $head = selection.$head;
  if (!extend && !selection.empty) return false;
  const node = dir < 0 ? $head.nodeBefore : $head.nodeAfter;
  if (node?.type !== CHIP) return false;
  const head = $head.pos + dir;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, extend ? selection.anchor : head, head)).scrollIntoView());
  return true;
};

/** The plugin that forms chips. Its keys are in `draftPlugins`, beside the rules they must defer to. */
export function chipPlugin(options: ChipOptions): Plugin<ChipState> {
  let view: EditorView | null = null;
  return new Plugin<ChipState>({
      key: chipKey,
      state: {
        init: () => ({ formed: null, declined: [] }),
        apply(tr, prev) {
          const meta = tr.getMeta(chipKey) as Partial<ChipState> | undefined;
          const declined = [...prev.declined.flatMap((d) => {
            const from = tr.mapping.map(d.from, 1), to = tr.mapping.map(d.to, -1);
            return to > from ? [{ from, to }] : [];
          }), ...(meta?.declined ?? [])];
          const formed = meta?.formed !== undefined ? meta.formed : tr.docChanged || tr.selectionSet ? null : prev.formed;
          return { formed, declined };
        },
      },
      view(v) { view = v; return { destroy: () => { view = null; } }; },
      appendTransaction(trs, _old, state) {
        if (view?.composing || trs.every((tr) => tr.getMeta(chipKey) !== undefined)) return null;
        const outside = trs.some((tr) => tr.getMeta(FORM_ALL) || tr.getMeta("paste") || tr.getMeta("uiEvent") === "drop");
        const done = syncChips(state, options.chipsIn, outside, chipKey.getState(state)!.declined);
        if (!done) return null;
        /* Only runs a person typed are given back by ⌘Z alone; a pick or a paste is one step. */
        return done.tr.setMeta(chipKey, { formed: outside || !done.formed.ranges.length ? null : done.formed });
      },
  });
}

/** Brings the document's chips in line after what the prompter names has changed, with no typing. */
export function resyncChips(view: EditorView, chipsIn: ChipOptions["chipsIn"]): void {
  if (view.composing) return;
  const done = syncChips(view.state, chipsIn, true, chipKey.getState(view.state)?.declined ?? []);
  if (done) view.dispatch(done.tr.setMeta(chipKey, { formed: null }).setMeta("addToHistory", false));
}

/** How a chip is drawn: the sent message's token for the same characters (`user-text.ts`). */
export type ChipLook = (text: string, kind: string) => HTMLElement;

/**
 * A chip on screen: one box that cannot be typed into, holding the token the sent message draws for
 * the same characters. The prompter's attributes (`data-chip`, the hover and the selection) arrive as
 * decorations on this box; `data-look` changes when what the prompter knows about the draft's names
 * does, and the token is drawn again.
 */
export class ChipView implements NodeView {
  dom: HTMLElement;
  private drawn = "";

  constructor(private node: PMNode, private look: () => ChipLook, private version: () => number) {
    this.dom = document.createElement("span");
    this.dom.setAttribute("contenteditable", "false");
    this.draw();
  }

  private draw() {
    const key = `${this.version()}|${this.node.attrs.kind}|${this.node.attrs.text}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const { text, kind } = this.node.attrs as { text: string; kind: string };
    const token = this.look()(text, kind);
    this.dom.className = `ch-${kind} cr-chip`;
    /* What the token says about itself the box says too, where the tones read it (`.ch-element[data-warn]`). */
    for (const name of ["data-ref", "data-warn", "data-service"]) {
      const value = token.getAttribute(name);
      if (value === null) this.dom.removeAttribute(name);
      else this.dom.setAttribute(name, value);
    }
    this.dom.replaceChildren(token);
  }

  update(node: PMNode): boolean {
    if (node.type !== CHIP) return false;
    this.node = node;
    this.draw();
    return true;
  }

  stopEvent(): boolean { return false; }
  ignoreMutation(): boolean { return true; }
}
