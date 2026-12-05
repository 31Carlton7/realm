/** Sounds said while thinking. Matched as whole words only, so "uh-huh", "Erlang" and "umbrella" stay. */
const FILLERS = new Set(["um", "umm", "uhm", "uh", "uhh", "ah", "ahh", "er", "err", "erm"]);

/** Words a sentence can rightly say twice in a row: "I know that that works", "what it is is…". */
const REAL_REPEATS = new Set(["that", "had", "is", "do", "no", "very", "bye", "ha"]);

/** A word: letters and digits, with apostrophes, hyphens, dots and underscores held inside it, so
 *  "uh-huh", "I'm" and "clean.ts" are one word each. */
const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}'’_.-]*[\p{L}\p{N}])?/gu;

const SENTENCE_END = /[.?!]/;
const CLAUSE_EDGE = /[.?!,;:]/;

type Text = { words: string[]; gaps: string[] };

/** `gaps[i]` is what comes before `words[i]`; the last gap is what follows the last word. */
function split(text: string): Text {
  const words: string[] = [], gaps: string[] = [];
  let at = 0;
  for (const m of text.matchAll(WORD)) {
    gaps.push(text.slice(at, m.index));
    words.push(m[0]);
    at = m.index + m[0].length;
  }
  gaps.push(text.slice(at));
  return { words, gaps };
}

function opensSentence(t: Text, i: number): boolean {
  return i === 0 || SENTENCE_END.test(t.gaps[i]!);
}

/** Take out words `i` to `i + n - 1`, joining the gaps either side into one. The recogniser sets a
 *  filler off with commas, so those go with it ("and, uh, update" is "and update"); a sentence's
 *  end stays, and so does a line break. */
function cut(t: Text, i: number, n: number) {
  const before = t.gaps[i]!.replace(/,\s*$/, " "), after = t.gaps[i + n]!.replace(/^\s*,/, "");
  const capital = /^\p{Lu}/u.test(t.words[i]!) && opensSentence(t, i);
  let gap: string;
  if (SENTENCE_END.test(after)) gap = before.trimEnd() + after.trimStart();
  else if (after.includes("\n")) gap = after;
  else gap = before.trimEnd() + " ";
  t.words.splice(i, n);
  t.gaps.splice(i, n + 1, gap);
  // "Um, so we…" was a sentence that began with a capital; it still does.
  const next = t.words[i];
  if (capital && next) t.words[i] = next[0]!.toUpperCase() + next.slice(1);
}

function dropFillers(t: Text) {
  for (let i = 0; i < t.words.length;) {
    if (FILLERS.has(t.words[i]!.toLowerCase())) cut(t, i, 1);
    else i++;
  }
}

/** "you know" only where a clause starts or ends on both of its sides: "You know, it works" and "it
 *  works, you know." lose it; "you know what I mean" and "do you know?" keep it. */
function dropYouKnow(t: Text) {
  for (let i = 0; i + 1 < t.words.length;) {
    const said = t.words[i]!.toLowerCase() === "you" && t.words[i + 1]!.toLowerCase() === "know" && /^ +$/.test(t.gaps[i + 1]!);
    const edgeBefore = i === 0 || CLAUSE_EDGE.test(t.gaps[i]!);
    const edgeAfter = i + 2 === t.words.length || CLAUSE_EDGE.test(t.gaps[i + 2]!);
    if (said && edgeBefore && edgeAfter) cut(t, i, 2);
    else i++;
  }
}

/** "I I think" and "the, the test" say the word once. Never across a sentence, never a number. */
function dropStutters(t: Text) {
  for (let i = 1; i < t.words.length;) {
    const word = t.words[i]!.toLowerCase();
    const stutter = word === t.words[i - 1]!.toLowerCase() && /^,? +$/.test(t.gaps[i]!) && !REAL_REPEATS.has(word) && !/\p{N}/u.test(word);
    if (stutter) {
      t.words.splice(i, 1);
      t.gaps.splice(i, 1);
    } else i++;
  }
}

function join(t: Text): string {
  return t.words.reduce((out, w, i) => out + t.gaps[i] + w, "") + t.gaps[t.words.length];
}

/**
 * Dictated words, tidied: fillers out, stutters said once, the spacing fixed. Plain string work, so
 * it is instant and the words never leave the Mac. It only ever removes words; anything it is not
 * sure of stays as it was heard.
 */
export function cleanDictation(raw: string): string {
  const t = split(raw);
  dropFillers(t);
  dropYouKnow(t);
  dropStutters(t);
  if (!t.words.length) return "";
  return join(t)
    .replace(/[ \t]+/g, " ")
    .replace(/ +([,.;:?!])/g, "$1")
    .replace(/,(?=[,.;:?!])/g, "")
    .replace(/^[\s,;:]+/, "")
    .replace(/ *\n */g, "\n")
    .trim();
}
