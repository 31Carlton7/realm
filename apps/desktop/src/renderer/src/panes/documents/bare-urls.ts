import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseNode } from "@tiptap/pm/model";

/**
 * Makes a bare URL (`https://example.com`) a link on screen without making it a link in the document.
 *
 * A link mark would serialize back as `[url](url)` or `<url>`, rewriting a file the reader never
 * touched. A decoration only draws: the anchor is the same element a `[text](url)` link renders, so
 * TipTap's click handler and the middle-click handler in RichTextEditor open it by the same path, and
 * the saved Markdown is the bytes that were loaded.
 */

const BARE_URL = /https?:\/\/[^\s<>]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~\]]$/;

/** The URL a match really is: the sentence's own punctuation and an unmatched `)` are not part of it. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    if (TRAILING_PUNCTUATION.test(url)) { url = url.slice(0, -1); continue; }
    if (url.endsWith(")") && count(url, ")") > count(url, "(")) { url = url.slice(0, -1); continue; }
    return url;
  }
}

const count = (text: string, char: string) => text.split(char).length - 1;

function decorate(doc: ProseNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos, parent) => {
    if (!node.isText || !node.text || parent?.type.spec.code) return;
    if (node.marks.some((mark) => mark.type.name === "link" || mark.type.name === "code")) return;
    for (const match of node.text.matchAll(BARE_URL)) {
      const url = trimUrl(match[0]);
      if (url.length <= "https://".length) continue;
      const from = pos + match.index;
      decorations.push(Decoration.inline(from, from + url.length, {
        nodeName: "a", href: url, target: "_blank", rel: "noopener noreferrer nofollow", class: "documents-bare-url",
      }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

const key = new PluginKey<DecorationSet>("bareUrls");

export const BareUrls = Extension.create({
  name: "bareUrls",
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
