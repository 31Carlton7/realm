import type { LibraryListing } from "@realm/contracts";

export type LibraryGroup = { library: LibraryListing; components: LibraryListing["components"] };

export const PLACE_NAMES: Record<LibraryListing["place"], string> = { board: "This board", imported: "Your libraries", realm: "Realm" };

const PLACE_ORDER: LibraryListing["place"][] = ["board", "imported", "realm"];

/**
 * The libraries whose components match every word typed, each library with only the components that
 * do, the board's own first, then the person's, then Realm's. A word matches a component's name, its
 * library's name, or one of its axes' values.
 */
export function searchLibraries(libraries: readonly LibraryListing[], query: string): LibraryGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: LibraryGroup[] = [];
  const ordered = [...libraries].sort((a, b) => PLACE_ORDER.indexOf(a.place) - PLACE_ORDER.indexOf(b.place));
  for (const library of ordered) {
    const components = library.components.filter((c) => {
      const said = [c.name, library.name, ...Object.values(c.properties).flat()].join(" ").toLowerCase();
      return words.every((w) => said.includes(w));
    });
    if (components.length) out.push({ library, components });
  }
  return out;
}

/** Where a component's cell lies on its library's sheet, as a tile's background: in percent, so any tile size takes it. */
export function cellBackground(index: number, columns: number, count: number): { size: string; position: string } {
  const rows = Math.max(1, Math.ceil(count / columns));
  const col = index % columns, row = Math.floor(index / columns);
  const at = (i: number, n: number) => (n > 1 ? (i / (n - 1)) * 100 : 0);
  return { size: `${columns * 100}% ${rows * 100}%`, position: `${at(col, columns)}% ${at(row, rows)}%` };
}

export type Instance = { component: string; variant: Record<string, string>; props: Record<string, string> };

/** The component instance a selector names in a screen's source, or null when it names none or no instance. */
export function instanceAt(html: string, selector: string): Instance | null {
  let el: Element | null = null;
  try { el = new DOMParser().parseFromString(html, "text/html").querySelector(selector); } catch { return null; }
  const component = el?.getAttribute("data-rc")?.trim();
  if (!el || !component) return null;
  const variant: Record<string, string> = {};
  for (const pair of (el.getAttribute("data-variant") ?? "").split(",")) {
    const at = pair.indexOf("=");
    if (at > 0) variant[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  const props: Record<string, string> = {};
  for (const a of el.attributes) if (a.name.startsWith("data-prop-")) props[a.name.slice("data-prop-".length)] = a.value;
  return { component, variant, props };
}
