/** A verdict an author puts on its own first line. The card shows it ahead of the takeaway. */
export const REPORT_VERDICT = /^\*\*(Passed|Done|[1-9][0-9]* to fix)\*\*[ \t]*\r?\n+/;
/** The label at a line's start or straight after a sentence: "I read it all. Short answer: no." */
const SHORT_ANSWER = /(?:^|(?<=[.!?][ \t]))[ \t>#*_]*short answer(?![a-z])[*_]*[ \t]*[:.-]?[ \t]*[*_]*[ \t]*/im;

function firstSentence(text: string): string | null {
  let inCode = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) { inCode = !inCode; continue; }
    if (inCode || !line || line.startsWith("#") || /^([-*_])\1{2,}$/.test(line)) continue;
    const plain = line.replace(/^(?:>\s*)+/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "");
    if (!plain) continue;
    // A sentence may end inside its own emphasis: "**One missing check.** The rest passed."
    return /^.*?[.!?][*_]*(?=\s|$)/.exec(plain)?.[0] ?? plain;
  }
  return null;
}

/** One plain sentence with a sub-agent's result. Delegated agents are asked to open with it; a report
 *  from before that ask gives the sentence after its "Short answer" label, else its first sentence.
 *  The server reads it from the whole report, and the card from the stored summary of a group saved
 *  before the server sent one. */
export function reportTakeaway(text: string): string | null {
  const body = text.replace(REPORT_VERDICT, "");
  const label = SHORT_ANSWER.exec(body);
  return (label && firstSentence(body.slice(label.index + label[0].length))) || firstSentence(body);
}
