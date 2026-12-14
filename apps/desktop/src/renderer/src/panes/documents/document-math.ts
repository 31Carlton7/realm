import { Node as TiptapNode, type NodeViewRenderer } from "@tiptap/core";
import type { MarkdownIt } from "markdown-it";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import { BLOCK_BRACKET, BLOCK_DOLLAR, INLINE_DOLLAR, INLINE_PAREN } from "../session/rich/math-syntax";
import { renderTex } from "../session/rich/math";
import { loadRichLibs } from "../session/rich/rich-libs";

/**
 * TeX in a Markdown document, read with the transcript's delimiters (`math-syntax.ts`) and drawn with
 * its KaTeX, so a formula looks the same in a message and in the file the agent wrote it into.
 *
 * A formula is an atom that keeps the exact text it was written as. The rich view draws the KaTeX;
 * the serializer writes `source` back untouched, so a paragraph edited around a formula, or a table
 * holding one, saves the formula byte for byte.
 */

/** The markdown-it rules: `$…$` and `\(…\)` inline, `$$…$$` and `\[…\]` as a block of their own. */
export function mathPlugin(md: MarkdownIt): void {
  // Before `escape`, which would otherwise take the `\(` of an inline formula. An escaped `\$` fails
  // both patterns here and is left to `escape`, so it stays a dollar sign.
  md.inline.ruler.before("escape", "math_inline", (state, silent) => {
    const ch = state.src.charCodeAt(state.pos);
    if (ch !== 0x24 && ch !== 0x5c) return false;
    const rest = state.src.slice(state.pos);
    const m = INLINE_DOLLAR.exec(rest) ?? INLINE_PAREN.exec(rest);
    if (!m) return false;
    if (!silent) {
      const token = state.push("math_inline", "", 0);
      token.content = m[1]!.trim();
      token.markup = m[0];
    }
    state.pos += m[0].length;
    return true;
  });

  md.block.ruler.before("paragraph", "math_block", (state, startLine, endLine, silent) => {
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
    const line = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]).trimEnd();
    const first = line(startLine);
    const closer = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\]" : null;
    if (!closer) return false;
    let text = first;
    for (let n = startLine; n < endLine; n++) {
      if (n > startLine) text += `\n${line(n)}`;
      if (!(n === startLine ? text.slice(2) : line(n)).includes(closer)) continue;
      // The first line that closes decides: a formula cannot run past its own closing delimiter.
      const m = (closer === "$$" ? BLOCK_DOLLAR : BLOCK_BRACKET).exec(text);
      if (!m || m[0].length !== text.length) return false;
      if (silent) return true;
      const token = state.push("math_block", "", 0);
      token.block = true;
      token.content = m[1]!.trim();
      token.markup = text;
      token.map = [startLine, n + 1];
      state.line = n + 1;
      return true;
    }
    return false;
  }, { alt: ["paragraph", "blockquote", "list"] });
}

function mathView(display: boolean): NodeViewRenderer {
  return ({ node }) => {
    const { tex, source } = node.attrs as { tex: string; source: string };
    const dom = document.createElement(display ? "div" : "span");
    const draw = () => {
      const html = renderTex(tex, display);
      dom.className = display ? "math-display" : "math-inline";
      if (html) dom.innerHTML = html;
      else {
        dom.textContent = source;
        dom.classList.add(html === null ? "math-raw" : "math-pending");
        if (html === null) dom.title = "This expression did not parse as TeX";
      }
      return html;
    };
    if (draw() === undefined) loadRichLibs().then(draw, () => {});
    return { dom };
  };
}

const mathAttributes = () => ({
  tex: { default: "", parseHTML: (el: HTMLElement) => el.dataset["tex"] ?? "", rendered: false },
  source: { default: "", parseHTML: (el: HTMLElement) => el.dataset["math"] ?? el.textContent ?? "", rendered: false },
});

export const MathInline = TiptapNode.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: mathAttributes,
  parseHTML: () => [{ tag: "span[data-math]" }],
  renderHTML: ({ node }) => ["span", { "data-math": node.attrs.source, "data-tex": node.attrs.tex }, node.attrs.source as string],
  addNodeView: () => mathView(false),
});

export const MathBlock = TiptapNode.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: mathAttributes,
  parseHTML: () => [{ tag: "div[data-math]" }],
  renderHTML: ({ node }) => ["div", { "data-math": node.attrs.source, "data-tex": node.attrs.tex }, node.attrs.source as string],
  addNodeView: () => mathView(true),
});

/**
 * Plain text as markdown, with a backslash before any `$` that would otherwise open a formula once
 * the file is read back — the text a reader saw as dollar signs stays dollar signs. A price ("$5 and
 * $10") opens nothing and is written as it was.
 */
export function writeDollarSafeText(state: MarkdownSerializerState, text: string): void {
  let from = 0;
  for (let i = text.indexOf("$"); i !== -1; i = text.indexOf("$", i + 1)) {
    if (text[i + 1] !== "$" && !INLINE_DOLLAR.test(text.slice(i))) continue;
    if (i > from) state.text(text.slice(from, i));
    state.write("\\$");
    from = i + 1;
  }
  if (from < text.length) state.text(text.slice(from));
}
