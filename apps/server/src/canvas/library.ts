import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import {
  BoardSlugSchema, BoardTokensSchema, CardUseSchema, LibraryFileSchema, USER_IMPORT,
  type Board, type LibraryFile, type LibraryListing,
} from "@realm/contracts";
import type { z } from "zod";
import { userImportIds } from "./board-files";

/**
 * Component libraries a screen can use (`LibraryFileSchema` has the folder's shape). A library is found
 * by id in three places, and when two have the same id the first one wins:
 *
 *  1. the board's own `libraries/<id>/`, since that copy travels with the board, in git too, so the
 *     board draws the same on every Mac;
 *  2. the person's imports in Realm's home on this Mac (`<home>/libraries/<id>/`), so a library they
 *     brought in is never redrawn by a Realm update that ships one of the same id;
 *  3. the kits Realm ships (`apps/server/libraries/<id>/`).
 *
 * A library the board lists as `user-import`, or whose own library.json says so, is never read from
 * the board folder: it is licensed for this Mac only, and is looked for among the imports instead.
 */

export type LibraryRoots = {
  /** The board's folder, links resolved. */
  board: string;
  /** Ids the board's board.json lists as `user-import`; null when board.json could not be read, so none is read from the board. */
  userImport: ReadonlySet<string> | null;
  /** `<home>/libraries`, the person's imports. */
  imported: string | null;
  /** The kits Realm ships. */
  shipped: string | null;
};

export type FoundLibrary = { id: string; place: LibraryListing["place"]; dir: string; file: LibraryFile };

/** Where the person's imported libraries are kept in Realm's home. Never inside a board. */
export const importedLibrariesDir = (home: string): string => join(home, "libraries");

/** The folder of kits Realm ships, beside the server package's package.json, in the workspace or the built app. */
export function shippedLibrariesDir(): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "package.json")) && existsSync(join(dir, "libraries"))) return join(dir, "libraries");
    dir = dirname(dir);
  }
  return null;
}

export const within = (root: string, path: string): boolean => path.startsWith(root + sep);

/** A file named relative to `root`, if it is one and it, and whatever it links to, stays inside. */
export async function insideFolder(root: string, rel: string): Promise<string | null> {
  if (!rel || rel.includes("\0") || isAbsolute(rel)) return null;
  const abs = resolve(root, rel);
  if (!within(root, abs)) return null;
  const real = await realpath(abs).catch(() => null);
  if (!real || !within(root, real)) return null;
  const st = await stat(real).catch(() => null);
  return st?.isFile() ? real : null;
}

/** The ids the board lists as licensed for this Mac only. */
export const userImportOf = (doc: Board | null): ReadonlySet<string> | null => (doc ? userImportIds(doc) : null);

/** A library by id, from the first place that has a readable one, or null. */
export async function findLibrary(id: string, roots: LibraryRoots): Promise<FoundLibrary | null> {
  if (!BoardSlugSchema.safeParse(id).success) return null;
  const boardAllowed = roots.userImport !== null && !roots.userImport.has(id);
  const places: [LibraryListing["place"], string | null][] = [
    ["board", boardAllowed ? join(roots.board, "libraries") : null],
    ["imported", roots.imported],
    ["realm", roots.shipped],
  ];
  for (const [place, parent] of places) {
    if (!parent) continue;
    const found = await readLibrary(parent, id);
    if (!found) continue;
    if (place === "board" && found.file.license.scope === USER_IMPORT) continue;
    return { id, place, ...found };
  }
  return null;
}

async function readLibrary(parent: string, id: string): Promise<{ dir: string; file: LibraryFile } | null> {
  const root = await realpath(parent).catch(() => null);
  if (!root) return null;
  const dir = await realpath(join(root, id)).catch(() => null);
  if (!dir || !within(root, dir)) return null;
  const json = await insideFolder(dir, "library.json");
  if (!json) return null;
  let raw: unknown;
  try { raw = JSON.parse(await readFile(json, "utf8")); } catch { return null; }
  const file = LibraryFileSchema.safeParse(raw);
  return file.success && file.data.id === id ? { dir, file: file.data } : null;
}

