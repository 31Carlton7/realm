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

const requestLines = (changes: DesignChange[]) => changes.map((c) => `- ${c.label}: ${c.from} → ${c.to}`);

/** The edits as the change request a local page's Send to prompter writes. One element's reads as it
 *  always has; several are each headed by the chip that carries the element, in the order given. */
export function changeRequest(elements: { chip: string; changes: DesignChange[] }[]): string {
  if (elements.length === 1) return ["Make these design changes to it in the source:", ...requestLines(elements[0]!.changes)].join("\n");
  return ["Make these design changes to them in the source:", ...elements.flatMap((e) => [`${e.chip}:`, ...requestLines(e.changes)])].join("\n");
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
