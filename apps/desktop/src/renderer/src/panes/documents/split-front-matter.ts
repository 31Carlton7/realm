/* Kept apart from markdown-model.ts, which builds the Tiptap schema: the viewer reads front-matter at
 * boot, and importing this helper from there pulled Tiptap, ProseMirror and markdown-it into the boot chunk. */

/**
 * YAML front-matter, split off before tokenizing.
 *
 * markdown-it does not know front-matter: it reads the opening `---` as a thematic break and, worse,
 * can read `marp: true\n---` as a setext heading. Round-tripping that would corrupt exactly the block
 * `refineDocumentKind` uses to tell a slide deck from a document (see contracts/documents.ts).
 */
export function splitFrontMatter(src: string): { frontMatter: string; body: string } {
  const m = /^(---\r?\n[\s\S]*?\r?\n---)(\r?\n|$)/.exec(src);
  if (!m) return { frontMatter: "", body: src };
  return { frontMatter: m[1] ?? "", body: src.slice(m[0].length) };
}
