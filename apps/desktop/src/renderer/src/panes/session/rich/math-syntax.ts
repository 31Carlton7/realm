import type { MarkedExtension, TokenizerExtension, Tokens } from "marked";

/** The TeX delimiters `math.ts` reads, apart from how a formula is drawn, so the PDF export in main
 *  reads a document's formulas exactly as the app does and typesets them with its own KaTeX. */

/* `$…$` guards, in the order they matter:
 *  - no whitespace just inside either delimiter, so "costs $5, sells for $9" is not one expression
 *    spanning the comma;
 *  - the closer is not followed by a digit, so "$5 and $10" does not read as `5 and ` in math;
 *  - the opener is not itself escaped (`\$`) or doubled (`$$`, which is the display tokenizer's).
 *  A `$` that fails any of them is left as the literal character it almost always is. */
export const INLINE_DOLLAR = /^\$(?![\s$])((?:\\[\s\S]|[^$\\])+?)(?<![\s\\])\$(?!\d)/;
export const INLINE_PAREN = /^\\\(([\s\S]+?)\\\)/;
export const BLOCK_DOLLAR = /^\$\$((?:[^$]|\$(?!\$))+?)\$\$(?:\n+|$)/;
export const BLOCK_BRACKET = /^\\\[([\s\S]+?)\\\](?:\n+|$)/;
/** The display environments read with no delimiters round them; each is closed by its own name. */
const ENVIRONMENT = String.raw`\\begin\{((?:align|equation|gather|multline)\*?)\}`;
export const ENVIRONMENT_OPEN = new RegExp(`^${ENVIRONMENT}`);
const BLOCK_ENVIRONMENT = new RegExp(String.raw`^ {0,3}(${ENVIRONMENT}[\s\S]*?\\end\{\2\})[ \t]*(?:\n+|$)`);
const BLOCK_START = new RegExp(String.raw`\n {0,3}(?:\$\$|\\\[|${ENVIRONMENT})`);
/** GitHub's display-math fence. ```latex and ```tex stay code: they are a document's source. */
const MATH_FENCE = /^ {0,3}(`{3,}|~{3,})math[ \t]*\n([\s\S]*?)\n {0,3}\1[ \t]*(?:\n+|$)/;
/** `$$…$$` and `\[…\]` inside a sentence, or opening a line with text after it: still display math.
 *  The `$$` pair closes on its own line and takes the `$…$` guards, so the shell's `$$` (its process
 *  id) in "kill $$ or wait $$" is left alone. */
const INLINE_DISPLAY_DOLLAR = /^\$\$(?!\s)((?:[^$\n]|\$(?!\$))+?)(?<!\s)\$\$(?!\d)/;
const INLINE_DISPLAY_BRACKET = /^\\\[([\s\S]+?)\\\]/;
/** In a sentence `\[1\]` and `\[sic\]` are escaped brackets, so `\[…\]` there is math only when its
 *  body reads as TeX: a command, a sub- or superscript, an equals sign or a brace. */
const TEX_SIGNAL = /\\[A-Za-z]|[\^_={}]/;

/** KaTeX has no `multline`; `gather` sets the same lines, each centred. */
const environmentTex = (source: string): string => source.replace(/\{multline(\*?)\}/g, "{gather$1}");

/** A formula as the tokenizers found it: what KaTeX reads, and the text it was written as. */
export interface MathMatch { raw: string; tex: string; source: string; display: boolean }

export function matchBlockMath(src: string): MathMatch | undefined {
  const delimited = BLOCK_DOLLAR.exec(src) ?? BLOCK_BRACKET.exec(src);
  if (delimited) return { raw: delimited[0], tex: delimited[1]!.trim(), source: delimited[0].trim(), display: true };
  const env = BLOCK_ENVIRONMENT.exec(src);
  if (env) return { raw: env[0], tex: environmentTex(env[1]!), source: env[1]!, display: true };
  const fence = MATH_FENCE.exec(src);
  if (fence) return { raw: fence[0], tex: fence[2]!.trim(), source: fence[0].trim(), display: true };
  return undefined;
}

export function matchInlineMath(src: string): MathMatch | undefined {
  const display = INLINE_DISPLAY_DOLLAR.exec(src) ?? INLINE_DISPLAY_BRACKET.exec(src);
  if (display && (display[0].startsWith("$") || TEX_SIGNAL.test(display[1]!))) {
    return { raw: display[0], tex: display[1]!.trim(), source: display[0], display: true };
  }
  const m = INLINE_DOLLAR.exec(src) ?? INLINE_PAREN.exec(src);
  return m ? { raw: m[0], tex: m[1]!.trim(), source: m[0], display: false } : undefined;
}

const blockMath: TokenizerExtension = {
  name: "blockMath",
  level: "block",
  // Where a paragraph stops for a formula: only at the start of a line, so a `$$` or `\[` inside a
  // sentence stays in its paragraph for the inline tokenizer.
  start: (src: string) => {
    const m = BLOCK_START.exec(src);
    return m ? m.index + 1 : undefined;
  },
  tokenizer(src: string) {
    const m = matchBlockMath(src);
    return m && { type: "blockMath", ...m, text: m.tex };
  },
};

const inlineMath: TokenizerExtension = {
  name: "inlineMath",
  level: "inline",
  start: (src: string) => {
    const m = /\$|\\[([]/.exec(src);
    return m ? m.index : undefined;
  },
  tokenizer(src: string) {
    const m = matchInlineMath(src);
    if (m) return { type: "inlineMath", ...m, text: m.tex };
    // A `$$` that does not close on its line is two dollar signs; its second must not open a `$…$`.
    if (src.startsWith("$$")) return { type: "text", raw: "$$", text: "$$" };
    return undefined;
  },
};

/** Draws one formula: its TeX, whether it is set as display, and the text it was written as. */
export type DrawMath = (tex: string, display: boolean, source: string) => string;

/** The two tokenizers, each drawing its formula with `render`: the transcript's KaTeX once loaded, or
 *  main's KaTeX for a PDF. */
export function mathSyntax(render: DrawMath): MarkedExtension {
  const draw = (token: Tokens.Generic) => render(String(token["tex"]), Boolean(token["display"]), String(token["source"]));
  return {
    extensions: [
      { ...blockMath, renderer: draw },
      { ...inlineMath, renderer: draw },
    ],
  };
}
