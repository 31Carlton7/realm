/**
 * A PDF page's text as the viewer's find and an agent's `docs_mark` both read it, so a quote the
 * server accepts is one the viewer can place. The page is its runs end to end, a space where a line
 * ends; case, runs of spaces, ligatures and soft hyphens are folded away, and a word hyphenated
 * across a line end reads joined ("light-" then "house" is "lighthouse").
 */
export type FindRun = { str: string; eol: boolean };

const HYPHENS = /[-\u2010\u2011]/;
const fold = (s: string): string => s.normalize("NFKC").toLowerCase();

/** The folded page, and for each of its characters the run and offset it came from: null for a space
 *  put in where a line ended. */
export function findText(runs: readonly FindRun[]): { text: string; from: ({ run: number; at: number } | null)[] } {
  let text = "";
  const from: ({ run: number; at: number } | null)[] = [];
  runs.forEach((r, run) => {
    for (let at = 0; at < r.str.length; at++) {
      const raw = r.str[at]!;
      if (raw === "\u00ad") continue;
      const ch = /\s/.test(raw) ? " " : raw;
      if (ch === " " && text.endsWith(" ")) continue;
      // A character at a time: a folded character can be longer than the one it came from.
      for (const c of fold(ch)) { text += c; from.push({ run, at }); }
    }
    if (!r.eol) return;
    if (HYPHENS.test(text.at(-1) ?? "") && /\p{L}/u.test(text.at(-2) ?? "")) { text = text.slice(0, -1); from.pop(); }
    else if (!text.endsWith(" ")) { text += " "; from.push(null); }
  });
  return { text, from };
}

/** A query folded the same way; "light- house", as a line break copies, is "lighthouse". */
export function foldFindQuery(query: string): string {
  return fold(query.replace(/\u00ad/g, "").replace(/(\p{L})[-\u2010\u2011]\s+(?=\p{L})/gu, "$1").trim().replace(/\s+/g, " "));
}
