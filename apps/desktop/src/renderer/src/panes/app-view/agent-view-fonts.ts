import type { AgentViewFont } from "@realm/contracts";

/**
 * The faces a view's frame is handed so its words are in the window's own type. The frame is on an
 * origin of its own with no font it may load (its policy has no 'self' and the files are inside the
 * app), so it gets the bytes and makes `FontFace`s of them, which fetch nothing.
 *
 * Inter and JetBrains Mono, the faces the stylesheet loads (`styles/base.css`), and any family the
 * person downloaded and chose for the interface or for code (`state/font-sources.ts` publishes those
 * as data URLs). A face installed on the Mac needs nothing: the frame can see it already.
 */

const fromDataUrl = (url: string): ArrayBuffer => {
  const bin = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
};

let bundled: Promise<AgentViewFont[]> | null = null;
const bundledFonts = () => (bundled ??= Promise.all([
  import("../../assets/fonts/InterVariable.woff2?inline"),
  import("../../assets/fonts/JetBrainsMono-Regular.woff2?inline"),
]).then(([inter, mono]) => [
  { family: "Inter", weight: "100 900", style: "normal" as const, data: fromDataUrl(inter.default) },
  { family: "JetBrains Mono", weight: "400", style: "normal" as const, data: fromDataUrl(mono.default) },
], (e: unknown) => { bundled = null; throw e; }));

/** The downloaded families' rules, as `publishFontFaces` writes them. */
const INSTALLED = /@font-face\{font-family:"([^"]+)";font-weight:(\d+);[^}]*?src:url\((data:[^)]+)\)/g;

/** The two stacks a view is set in, and the downloaded faces' rules: what decides the fonts it needs. */
export function agentViewFontsKey(doc: Document = document): string {
  const style = doc.defaultView?.getComputedStyle(doc.documentElement);
  const installed = doc.getElementById("realm-installed-fonts")?.textContent ?? "";
  return `${style?.getPropertyValue("--font-ui").trim() ?? ""}|${style?.getPropertyValue("--font-mono").trim() ?? ""}|${installed.length}`;
}

/** The faces for a view drawn in `doc` as it stands: the bundled two, and a downloaded family its
 *  interface or code stack names. */
export async function agentViewFonts(doc: Document = document): Promise<AgentViewFont[]> {
  const style = doc.defaultView?.getComputedStyle(doc.documentElement);
  const stacks = `${style?.getPropertyValue("--font-ui") ?? ""} ${style?.getPropertyValue("--font-mono") ?? ""}`;
  const installed = doc.getElementById("realm-installed-fonts")?.textContent ?? "";
  const chosen: AgentViewFont[] = [];
  for (const [, family, weight, url] of installed.matchAll(INSTALLED)) {
    if (stacks.includes(`"${family}"`)) chosen.push({ family: family!, weight: weight!, style: "normal", data: fromDataUrl(url!) });
  }
  return [...(await bundledFonts().catch(() => [])), ...chosen];
}
