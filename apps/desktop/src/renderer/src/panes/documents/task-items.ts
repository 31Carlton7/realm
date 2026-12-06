import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as ProseNode } from "@tiptap/pm/model";

/**
 * Draws a GFM task item (`- [ ] write it`, `- [x] done`) as a checkbox, without a task node in the schema.
 *
 * The `[ ]` stays in the document as the text it is, so the file round-trips byte for byte; on screen it
 * is hidden and a checkbox stands in its place. Ticking the box in an editable document changes the one
 * character between the brackets, which is the same edit a person would make in the source.
 */

const TASK = /^\[([ xX])\](?: |$)/;

function checkbox(view: EditorView, getPos: () => number | undefined, done: boolean, label: string): HTMLElement {
  const box = document.createElement("span");
  box.className = "documents-task-box";
  box.contentEditable = "false";
  box.setAttribute("role", "checkbox");
  box.setAttribute("aria-checked", String(done));
  box.setAttribute("aria-label", label);
  if (!view.editable) box.setAttribute("aria-disabled", "true");
  // Taken whole, read-only too: a press on the box is not a press placing a caret in the text.
  box.addEventListener("mousedown", (event) => {
    event.preventDefault();
    if (!view.editable) return;
    const at = getPos();
    if (at === undefined) return;
    view.dispatch(view.state.tr.insertText(done ? " " : "x", at + 1, at + 2));
  });
  return box;
}

function decorate(doc: ProseNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "listItem") return;
    const first = node.firstChild;
    if (first?.type.name !== "paragraph") return;
    const match = TASK.exec(first.textContent);
    if (!match) return;
    const done = match[1] !== " ";
    const start = pos + 2;
    const label = first.textContent.slice(match[0].length).trim();
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, { "data-task": done ? "done" : "open" }),
      Decoration.inline(start, start + match[0].length, { class: "documents-task-mark" }),
      Decoration.widget(start, (view, getPos) => checkbox(view, getPos, done, label), { side: -1, key: `task-${done}-${label}` }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

const key = new PluginKey<DecorationSet>("taskItems");

export const TaskItems = Extension.create({
  name: "taskItems",
  addProseMirrorPlugins: () => [
    new Plugin({
      key,
      state: {
        init: (_, { doc }) => decorate(doc),
        apply: (tr, previous) => (tr.docChanged ? decorate(tr.doc) : previous),
      },
      props: { decorations: (state) => key.getState(state) },
    }),
  ],
});
