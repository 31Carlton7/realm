import { homedir } from "node:os";
import { resolve } from "node:path";
import { expandHome, parsePrRef, reportTakeaway as takeawaySentence, type PrRef } from "@realm/contracts";
import { clip } from "../mcp/tool-result";
import { namedPaths } from "../sessions/turn-deliverables";

const TAKEAWAY_MAX = 300;
const PR_LINK = /https?:\/\/(?:www\.)?github\.com\/[^\s/()[\]<>]+\/[^\s/()[\]<>]+\/pull\/\d+/i;

/** The agent's own words inside a stored report section, without the fence Realm wraps them in for
 *  the lead. Null when the section holds no fenced output. */
export function reportText(section: string): string | null {
  return /^<<<(agent-output-[0-9a-f]+)\r?\n([\s\S]*?)\r?\n\1>>>$/m.exec(section)?.[2] ?? null;
}

/** The report's takeaway sentence, clipped to what the card has room for. */
export function reportTakeaway(text: string): string | null {
  const sentence = takeawaySentence(text);
  return sentence && clip(sentence, TAKEAWAY_MAX);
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
