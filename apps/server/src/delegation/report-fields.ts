import { homedir } from "node:os";
import { resolve } from "node:path";
import { expandHome, parsePrRef, type PrRef } from "@realm/contracts";
import { clip } from "../mcp/tool-result";
import { namedPaths } from "../sessions/turn-deliverables";

/** A verdict an author puts on its own first line. The card shows it ahead of the takeaway. */
export const REPORT_VERDICT = /^\*\*(Passed|Done|[1-9][0-9]* to fix)\*\*[ \t]*\r?\n+/;
const TAKEAWAY_MAX = 300;
const SHORT_ANSWER = /^[ \t>#*_]*short answer[*_]*[ \t]*[:.-]?[ \t]*[*_]*[ \t]*/im;
const PR_LINK = /https?:\/\/(?:www\.)?github\.com\/[^\s/()[\]<>]+\/[^\s/()[\]<>]+\/pull\/\d+/i;

/** The agent's own words inside a stored report section, without the fence Realm wraps them in for
 *  the lead. Null when the section holds no fenced output. */
export function reportText(section: string): string | null {
  return /^<<<(agent-output-[0-9a-f]+)\r?\n([\s\S]*?)\r?\n\1>>>$/m.exec(section)?.[2] ?? null;
}

function firstSentence(text: string): string | null {
  let inCode = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```")) { inCode = !inCode; continue; }
    if (inCode || !line || line.startsWith("#") || /^([-*_])\1{2,}$/.test(line)) continue;
    const plain = line.replace(/^(?:>\s*)+/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "");
    if (!plain) continue;
    const sentence = /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
    return clip(sentence, TAKEAWAY_MAX);
  }
  return null;
}

/** One plain sentence with the result. Delegated agents are asked to open with it; a report from
 *  before that ask gives the sentence after its "Short answer" label, else its first sentence. */
export function reportTakeaway(text: string): string | null {
  const body = text.replace(REPORT_VERDICT, "");
  const label = SHORT_ANSWER.exec(body);
  return (label && firstSentence(body.slice(label.index + label[0].length))) || firstSentence(body);
}

/** The files a report names in its realm-file block, resolved against the agent's working folder. */
export function reportFiles(text: string, cwd: string | null): string[] {
  const home = homedir();
  const paths = namedPaths(text).map((path) => {
    const expanded = expandHome(path, home);
    return cwd ? resolve(cwd, expanded) : expanded;
  });
  return [...new Set(paths)];
}

/** The first pull request a report links to. */
export function reportPr(text: string): PrRef | null {
  const link = PR_LINK.exec(text);
  return link ? parsePrRef(link[0]) : null;
}
