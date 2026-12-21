import type { MarkedExtension } from "marked";
import { katexIfLoaded } from "./rich-libs";
import { mathSyntax, type DrawMath } from "./math-syntax";

/** TeX in assistant prose, rendered by KaTeX (Plan 24 W1).
 *
 *  This is not a coding-agent nicety — it is the school spaces: a lecture answered in the transcript,
 *  a derivation walked through step by step, a study guide's formula quoted back. Left as text,
 *  `\int_0^1 x^2\,dx` is something the reader has to decode; set properly it is something they can
 *  read at a glance.
 *
 *  Four delimiter pairs, because agents write all four: `$…$` and `\(…\)` inline, `$$…$$` and
 *  `\[…\]` display. The `$` pair is the dangerous one — prose is full of prices and shell is full of
 *  variables — so it is the only one with guards (below), and nothing inside a code span or fence
 *  ever reaches here: marked's own codespan/fence tokenizers consume those first.
 */

/** KaTeX's own markup for one expression, or null when it will not parse.
 *
 *  A failed parse falls back to the raw TeX rather than KaTeX's red error markup: the agent wrote
 *  something, and showing what it wrote is more useful than a red `ParseError` the reader cannot
 *  act on. Undefined while KaTeX itself is still loading (`rich-libs.ts`). */
export function renderTex(tex: string, display: boolean): string | null | undefined {
  const katex = katexIfLoaded();
  if (!katex) return undefined;
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: true,
      // `strict: "ignore"` accepts the LaTeX-isms KaTeX merely warns about (unicode text in math,
      // `\newline`), which agents emit constantly and which render fine.
      strict: "ignore",
      // `trust: false` is the default and stays: it disables \href, \url and \includegraphics, so a
      // formula cannot smuggle a link or a remote fetch into the transcript.
      trust: false,
      output: "htmlAndMathml",
    });
  } catch {
    return null;
  }
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What a formula renders as: KaTeX's markup, or the source as written in a marked-up span if it
 *  would not parse. Display math gets its own row, a block-level span so it can also sit inside the
 *  paragraph it was written in; inline math flows with the sentence. */
const render: DrawMath = (tex, display, source) => {
  const html = renderTex(tex, display);
  // KaTeX still loading: the source, in the formula's place, until the re-render that typesets it.
  if (html === undefined) return `<span class="math-pending">${escapeHtml(source)}</span>`;
  if (html === null) return `<span class="math-raw" title="This expression did not parse as TeX">${escapeHtml(source)}</span>`;
  return display ? `<span class="math-display">${html}</span>` : html;
};

export const mathExtension: MarkedExtension = mathSyntax(render);
