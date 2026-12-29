import type { DesignChange } from "./use-design-mode";

/** A page whose source is on this machine, so an edit to it can be saved: localhost and its kin. */
export function isLocalPage(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    if (protocol === "file:") return true;
    return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "0.0.0.0" || hostname === "[::1]";
  } catch {
    return false;
  }
}

type RequestElement = { chip: string; changes: DesignChange[]; comments?: string[] };

const requestLines = ({ changes, comments = [] }: RequestElement) => [...changes.map((c) => `- ${c.label}: ${c.from} → ${c.to}`), ...comments.map((c) => `- Comment: ${c}`)];

/** The edits and comments as one change request: what a local page's Send to prompter writes, and what
 *  Apply sends the agent. One element's reads as it always has; several are each headed by the chip
 *  (or, for Apply, the name) that carries the element, in the order given. */
export function changeRequest(elements: RequestElement[]): string {
  if (elements.length === 1) return ["Make these design changes to it in the source:", ...requestLines(elements[0]!)].join("\n");
  return ["Make these design changes to them in the source:", ...elements.flatMap((e) => [`${e.chip}:`, ...requestLines(e)])].join("\n");
}

/** "6 edits and 1 comment", "1 edit", "2 comments". */
export function changesCount(edits: number, comments: number): string {
  const part = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (comments === 0) return part(edits, "edit");
  if (edits === 0) return part(comments, "comment");
  return `${part(edits, "edit")} and ${part(comments, "comment")}`;
}

/** "to Hero.tsx", "to Hero.tsx and Features.tsx", "to 3 files", or nothing when no file is known. */
export function filesPhrase(files: (string | null)[]): string {
  const known = [...new Set(files.filter((f): f is string => f !== null))];
  if (known.length === 0) return "";
  if (known.length <= 2) return `to ${known.join(" and ")}`;
  return `to ${known.length} files`;
}

/** The inspector's edits as CSS, for Copy changes on a site Realm cannot save to. */
export function changesCss(selector: string, changes: DesignChange[]): string {
  const lines = changes.flatMap((c) => c.edits.map((e) => (e.prop === "text" ? `  /* text: ${JSON.stringify(e.value)} */` : `  ${e.prop}: ${e.value};`)));
  return `${selector} {\n${lines.join("\n")}\n}`;
}