/** Every library this board can use, each id once, from the place that wins, with what it offers. */
export async function listLibraries(roots: LibraryRoots, listed: readonly string[] = []): Promise<{ libraries: LibraryListing[]; notices: string[] }> {
  const ids = new Set(listed);
  for (const parent of [roots.userImport ? join(roots.board, "libraries") : null, roots.imported, roots.shipped]) {
    if (!parent) continue;
    for (const name of await readdir(parent).catch(() => [] as string[])) ids.add(name);
  }
  const libraries: LibraryListing[] = [];
  const notices: string[] = [];
  for (const id of [...ids].sort()) {
    const lib = await findLibrary(id, roots);
    if (!lib) {
      if (listed.includes(id)) notices.push(`Library ${id} is named by the board but is not on this Mac.`);
      continue;
    }
    libraries.push({
      id, name: lib.file.name, place: lib.place, source: lib.file.source, license: lib.file.license,
      components: await Promise.all(lib.file.components.map(async (c) => ({
        name: c.name, properties: c.properties, ...figmaNameOf(c), texts: await slotTexts(lib.dir, c.variants), ...(c.slots && { slots: c.slots }),
      }))),
    });
  }
  return { libraries, notices };
}

/** The name Figma gives a component from Figma, as the import stamped it beside its node. */
function figmaNameOf(c: LibraryFile["components"][number]): { figmaName?: string } {
  const name = (c as { figma?: { name?: unknown } }).figma?.name;
  return typeof name === "string" && name ? { figmaName: name } : {};
}

/** The named slots a component's bodies hold words in, in the order first written, each with the words the component starts with. */
async function slotTexts(dir: string, variants: LibraryFile["components"][number]["variants"]): Promise<LibraryListing["components"][number]["texts"]> {
  const found = new Map<string, { words: string; when: Record<string, string>[] }>();
  for (const { file, props } of variants) {
    const abs = await insideFolder(dir, file);
    const slots = new Map<string, string>();
    wordSlots(parseFragment(abs ? await readFile(abs, "utf8").catch(() => "") : ""), slots);
    for (const [name, words] of slots) {
      const seen = found.get(name);
      if (seen) seen.when.push(props);
      else found.set(name, { words, when: [props] });
    }
  }
  return [...found].map(([name, { words, when }]) => ({ name, words, ...(when.length < variants.length ? { when } : {}) }));
}

function wordSlots(parent: DefaultTreeAdapterTypes.ParentNode, into: Map<string, string>): void {
  for (const node of parent.childNodes) {
    if (!("tagName" in node)) continue;
    const name = node.tagName === "slot" ? attribute(node, "name")?.toLowerCase() : undefined;
    const words = wordsOf(node);
    if (name && words && !into.has(name)) into.set(name, words);
    wordSlots(node, into);
  }
}

/** What an element says when it holds words alone, or null when it holds an element. */
export function wordsOf(el: DefaultTreeAdapterTypes.Element): string | null {
  let words = "";
  for (const c of el.childNodes) {
    if ("tagName" in c) return null;
    if (c.nodeName === "#text") words += (c as DefaultTreeAdapterTypes.TextNode).value;
  }
  return words.trim();
}

/* ── Instances in a card's HTML ────────────────────────────────────────────────────────────────── */

export const INSTANCE_ATTRIBUTE = "data-rc";
export const VARIANT_ATTRIBUTE = "data-variant";
export const PROP_PREFIX = "data-prop-";
/** On markup detached from a component: the library it was drawn with, whose stylesheet the page still needs. */
export const STYLES_ATTRIBUTE = "data-rc-styles";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
export type CardUse = z.infer<typeof CardUseSchema>;

