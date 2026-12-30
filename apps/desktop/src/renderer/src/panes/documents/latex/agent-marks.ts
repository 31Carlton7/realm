import { RangeSet, StateEffect, StateField, Transaction, type ChangeDesc, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, type DecorationSet } from "@codemirror/view";
import { lineChange, summarize, type AgentEditSummary } from "./agent-change";

/** Where an agent's edit sits now (`from`..`to`), what it wrote there, and what was there before it. */
export type AgentHunk = { from: number; to: number; was: string; wrote: string };

type Marks = {
  hunks: AgentHunk[];
  /** The hunks as they would be if the reload just applied was the agent's, until it is said whether it was. */
  pending: AgentHunk[] | null;
  lines: DecorationSet;
  gutter: RangeSet<GutterMarker>;
};

/** Lines past this many in one file are left unmarked: a whole file rewritten marks its first stretch. */
const MARKED_LINES_MAX = 5000;

const claim = StateEffect.define<boolean>();
const clear = StateEffect.define<null>();

class AddedLine extends GutterMarker {
  override elementClass = "cm-latex-added";
}
const addedLine = new AddedLine();
const addedMark = Decoration.line({ class: "cm-latex-added-line" });

function drawn(doc: Text, hunks: readonly AgentHunk[]): Pick<Marks, "lines" | "gutter"> {
  const lines: Range<Decoration>[] = [];
  const gutter: Range<GutterMarker>[] = [];
  for (const h of hunks) {
    if (h.to <= h.from) continue;
    const last = doc.lineAt(h.to - 1).number;
    for (let n = doc.lineAt(h.from).number; n <= last && lines.length < MARKED_LINES_MAX; n++) {
      const at = doc.line(n).from;
      lines.push(addedMark.range(at));
      gutter.push(addedLine.range(at));
    }
  }
  return { lines: Decoration.set(lines), gutter: RangeSet.of(gutter) };
}

function mapped(h: AgentHunk, changes: ChangeDesc): AgentHunk {
  // Typing just before the agent's text or just after it stays outside it.
  const from = changes.mapPos(h.from, 1);
  const to = Math.max(from, changes.mapPos(h.to, -1));
  return { ...h, from, to };
}

/** A reload of the whole file from disk: the code editor's own, which it keeps off the undo stack. */
function isReload(tr: Transaction): boolean {
  if (!tr.docChanged || tr.annotation(Transaction.addToHistory) !== false || tr.annotation(Transaction.userEvent) !== undefined) return false;
  let whole = false;
  tr.changes.iterChangedRanges((fromA, toA) => { whole = fromA === 0 && toA === tr.startState.doc.length; });
  return whole;
}

/**
 * The hunks after a reload, had the agent written it: the line change the reload made becomes a hunk,
 * merged with any earlier one it touches, so Undo puts back what was there before the first of them.
 */
function afterReload(start: EditorState, doc: Text, hunks: readonly AgentHunk[]): AgentHunk[] {
  const before = start.doc.toString();
  const change = lineChange(before, doc.toString());
  if (!change) return [...hunks];
  const end = change.at + change.was.length;
  const shift = change.wrote.length - change.was.length;
  const touched = hunks.filter((h) => h.to >= change.at && h.from <= end);
  const from = Math.min(change.at, ...touched.map((h) => h.from));
  const to = Math.max(end, ...touched.map((h) => h.to));
  let was = "";
  let at = from;
  for (const h of touched) { was += before.slice(at, h.from) + h.was; at = h.to; }
  was += before.slice(at, to);
  const merged = { from, to: to + shift, was, wrote: doc.sliceString(from, to + shift) };
  const others = hunks.filter((h) => !touched.includes(h)).map((h) => (h.from > end ? { ...h, from: h.from + shift, to: h.to + shift } : h));
  return [...others, merged].sort((a, b) => a.from - b.from);
}

const marksField = StateField.define<Marks>({
  create: () => ({ hunks: [], pending: null, lines: Decoration.none, gutter: RangeSet.empty }),
  update(m, tr) {
    for (const e of tr.effects) {
      if (e.is(clear)) return { hunks: [], pending: null, lines: Decoration.none, gutter: RangeSet.empty };
      if (e.is(claim)) {
        // No reload since the last claim: the new version is the editor's own save, and changes no mark.
        if (m.pending === null) return m;
        // An outside write leaves no marks, as the earlier ones no longer say what is whose.
        const hunks = e.value ? m.pending : [];
        return { hunks, pending: null, ...drawn(tr.state.doc, hunks) };
      }
    }
    if (!tr.docChanged) return m;
    if (isReload(tr)) {
      return { hunks: [], pending: afterReload(tr.startState, tr.state.doc, m.hunks), lines: Decoration.none, gutter: RangeSet.empty };
    }
    if (m.hunks.length === 0 && m.pending === null) return m;
    const hunks = m.hunks.map((h) => mapped(h, tr.changes));
    return { hunks, pending: null, lines: m.lines.map(tr.changes), gutter: m.gutter.map(tr.changes) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (m) => m.lines),
    gutterLineClass.from(f, (m) => m.gutter),
  ],
});

/** The source editor inside `el`, if it has been drawn. */
export function editorIn(el: Element | null): EditorView | null {
  const host = el?.querySelector<HTMLElement>(".cm-editor");
  return host ? EditorView.findFromDOM(host) : null;
}

/** Watches the editor for reloads from disk. Added once, before the first reload it should see. */
export function watchAgentEdits(view: EditorView): void {
  if (view.state.field(marksField, false) === undefined) view.dispatch({ effects: StateEffect.appendConfig.of(marksField as Extension) });
}

/**
 * Says whether the reload just applied was the agent's: its lines are marked, or every mark goes.
 * False when no reload came before it, as after the editor's own save, and nothing changes.
 */
export function claimReload(view: EditorView, agent: boolean): boolean {
  if (view.state.field(marksField, false)?.pending == null) return false;
  view.dispatch({ effects: claim.of(agent) });
  return true;
}

export function agentHunks(view: EditorView): readonly AgentHunk[] {
  return view.state.field(marksField, false)?.hunks ?? [];
}

export function agentSummary(view: EditorView): AgentEditSummary | null {
  return summarize(agentHunks(view));
}

/**
 * Puts back what was there before the agent's edits, leaving everything typed outside them. When the
 * person has typed inside what the agent wrote, nothing is put back and the answer says so: their
 * typing and the agent's lines cannot be told apart there. ⌘Z after it brings the agent's text back.
 */
export function undoAgentEdits(view: EditorView): "undone" | "typed-over" | "none" {
  const hunks = agentHunks(view);
  if (hunks.length === 0) return "none";
  const doc = view.state.doc;
  if (hunks.some((h) => doc.sliceString(h.from, h.to) !== h.wrote)) return "typed-over";
  view.dispatch({
    changes: hunks.map((h) => ({ from: h.from, to: h.to, insert: h.was })),
    effects: clear.of(null),
    userEvent: "input.undo-agent",
  });
  return "undone";
}

/** The first line (1-based) the agent wrote, for the ring in the PDF. */
export function firstAgentLine(view: EditorView): number | null {
  const h = agentHunks(view).find((x) => x.to > x.from) ?? agentHunks(view)[0];
  return h ? view.state.doc.lineAt(Math.min(h.from, view.state.doc.length)).number : null;
}
