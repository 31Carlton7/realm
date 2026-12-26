/**
 * A zero-width joiner between two emoji, as in 👩🏽‍💻 or 🏳️‍🌈: the one format character (`\p{Cf}`)
 * ordinary text needs. It joins glyphs and has no direction, so it cannot make text read differently
 * from what it is. A regex source, for patterns that build on it.
 */
export const EMOJI_JOINER = String.raw`(?<=\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?)\u{200D}(?=\p{Extended_Pictographic})`;

/**
 * The characters that let text shown to the person read differently from what it is: every format
 * character but the emoji joiner, and the line and paragraph separators. The bidi controls (U+202A–E,
 * U+2066–9) reorder what is shown; the zero-width characters, the soft hyphen and the tag characters
 * (U+E0000–7F) hide text in it; U+2028 and U+2029 make one value look like several lines. The tags
 * also spell England's, Scotland's and Wales's flags, which go with them: they are the usual way to
 * smuggle invisible words to a model.
 */
const HIDDEN = new RegExp(String.raw`(${EMOJI_JOINER})|[\p{Cf}\p{Zl}\p{Zp}]`, "gu");

/** The first hidden character in `text` as "U+202E", or null when there is none. */
export function findHiddenChar(text: string): string | null {
  for (const m of text.matchAll(HIDDEN)) {
    if (m[1] !== undefined) continue;
    return `U+${m[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return null;
}

/**
 * `text` with its hidden characters removed. Only for words a card quotes to DESCRIBE what an action
 * reaches by other means (a page's label for an element the click finds by ref), where nobody can
 * send the words again without them. A value the call acts on is refused instead (`findHiddenChar`):
 * a cleaned card over a raw value is the spoof itself.
 */
export function withoutHiddenChars(text: string): string {
  return text.replace(HIDDEN, (m, joiner: string | undefined) => (joiner !== undefined ? m : ""));
}
