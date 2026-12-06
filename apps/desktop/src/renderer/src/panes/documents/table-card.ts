import { Extension } from "@tiptap/core";
import { TableView } from "@tiptap/extension-table";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { HYPHENATED, TABLE_TOOLS_HTML, isProseCell } from "../../components/table-tools";

/**
 * A document's table drawn as the transcript draws one: the toolbar over the card, and a scroller
 * inside the card. TipTap's own view gives the colgroup and the content; this moves its table into the
 * scroller. The toolbar's events are its own, never the editor's.
 */
export class TableCard extends TableView {
  private readonly tools: HTMLElement;

  constructor(node: PMNode, cellMinWidth: number, view: EditorView, attrs?: Record<string, unknown>) {
    super(node, cellMinWidth, view, attrs);
    this.dom.className = "md-table-frame";
    this.dom.innerHTML = TABLE_TOOLS_HTML;
    this.tools = this.dom.firstElementChild as HTMLElement;
    const card = this.dom.appendChild(document.createElement("div"));
    card.className = "md-table";
    const scroll = card.appendChild(document.createElement("div"));
    scroll.className = "md-scroll";
    scroll.appendChild(this.table);
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.tools.contains(event.target);
  }
}

function wordMarks(doc: PMNode): DecorationSet {
  const marks: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "tableCell" || !isProseCell(node.textContent)) return true;
    marks.push(Decoration.node(pos, pos + node.nodeSize, { "data-prose": "" }));
    node.descendants((child, at) => {
      for (const match of child.text?.matchAll(HYPHENATED) ?? []) {
        const from = pos + 1 + at + match.index;
        marks.push(Decoration.inline(from, from + match[0].length, { class: "md-word" }));
      }
    });
    return false;
  });
  return DecorationSet.create(doc, marks);
}

/** A document's cells marked as `keepTableWords` marks the transcript's. As decorations, because the
 *  editor owns the cells' DOM and would undo an edit made to it. */
export const TableWords = Extension.create({
  name: "tableWords",
  addProseMirrorPlugins: () => [new Plugin<DecorationSet>({
    state: {
      init: (_, state) => wordMarks(state.doc),
      apply: (tr, marks) => (tr.docChanged ? wordMarks(tr.doc) : marks),
    },
    props: { decorations(state) { return this.getState(state); } },
  })],
});
