import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration } from "@tiptap/pm/view";
import type { DraftMap } from "./draft-doc";

/**
 * What the prompter paints over the rich box's draft, in offsets into its markdown: the ink and
 * attributes of a run (a mention, a skill, a command, an element, a link, words being dictated), and
 * a chip's mark. The textarea's mirror draws the same runs as spans; here they are decorations, so
 * the hover, the ×, a click and Backspace find the same `[data-chip]` attributes in either box.
 */
export type DraftPaint =
  | { from: number; to: number; attrs: Record<string, string> }
  | { at: number; attrs: Record<string, string>; mark: { svg: string } | { src: string } };

/** Whether any of [from, to) is code, where nothing is painted: `@name` there is code. */
function inCode(doc: PMNode, from: number, to: number): boolean {
  if (doc.resolve(from).parent.type.spec.code) return true;
  let code = false;
  doc.nodesBetween(from, Math.max(to, from + 1), (node) => {
    if (node.type.spec.code || (node.isText && node.marks.some((m) => m.type.spec.code))) code = true;
    return !code;
  });
  return code;
}

/** Whether a chip of the draft is in [from, to]: it draws itself, and takes no paint. */
function holdsChip(doc: PMNode, from: number, to: number): boolean {
  let found = doc.nodeAt(from)?.type.name === "chip";
  if (!found && to > from) doc.nodesBetween(from, to, (node) => { if (node.type.name === "chip") found = true; return !found; });
  return found;
}

/** The mark a chip wears, hung at the token's start. It takes no width, so no glyph moves. */
function markOf(attrs: Record<string, string>, mark: { svg: string } | { src: string }): HTMLElement {
  const anchor = document.createElement("span");
  for (const [name, value] of Object.entries(attrs)) anchor.setAttribute(name, value);
  anchor.classList.add("chip-anchor");
  if ("svg" in mark) {
    anchor.innerHTML = mark.svg;
    anchor.firstElementChild?.setAttribute("class", "chip-mark");
  } else {
    const img = anchor.appendChild(document.createElement("img"));
    Object.assign(img, { src: mark.src, alt: "", className: "chip-mark chip-app", draggable: false });
  }
  return anchor;
}

/** The paint as decorations on `doc`, each range mapped from the markdown through `map`. */
export function paintDecorations(doc: PMNode, map: DraftMap, paint: readonly DraftPaint[]): Decoration[] {
  const out: Decoration[] = [];
  for (const p of paint) {
    if ("mark" in p) {
      const at = map.posAt(p.at);
      if (inCode(doc, at, at) || holdsChip(doc, at, at)) continue;
      out.push(Decoration.widget(at, () => markOf(p.attrs, p.mark), { side: 1, ignoreSelection: true, key: JSON.stringify(p) }));
      continue;
    }
    const from = map.posAt(p.from), to = map.posAt(p.to);
    if (from >= to || inCode(doc, from, to) || holdsChip(doc, from, to)) continue;
    out.push(Decoration.inline(from, to, p.attrs));
  }
  return out;
}
