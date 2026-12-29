import { StreamLanguage, type StreamParser } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

type State<S> = { inner: S; math: boolean };

/**
 * The LaTeX source's colours, as the approved mockup draws them: a command in the keyword colour, the
 * argument of \label, \cite, \begin and the like in the type colour, braces in the meta colour, and
 * everything between `$`, `\(`, `\[` and their ends in the number colour, delimiters included.
 *
 * CodeMirror's `stex` mode does the parsing. It names a math delimiter "keyword" and nothing else
 * outside math, so this wrapper counts those to know when it is inside math, where `stex` would
 * colour each letter, `_` and `^` apart. A blank line ends math, as it does for TeX and for `stex`.
 */
export function latexLanguage<S>(stex: StreamParser<S>): StreamLanguage<State<S>> {
  return StreamLanguage.define<State<S>>({
    name: "latex",
    startState: (indent) => ({ inner: stex.startState!(indent), math: false }),
    copyState: (s) => ({ inner: stex.copyState!(s.inner), math: s.math }),
    blankLine: (s, indent) => { stex.blankLine?.(s.inner, indent); s.math = false; },
    token: (stream, s) => {
      const style = stex.token(stream, s.inner);
      if (style === "keyword") { s.math = !s.math; return "latexMath"; }
      if (style === "comment") return style;
      if (s.math) return "latexMath";
      if (style === "tag") return "latexCommand";
      if (style === "bracket") return "latexBrace";
      // `stex` also calls a bare number "atom"; only an argument's name takes the argument's colour.
      if (style === "atom") return /^\d/.test(stream.current()) ? null : "latexArg";
      return style;
    },
    languageData: stex.languageData,
    tokenTable: { latexCommand: t.keyword, latexArg: t.typeName, latexMath: t.number, latexBrace: t.meta },
  });
}
