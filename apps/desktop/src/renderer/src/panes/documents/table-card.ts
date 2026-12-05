import { TableView } from "@tiptap/extension-table";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { TABLE_TOOLS_HTML } from "../../components/table-tools";

/**
 * A document's table drawn as the transcript draws one: the card, a scroller inside it, and the
 * toolbar. TipTap's own view gives the colgroup and the content; this moves its table into the
 * scroller. The toolbar's events are its own, never the editor's.
 */
export class TableCard extends TableView {
  private readonly tools: HTMLElement;

  constructor(node: PMNode, cellMinWidth: number, view: EditorView, attrs?: Record<string, unknown>) {
    super(node, cellMinWidth, view, attrs);
    this.dom.className = "md-table";
    this.dom.innerHTML = TABLE_TOOLS_HTML;
    this.tools = this.dom.firstElementChild as HTMLElement;
    const scroll = this.dom.appendChild(document.createElement("div"));
    scroll.className = "md-scroll";
    scroll.appendChild(this.table);
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.tools.contains(event.target);
  }
}
