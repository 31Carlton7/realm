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

/** The inspector's edits as the change request a local page's Send to prompter writes. */
export function changeRequest(changes: DesignChange[]): string {
  return ["Make these design changes to it in the source:", ...changes.map((c) => `- ${c.label}: ${c.from} → ${c.to}`)].join("\n");
}

/** The inspector's edits as CSS, for Copy changes on a site Realm cannot save to. */
export function changesCss(selector: string, changes: DesignChange[]): string {
  const lines = changes.flatMap((c) => c.edits.map((e) => (e.prop === "text" ? `  /* text: ${JSON.stringify(e.value)} */` : `  ${e.prop}: ${e.value};`)));
  return `${selector} {\n${lines.join("\n")}\n}`;
}