/** `Style=Filled, Size=Large` as `{ Style: "Filled", Size: "Large" }`. */
export function parseVariant(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of text.split(",")) {
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    out[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return out;
}

export const attribute = (el: Element, name: string): string | undefined => el.attrs.find((a) => a.name === name && !a.prefix)?.value;

/**
 * The instances a document draws: elements with `data-rc`. With `nested` false, only those not inside
 * another one, which in turn holds the rest.
 */
export function instancesIn(root: ParentNode, nested = false): Element[] {
  const out: Element[] = [];
  const visit = (node: ParentNode) => {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      if (attribute(child, INSTANCE_ATTRIBUTE) !== undefined) {
        out.push(child);
        if (!nested) continue;
      }
      visit(child.tagName === "template" ? (child as DefaultTreeAdapterTypes.Template).content : child);
    }
  };
  visit(root);
  return out;
}

/** The libraries detached markup under `root` was drawn with (`STYLES_ATTRIBUTE`), once each. */
export function stylesIn(root: ParentNode): string[] {
  const out = new Set<string>();
  const visit = (node: ParentNode) => {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      const id = attribute(child, STYLES_ATTRIBUTE);
      if (id) out.add(id);
      visit(child.tagName === "template" ? (child as DefaultTreeAdapterTypes.Template).content : child);
    }
  };
  visit(root);
  return [...out];
}

/** The components a card's HTML uses, each component and variant once, in the order they appear, those an instance holds too. */
export function usesOf(html: string): CardUse[] {
  const seen = new Set<string>();
  const out: CardUse[] = [];
  for (const el of instancesIn(parse(html), true)) {
    const use = CardUseSchema.safeParse({ component: attribute(el, INSTANCE_ATTRIBUTE)!.trim(), variant: parseVariant(attribute(el, VARIANT_ATTRIBUTE) ?? "") });
    if (!use.success) continue;
    const key = JSON.stringify(use.data);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(use.data);
  }
  return out;
}

/* ── Tokens ────────────────────────────────────────────────────────────────────────────────────── */

const PIXEL_GROUPS = new Set(["spacing", "radius"]);
const PIXEL_TYPE_KEYS = new Set(["size", "line-height", "letter-spacing"]);

/** `lineHeight` as `line-height`, `Ink 2` as `ink-2`: a name a custom property can carry. */
export const tokenName = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * tokens.json as CSS custom properties, named as `BoardTokensSchema` says. A value that could end the
 * declaration or the stylesheet is left out.
 */
export function tokensCss(raw: unknown): string {
  const parsed = BoardTokensSchema.safeParse(raw);
  if (!parsed.success) return "";
  const { modes, ...groups } = parsed.data;
  const byMode = new Map<string, string[]>([[":root", []], ...modes.map((m) => [`[data-mode="${tokenName(m)}"]`, []] as [string, string[]])]);
  const put = (selector: string, name: string, value: string | number, pixels: boolean) => {
    const text = typeof value === "number" ? (pixels ? `${value}px` : String(value)) : value;
    if (/[;{}<>\\]/.test(text) || !name) return;
    byMode.get(selector)!.push(`--${name}: ${text};`);
  };
  for (const [group, values] of Object.entries(groups)) {
    if (!values || typeof values !== "object") continue;
    for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
      const name = `${tokenName(group)}-${tokenName(key)}`;
      if (typeof value === "string" || typeof value === "number") { put(":root", name, value, PIXEL_GROUPS.has(group)); continue; }
      if (!value || typeof value !== "object") continue;
      const entries = Object.entries(value as Record<string, unknown>).filter((e): e is [string, string | number] => typeof e[1] === "string" || typeof e[1] === "number");
      if (entries.length && modes.length && entries.every(([k]) => modes.includes(k))) {
        const first = entries.find(([k]) => k === modes[0]);
        if (first) put(":root", name, first[1], PIXEL_GROUPS.has(group));
        for (const [mode, v] of entries) put(`[data-mode="${tokenName(mode)}"]`, name, v, PIXEL_GROUPS.has(group));
        continue;
      }
      for (const [k, v] of entries) put(":root", `${name}-${tokenName(k)}`, v, PIXEL_GROUPS.has(group) || (group === "type" && PIXEL_TYPE_KEYS.has(tokenName(k))));
    }
  }
  return [...byMode].filter(([, lines]) => lines.length).map(([selector, lines]) => `${selector} { ${lines.join(" ")} }`).join("\n");
}
