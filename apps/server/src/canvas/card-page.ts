import { randomBytes } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";
import {
  agentViewCsp, CARD_FRAME_DROP, CARD_FRAME_ESCAPE, CARD_FRAME_SPOT, CARD_FRAME_FIND, CARD_FRAME_FOUND, CARD_FRAME_HEIGHT, CARD_FRAME_HOVER, CARD_FRAME_MODE, CARD_FRAME_PICK, CARD_FRAME_PLACES, CARD_FRAME_RECT, CARD_FRAME_RETYPE, CARD_FRAME_STYLE, CARD_FRAME_TEXT, CARD_FRAME_WHERE, CARD_FRAME_WHERE_MAX,
  LIBRARY_SHEET_CELL, LIBRARY_SHEET_COLUMNS, PICK_DETAIL_JS, PICK_SELECTOR_MAX, PICK_TEXT_MAX, type Board,
} from "@realm/contracts";
import { stripReachingTags, withNonce } from "../apps/agent-view";
import { hashText } from "../documents/files";
import { resolveInRoot } from "../documents/paths";
import { RpcError } from "../store/rows";
import { BOARD_JSON, TOKENS_JSON, parseBoard, readOwn, safeJson } from "./board-files";
import { GLASS_CSS, GLASS_JS, hasGlass } from "./glass";
import {
  INSTANCE_ATTRIBUTE, PROP_PREFIX, VARIANT_ATTRIBUTE, attribute, findLibrary, insideFolder, instancesIn, parseVariant, stylesIn, tokensCss, userImportOf, within,
  type FoundLibrary, type LibraryRoots,
} from "./library";
import { drawSymbols, macSymbols, type SymbolDrawer } from "./symbols";

/**
 * A board's screen card as the views listener serves it: the agent's HTML on a host of its own, under
 * the agent views' fixed policy (`agentViewCsp`), in a frame with sandbox `allow-scripts` and nothing
 * else. What differs from an agent view:
 *
 *  - No Realm styles. A screen is a design of the person's product, so it starts on the browser's own
 *    defaults, light unless its HTML says otherwise.
 *  - Pictures, fonts and media it names by a path inside the board folder are written into the page
 *    as `data:` URLs, so the policy can stay at no network. Anything else (a web address, `../`, an
 *    absolute path, a link that leads out of the folder) is left as written, and the policy refuses it.
 *  - Realm's first script is the board's (`PRELUDE`), not the view's: no fill, send, live values or
 *    saved state.
 *  - Component instances (`<div data-rc="lib/Name">`) are filled in from their library, with the
 *    board's tokens as custom properties (`fillInstances`, `library.ts`).
 *  - An element with `data-glass` is drawn as glass (`glass.ts`).
 *  - An element with `data-symbol` is one of Apple's symbols on a screen drawn with an Apple-platform
 *    library, drawn from this Mac's copy into the served page only (`symbols.ts`).
 */

/** What may be inlined, by extension: the kinds the policy takes as `data:` (img, font and media). */
const ASSET_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
};

/** Elements whose `src`, `href` or `poster` loads a picture, font or media. A link's `href` is not one. */
const ASSET_ELEMENTS = new Set(["img", "source", "video", "audio", "track", "input", "image", "use", "feimage"]);
const ASSET_ATTRIBUTES = new Set(["src", "href", "xlink:href", "poster"]);
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/gi;

/** Where the libraries outside a board are: the person's imports in Realm's home, and Realm's own kits. */
export type OutsideLibraries = { imported: string | null; shipped: string | null };
const NO_LIBRARIES: OutsideLibraries = { imported: null, shipped: null };

/** The served page of one card and the policy it is served under, with a nonce of their own. */
export async function cardPage(spaceRoot: string, board: string, card: string, libraries: OutsideLibraries): Promise<{ html: string; csp: string; notice: string | null }> {
  const boardDir = await boardFolder(spaceRoot, board);
  const file = await insideFolder(boardDir, card);
  if (!file) throw new RpcError("BAD_PATH", `not a card of this board: ${card}`);
  const source = await readFile(file, "utf8");
  const doc = await readOwn(boardDir, BOARD_JSON).then((f) => (f ? parseBoard(f.text) : null), () => null);
  const nonce = randomBytes(18).toString("base64url");
  const page = await servedCard(await inlineAssets(source, boardDir), nonce, boardDir, doc && "doc" in doc ? doc.doc : null, libraries, macSymbols());
  return { html: page.html, csp: agentViewCsp(nonce), notice: page.notice };
}

/** The board's folder with links resolved, when it is a `.board` folder inside the space's folder. */
async function boardFolder(spaceRoot: string, board: string): Promise<string> {
  const abs = resolveInRoot(spaceRoot, board);
  if (!basename(abs).endsWith(".board")) throw new RpcError("BAD_PATH", `not a board: ${board}`);
  const [root, real] = await Promise.all([realpath(spaceRoot), realpath(abs).catch(() => null)]);
  if (!real || !within(root, real)) throw new RpcError("BAD_PATH", `not a board in this space: ${board}`);
  return real;
}

/** The page: light unless it or a part of it is marked dark, Realm's first script, then the card with its own scripts given the nonce. */
export function cardDocument(source: string, nonce: string): string {
  return pageAround(withNonce(stripReachingTags(source), nonce), nonce, "");
}

const MODES = `:root, [data-mode="light"] { color-scheme: light; } [data-mode="dark"] { color-scheme: dark; }`;

const pageAround = (body: string, nonce: string, head: string): string =>
  `<!doctype html><meta charset="utf-8"><style>${MODES}</style>` +
  `<script nonce="${nonce}">${PRELUDE}</script>${head}${body}`;

/**
 * A screen's page with its component instances filled in and the tokens and library stylesheets it
 * draws on. The card's own scripts get the nonce before any component goes in, so nothing a component
 * brings can run. `files` is every file the page was drawn from besides the card, with its hash. With no
 * `symbols` every `data-symbol` is a stand-in; `notice` says what of them could not be drawn.
 */
export async function servedCard(source: string, nonce: string, boardDir: string, doc: Board | null, libraries: OutsideLibraries = NO_LIBRARIES, symbols: SymbolDrawer | null = null): Promise<{ html: string; files: Map<string, string>; notice: string | null }> {
  const roots: LibraryRoots = { board: boardDir, userImport: userImportOf(doc), ...libraries };
  const filled = await fillInstances(withNonce(stripReachingTags(source), nonce), roots);
  const tokens = await readOwn(boardDir, TOKENS_JSON).catch(() => null);
  const drawn = await drawSymbols(filled.html, filled.apple, symbols);
  let css = filled.css + drawn.css;
  if (tokens) {
    css += `${tokensCss(safeJson(tokens.text))}\n`;
    // A page that names no custom property is not drawn from the tokens, and need not load again when they change.
    if (/var\(\s*--/.test(filled.html + filled.css)) filled.files.set(join(boardDir, TOKENS_JSON), tokens.hash);
  }
  const glass = hasGlass(filled.html);
  if (glass) css += GLASS_CSS;
  let head = css.trim() ? `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>` : "";
  if (glass) head += `<script nonce="${nonce}">${GLASS_JS}</script>`;
  return { html: pageAround(drawn.html, nonce, head), files: filled.files, notice: drawn.notice };
}

/**
 * The body of `ref`'s variant `asked` as a page would draw it (an axis left out takes its first value),
 * with the pictures it names written in, or null when the library, component, variant or file is not there.
 */
export async function componentBody(roots: LibraryRoots, ref: string, asked: Record<string, string>): Promise<string | null> {
  const slash = ref.indexOf("/");
  const lib = slash > 0 ? await findLibrary(ref.slice(0, slash), roots) : null;
  const component = lib?.file.components.find((c) => c.name === ref.slice(slash + 1));
  if (!lib || !component) return null;
  const variant = component.variants.find((v) => Object.entries(component.properties).every(([axis, values]) => v.props[axis] === (asked[axis] ?? values[0])));
  const abs = variant ? await insideFolder(lib.dir, variant.file) : null;
  return abs ? inlineAssets(await readFile(abs, "utf8"), lib.dir) : null;
}

/**
 * Each component zoomed to its cell, and one narrower than the box that holds it (a button's disc at the
 * left of a box 120 wide) moved to the cell's middle by what it draws: its innermost elements.
 */
const FIT_CELLS = `for (const f of document.querySelectorAll(".rc-fit")) {
  const c = f.parentElement;
  if (f.scrollWidth > f.clientWidth) { f.style.maxWidth = "none"; f.style.width = f.scrollWidth + "px"; }
  const zoom = Math.min(2, (c.clientWidth - 24) / f.scrollWidth, (c.clientHeight - 24) / f.scrollHeight);
  f.style.zoom = String(zoom);
  const drawn = [...f.querySelectorAll("*")].filter((e) => !e.firstElementChild).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!drawn.length) continue;
  const left = Math.min(...drawn.map((r) => r.left)), right = Math.max(...drawn.map((r) => r.right)), cell = c.getBoundingClientRect();
  if (right - left < f.getBoundingClientRect().width * 0.6) f.style.translate = (cell.left + cell.width / 2 - (left + right) / 2) / zoom + "px 0";
}`;

/**
 * One page drawing every component of a library in its first variant, a cell each, `columns` to a row,
 * each fitted to its cell, a small one drawn up to twice its size so it reads as a tile: the Library panel's tiles are pictures of its cells. Served and drawn as
 * a screen is, with the board's tokens.
 */
export async function libraryPage(spaceRoot: string, board: string, library: string, libraries: OutsideLibraries): Promise<{ html: string; csp: string; names: string[] }> {
  const boardDir = await boardFolder(spaceRoot, board);
  const doc = await readOwn(boardDir, BOARD_JSON).then((f) => (f ? parseBoard(f.text) : null), () => null);
  const board_ = doc && "doc" in doc ? doc.doc : null;
  const lib = await findLibrary(library, { board: boardDir, userImport: userImportOf(board_), ...libraries });
  if (!lib) throw new RpcError("NOT_FOUND", `no library ${library} for this board`);
  const names = lib.file.components.map((c) => c.name);
  const { w, h } = LIBRARY_SHEET_CELL;
  const cells = names.map((n) => `<div class="rc-cell"><div class="rc-fit"><div ${INSTANCE_ATTRIBUTE}="${`${lib.id}/${n}`.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></div></div></div>`).join("");
  const source = `<style>html, body { margin: 0; background: #fff; } .rc-sheet { display: grid; grid-template-columns: repeat(${LIBRARY_SHEET_COLUMNS}, ${w}px); grid-auto-rows: ${h}px; }` +
    ` .rc-cell { display: flex; align-items: center; justify-content: center; overflow: hidden; contain: layout paint; } .rc-fit { flex: none; width: max-content; min-width: 120px; max-width: 390px; }</style>` +
    `<div class="rc-sheet">${cells}</div>` +
    `<script>${FIT_CELLS}</script>`;
  const nonce = randomBytes(18).toString("base64url");
  const page = await servedCard(source, nonce, boardDir, board_, libraries, macSymbols());
  return { html: page.html, csp: agentViewCsp(nonce), names };
}

/* ── Component instances ───────────────────────────────────────────────────────────────────────── */

/** Marks every element a component put in, so a pick reports the instance in the card's file instead. */
export const FROM_COMPONENT = "data-rc-in";
/**
 * On each element of the card that an instance holds: its place among the instance's children of its
 * name in the card's file, which a slot may have moved. A pick on it names it by the file's path.
 */
export const CARD_PLACE = "data-rc-nth";
/** How many instances one page may fill in, nested ones included, so a library cannot blow a page up. */
const MOST_INSTANCES = 2000;
/** Elements a component may not bring: they run, load, or reach outside the page. */
const DROPPED_ELEMENTS = new Set(["script", "link", "meta", "base", "iframe", "frame", "frameset", "object", "embed", "applet", "template", "noscript", "portal"]);
const URL_ATTRIBUTES = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "data"]);

type Node = DefaultTreeAdapterTypes.ChildNode;
type Fragment = DefaultTreeAdapterTypes.DocumentFragment;

/**
 * The card's HTML with each instance it holds filled with its component's body, the stylesheets and
 * tokens of the libraries used, and the files read. Only the bytes inside each instance's element
 * change, so everything else of the card is as written.
 *
 * What an instance holds in the card goes into its component as a web component's children do: one
 * with `slot="name"` into `<slot name="name">`, the rest into the unnamed `<slot>`. They stay the
 * card's own markup, so they are not cleaned and keep their scripts; instances among them are filled
 * in the same way. `apple` is whether a library used says it is for Apple's platforms.
 */
export async function fillInstances(html: string, roots: LibraryRoots): Promise<{ html: string; css: string; files: Map<string, string>; apple: boolean }> {
  const libraries = new Map<string, Promise<FoundLibrary | null>>();
  /** The libraries something was drawn from, in the order first used, detached markup's last: their stylesheets go in once each. */
  const used = new Set<FoundLibrary>();
  const files = new Map<string, string>();
  let count = 0;

  const library = (id: string): Promise<FoundLibrary | null> => {
    if (!libraries.has(id)) {
      libraries.set(id, findLibrary(id, roots).then(async (lib) => {
        if (lib) {
          const json = await insideFolder(lib.dir, "library.json");
          if (json) files.set(json, hashText(await readFile(json, "utf8")));
        }
        return lib;
      }));
    }
    return libraries.get(id)!;
  };
  const read = async (lib: FoundLibrary, rel: string): Promise<string | null> => {
    const abs = await insideFolder(lib.dir, rel);
    if (!abs) return null;
    const text = await readFile(abs, "utf8");
    files.set(abs, hashText(text));
    return text;
  };

  /** What an instance's slots are given: the text of its `data-prop-*`, and the nodes it holds, by slot name. */
  type Given = { props: Map<string, string>; children: Map<string, Node[]> };

  /** One instance's content: its component's variant, sanitized, its slots filled and its own instances in. */
  const instance = async (host: DefaultTreeAdapterTypes.Element, children: Node[], stack: readonly string[]): Promise<Fragment> => {
    const ref = attribute(host, INSTANCE_ATTRIBUTE)!.trim();
    if (++count > MOST_INSTANCES) return placeholder(`${ref}: more than ${MOST_INSTANCES} components on one page`);
    const slash = ref.indexOf("/");
    const lib = slash > 0 ? await library(ref.slice(0, slash)) : null;
    const component = lib?.file.components.find((c) => c.name === ref.slice(slash + 1));
    if (!lib || !component) return placeholder(`Missing component ${ref}`);
    const asked = parseVariant(attribute(host, VARIANT_ATTRIBUTE) ?? "");
    const wanted = Object.fromEntries(Object.entries(component.properties).map(([axis, values]) => [axis, asked[axis] ?? values[0]]));
    const variant = component.variants.find((v) => Object.entries(wanted).every(([axis, value]) => v.props[axis] === value));
    const named = Object.entries(wanted).map(([a, v]) => `${a}=${v}`).join(", ");
    if (!variant) return placeholder(`${ref} has no variant ${named}`);
    const key = `${lib.id}/${variant.file}`;
    if (stack.includes(key)) return placeholder(`${ref} holds itself`);
    const body = await read(lib, variant.file);
    if (body === null) return placeholder(`Missing file ${variant.file} of ${ref}`);
    used.add(lib);
    const fragment = parseFragment(await inlineAssets(body, lib.dir));
    await clean(fragment, { props: propsOf(host), children: bySlot(children) }, [...stack, key]);
    return fragment;
  };

  /** The component's own markup: what may not run or reach out is dropped, the rest marked as the component's. */
  const clean = async (parent: DefaultTreeAdapterTypes.ParentNode, given: Given, stack: readonly string[]): Promise<void> => {
    const kept: Node[] = [];
    for (const node of parent.childNodes) {
      if (!("tagName" in node)) { if (node.nodeName !== "#comment") kept.push(node); continue; }
      const tag = node.tagName.toLowerCase();
      if (DROPPED_ELEMENTS.has(tag)) continue;
      if (tag === "slot") {
        const name = (attribute(node, "name") ?? "").toLowerCase();
        const nodes = given.children.get(name);
        const text = name ? given.props.get(name) : undefined;
        if (nodes) {
          // Only the first slot of a name is filled, as in a web component.
          given.children.delete(name);
          for (const child of nodes) { child.parentNode = parent; kept.push(child); }
        } else if (text !== undefined) {
          kept.push(textNode(text, parent));
        } else {
          await clean(node, given, stack);
          for (const child of node.childNodes) { child.parentNode = parent; kept.push(child); }
        }
        continue;
      }
      node.attrs = node.attrs.filter((a) => {
        const name = (a.prefix ? `${a.prefix}:${a.name}` : a.name).toLowerCase();
        if (name.startsWith("on") || name === "srcdoc" || name === FROM_COMPONENT || name === CARD_PLACE) return false;
        return !(URL_ATTRIBUTES.has(name) && /^[\s\0-\x1f]*(javascript|vbscript|data:text\/html)/i.test(a.value));
      });
      node.attrs.push({ name: FROM_COMPONENT, value: "" });
      // What an instance in the component holds is the component's too, its own slots filled from this one's.
      await clean(node, given, stack);
      if (attribute(node, INSTANCE_ATTRIBUTE) !== undefined) adopt(node, await instance(node, node.childNodes, stack));
      kept.push(node);
    }
    parent.childNodes = kept;
  };

  /** The card's own markup an instance holds: each instance in it filled in, and each top element told its place in the file. */
  const fromCard = async (host: DefaultTreeAdapterTypes.Element): Promise<Fragment> => {
    const children = host.childNodes;
    const seen = new Map<string, number>();
    for (const child of children) {
      if (!("tagName" in child)) continue;
      const place = (seen.get(child.tagName) ?? 0) + 1;
      seen.set(child.tagName, place);
      child.attrs = child.attrs.filter((a) => a.name !== CARD_PLACE);
      child.attrs.push({ name: CARD_PLACE, value: String(place) });
    }
    const fill = async (node: Node): Promise<void> => {
      if (!("tagName" in node)) return;
      if (attribute(node, INSTANCE_ATTRIBUTE) !== undefined) { adopt(node, await fromCard(node)); return; }
      for (const child of (node.tagName === "template" ? (node as DefaultTreeAdapterTypes.Template).content : node).childNodes) await fill(child);
    };
    for (const child of children) await fill(child);
    return instance(host, children, []);
  };

  const splices: { start: number; end: number; text: string }[] = [];
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const detachedFrom = stylesIn(doc);
  for (const host of instancesIn(doc)) {
    const at = host.sourceCodeLocation;
    if (!at?.startTag) continue;
    const inner = await fromCard(host);
    // An element closed by the parser rather than the card keeps what follows it: only its own content changes.
    const end = at.endTag ? at.endTag.startOffset : at.startTag.endOffset;
    splices.push({ start: at.startTag.endOffset, end, text: serialize(inner) });
  }
  let out = html;
  for (const s of splices.sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + s.text + out.slice(s.end);

  for (const id of detachedFrom) {
    const lib = await library(id);
    if (lib) used.add(lib);
  }
  let css = "";
  for (const lib of used) {
    const tokens = await read(lib, "tokens.json");
    if (tokens !== null) css += `${tokensCss(safeJson(tokens))}\n`;
  }
  for (const lib of used) {
    const sheet = lib.file.styles ? await read(lib, lib.file.styles) : null;
    if (sheet !== null) css += `${await inlineCss(sheet, lib.dir)}\n`;
  }
  return { html: out, css, files, apple: [...used].some((lib) => lib.file.platform === "apple") };
}

/** An instance's `data-prop-*` values, by the name after the prefix. */
const propsOf = (el: DefaultTreeAdapterTypes.Element): Map<string, string> =>
  new Map(el.attrs.filter((a) => !a.prefix && a.name.startsWith(PROP_PREFIX)).map((a) => [a.name.slice(PROP_PREFIX.length), a.value]));

/** What an instance holds, by the slot it goes to: `slot="name"` to that one, the rest to the unnamed slot (""). */
function bySlot(children: Node[]): Map<string, Node[]> {
  const out = new Map<string, Node[]>();
  for (const child of children) {
    if (child.nodeName === "#comment") continue;
    const name = "tagName" in child ? (attribute(child, "slot") ?? "").toLowerCase() : "";
    if (!out.has(name)) out.set(name, []);
    out.get(name)!.push(child);
  }
  // Only space left for the unnamed slot is no child at all: the slot keeps its own content.
  const rest = out.get("");
  if (rest && rest.every((n) => n.nodeName === "#text" && !(n as DefaultTreeAdapterTypes.TextNode).value.trim())) out.delete("");
  return out;
}

/** A slot's text, as a text node: the serializer escapes it, so a value is never read as markup. */
const textNode = (value: string, parentNode: DefaultTreeAdapterTypes.ParentNode): DefaultTreeAdapterTypes.TextNode =>
  ({ nodeName: "#text", value, parentNode });

function adopt(el: DefaultTreeAdapterTypes.Element, fragment: Fragment): void {
  for (const child of fragment.childNodes) child.parentNode = el;
  el.childNodes = fragment.childNodes;
}

/** A small plain box that says what could not be drawn. */
function placeholder(text: string): Fragment {
  const style = "display:inline-block;padding:2px 6px;border:1px dashed #999;border-radius:4px;color:#666;background:#fff;font:12px/1.4 system-ui,sans-serif";
  const fragment = parseFragment(`<span data-rc-missing ${FROM_COMPONENT} style="${style}"></span>`);
  const span = fragment.childNodes[0] as DefaultTreeAdapterTypes.Element;
  span.childNodes = [textNode(text, span)];
  return fragment;
}

type Splice = { start: number; end: number; text: string };
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

/**
 * The HTML with each local picture, font or media it names written in as a `data:` URL, read only from
 * inside `root` (the board's folder, or a library's; already free of links). Only the bytes of those
 * attributes and `url()`s change.
 */
export async function inlineAssets(html: string, root: string): Promise<string> {
  const assets = assetReader(root);
  const cssWith = (css: string) => inlineCss(css, root, assets);
  const pending: Promise<Splice | null>[] = [];
  const visit = (node: ParentNode) => {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      element(child);
      visit(child.tagName === "template" ? (child as DefaultTreeAdapterTypes.Template).content : child);
    }
  };
  const element = (el: Element) => {
    const at = el.sourceCodeLocation;
    if (!at) return;
    for (const attr of el.attrs) {
      const name = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
      const loc = at.attrs?.[name];
      if (!loc) continue;
      if (name === "style") {
        const raw = html.slice(loc.startOffset, loc.endOffset);
        pending.push(cssWith(raw).then((text) => (text === raw ? null : { start: loc.startOffset, end: loc.endOffset, text })));
      } else if (ASSET_ATTRIBUTES.has(name) && ASSET_ELEMENTS.has(el.tagName.toLowerCase())) {
        pending.push(assets(attr.value).then((url) => (url ? { start: loc.startOffset, end: loc.endOffset, text: `${name}="${url}"` } : null)));
      }
    }
    const sheet = el.tagName === "style" ? el.childNodes[0]?.sourceCodeLocation : undefined;
    if (sheet) {
      const raw = html.slice(sheet.startOffset, sheet.endOffset);
      pending.push(cssWith(raw).then((css) => (css === raw ? null : { start: sheet.startOffset, end: sheet.endOffset, text: css })));
    }
  };
  visit(parse(html, { sourceCodeLocationInfo: true }));

  let out = html;
  const splices = (await Promise.all(pending)).filter((s): s is Splice => s !== null).sort((a, b) => b.start - a.start);
  for (const s of splices) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return out;
}

const assetReader = (root: string) => {
  const read = new Map<string, Promise<string | null>>();
  return (ref: string): Promise<string | null> => {
    if (!read.has(ref)) read.set(ref, assetData(ref, root));
    return read.get(ref)!;
  };
};

/** A stylesheet with each `url()` of a local file inside `root` written in as a `data:` URL. */
export async function inlineCss(css: string, root: string, assets = assetReader(root)): Promise<string> {
  const refs = [...css.matchAll(CSS_URL)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
  const urls = new Map(await Promise.all(refs.map(async (r) => [r, await assets(r)] as const)));
  // Unquoted, so it is safe inside a quoted style attribute: base64 has no quote, space or bracket.
  return css.replace(CSS_URL, (whole, a, b, c) => {
    const url = urls.get(a ?? b ?? c ?? "");
    return url ? `url(${url})` : whole;
  });
}

/** A reference as a `data:` URL, when it names a picture, font or media file inside `root`. */
async function assetData(ref: string, root: string): Promise<string | null> {
  const trimmed = ref.trim();
  // A web address, `//host`, `data:`, `/abs` or `#frag`: not a file of the folder's.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("#")) return null;
  const cut = trimmed.search(/[?#]/);
  const fragment = cut >= 0 && trimmed[cut] === "#" ? trimmed.slice(cut) : "";
  let rel = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
  try { rel = decodeURIComponent(rel); } catch { return null; }
  const type = ASSET_TYPES[extname(rel).slice(1).toLowerCase()];
  if (!type) return null;
  const file = await insideFolder(root, rel);
  if (!file) return null;
  return `data:${type};base64,${(await readFile(file)).toString("base64")}${fragment}`;
}

/**
 * Realm's first script in a screen, run before the card's own markup so a card that never closes its
 * own <script> or comment cannot swallow it. It speaks only to the board, over `postMessage`:
 *
 *  - pointer mode (on at first): hover and click report the element under the pointer (selector, rect,
 *    text and the design inspection, read by the same code as the browser pane's picker), and the
 *    click is kept from the page. With ⌥ held, or pointer mode off, the page has its events;
 *  - a live edit from the inspector: inline style with `!important`, or text, put back on an empty value;
 *  - the picked element again, asked for by its selector after the page has loaded again;
 *  - one element made editable for an in-place text edit: Return, a press elsewhere or the page losing
 *    the keyboard keeps it, Escape puts the old text back, and a paste comes in as plain words;
 *  - the document's height, once loaded and as it changes;
 *  - a link that would leave the page does nothing.
 *
 * None of it is a boundary: the card's scripts can forge any message and set location themselves.
 * The board validates what it hears (`CardFrameMessageSchema`), and the CSP, the sandbox and main's
 * request guard hold the rest.
 */
const PRELUDE = `(() => {
  const read = ${PICK_DETAIL_JS};
  const post = (m) => parent.postMessage(m, "*");
  const IN = ${JSON.stringify(FROM_COMPONENT)};
  const PLACE = ${JSON.stringify(CARD_PLACE)};
  // What a component put in is not in the card's file: a pick there names the instance that holds it.
  const own = (el) => { while (el && el.hasAttribute(IN)) el = el.parentElement; return el; };
  // Markup of the card's that a component's slot shows, with the component's elements around it.
  const slotted = (el) => { for (let up = el.parentElement; up; up = up.parentElement) if (up.hasAttribute(IN)) return true; return false; };
  // Such an element named by its path in the card's file, where the component's elements are not:
  // the page's own selector for the first element above that is in no component, then one step per
  // element of the card's, each at its place in the file.
  const fileSelector = (el, head) => {
    const steps = [];
    let node = el;
    while (node && slotted(node)) {
      const place = node.getAttribute(PLACE);
      if (place === null && node.parentElement.hasAttribute(IN)) return null;
      let n = Number(place);
      if (place === null) for (const sib of node.parentElement.children) { if (sib.localName === node.localName) n++; if (sib === node) break; }
      steps.unshift(node.localName + ":nth-of-type(" + n + ")");
      node = own(node.parentElement);
    }
    const top = node && head(node);
    return top ? [top, ...steps].join(" > ") : null;
  };
  const pageSelector = (el) => read.call(el).selector;
  const describe = (el) => {
    el = own(el);
    if (!el) return null;
    try {
      const d = read.call(el);
      const selector = slotted(el) ? fileSelector(el, pageSelector) : d.selector;
      if (!selector || selector.length > ${PICK_SELECTOR_MAX}) return null;
      return { selector, tag: el.tagName.toLowerCase(), rect: d.rect, text: String(d.text).slice(0, ${PICK_TEXT_MAX}), inspection: d.inspection };
    } catch (e) { return null; }
  };
  const find = (selector) => {
    try {
      const heads = new Map();
      const head = (el) => { if (!heads.has(el)) heads.set(el, pageSelector(el)); return heads.get(el); };
      for (const el of document.querySelectorAll("[" + PLACE + "], [" + PLACE + "] *")) {
        if (!el.hasAttribute(IN) && slotted(el) && fileSelector(el, head) === selector) return el;
      }
      const el = document.querySelector(selector);
      return el && !el.hasAttribute(IN) && !slotted(el) ? el : null;
    } catch (e) { return null; }
  };
  let pointer = true;
  let editing = null;
  /** Ends the text being typed in place: kept, its text goes to the board; not kept, the old text is back. */
  let stopTyping = null;
  const theirs = (e) => !pointer || e.altKey || (editing !== null && e.target instanceof Node && editing.contains(e.target));
  const keep = (e) => {
    // A press anywhere else in the page ends the typing, as a click outside a field does; the click
    // itself is kept from the page, so it would never move the focus on its own.
    if (editing !== null && e.type === "pointerdown" && !(e.target instanceof Node && editing.contains(e.target))) stopTyping(true);
    if (!theirs(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick", "contextmenu", "touchstart", "touchend"]) {
    addEventListener(type, keep, { capture: true, passive: false });
  }
  let over = null;
  let picked = null;
  addEventListener("keydown", (e) => { if (e.key === "Escape" && editing === null) post({ type: ${JSON.stringify(CARD_FRAME_ESCAPE)} }); }, true);
  const place = () => {
    if (!picked || !picked.isConnected) return;
    const r = picked.getBoundingClientRect();
    post({ type: ${JSON.stringify(CARD_FRAME_RECT)}, rect: { x: r.x, y: r.y, w: r.width, h: r.height } });
  };
  addEventListener("scroll", place, true);
  /** What the board's comments are pinned to, told again as the page scrolls under them. */
  let pinned = [];
  const places = () => post({ type: ${JSON.stringify(CARD_FRAME_PLACES)}, places: pinned.map((selector) => {
    const at = find(selector), r = at && at.getBoundingClientRect();
    return { selector, rect: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null };
  }) });
  let telling = 0;
  addEventListener("scroll", () => {
    if (pinned.length && !telling) telling = requestAnimationFrame(() => { telling = 0; places(); });
  }, true);
  // The pointer back in from the board reports the element under it again, the same one included.
  document.documentElement.addEventListener("mouseleave", () => { over = null; });
  addEventListener("mousemove", (e) => {
    if (theirs(e) || !(e.target instanceof Element) || own(e.target) === over) return;
    over = own(e.target);
    const d = describe(over);
    if (d) post({ type: ${JSON.stringify(CARD_FRAME_HOVER)}, ...d });
  }, true);
  addEventListener("click", (e) => {
    if (!theirs(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const d = e.target instanceof Element ? describe(e.target) : null;
      if (d) { picked = own(e.target); post({ type: ${JSON.stringify(CARD_FRAME_PICK)}, clicks: e.detail, ...d }); }
      return;
    }
    const a = e.target instanceof Element ? e.target.closest("a, area") : null;
    const href = a && (a.getAttribute("href") ?? a.getAttribute("xlink:href"));
    if (href === null || href === undefined) return;
    const to = new URL(href, location.href);
    if (to.hash && to.href.split("#")[0] === location.href.split("#")[0]) return;
    e.preventDefault();
  }, true);
  const restyle = (el, edits) => {
    const was = el.__realmCardWas || (el.__realmCardWas = {});
    for (const edit of edits) {
      if (!edit || typeof edit.prop !== "string" || typeof edit.value !== "string") continue;
      const { prop, value } = edit;
      if (prop === "text") { if (el.children.length === 0) el.textContent = value; continue; }
      if (!(prop in was)) was[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
      if (value) el.style.setProperty(prop, value, "important");
      else if (was[prop][0]) el.style.setProperty(prop, was[prop][0], was[prop][1]);
      else el.style.removeProperty(prop);
    }
  };
  const retype = (el, selector) => {
    if (editing !== null || el.children.length > 0) return;
    const was = el.textContent;
    const outline = [el.style.getPropertyValue("outline"), el.style.getPropertyPriority("outline")];
    editing = el;
    const end = (kept) => {
      if (editing !== el) return;
      editing = null;
      stopTyping = null;
      el.removeEventListener("keydown", key, true);
      el.removeEventListener("blur", blur, true);
      el.removeEventListener("paste", paste, true);
      el.removeEventListener("input", place, true);
      el.removeAttribute("contenteditable");
      el.style.setProperty("outline", outline[0], outline[1]);
      if (!kept) { el.textContent = was; place(); }
      post({ type: ${JSON.stringify(CARD_FRAME_TEXT)}, selector, was, text: kept ? el.textContent : was, kept });
    };
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
      else if (e.key === "Enter") { e.preventDefault(); end(true); }
    };
    const blur = () => end(true);
    // Pasted words come in as plain text on one line, whatever the clipboard also holds.
    const paste = (e) => {
      e.preventDefault();
      const words = (e.clipboardData ? e.clipboardData.getData("text/plain") : "").replace(/\\s+/g, " ");
      if (!words || (document.execCommand && document.execCommand("insertText", false, words))) return;
      const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
      if (!range || !el.contains(range.commonAncestorContainer)) return;
      range.deleteContents();
      const node = document.createTextNode(words);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    };
    stopTyping = end;
    el.addEventListener("keydown", key, true);
    el.addEventListener("blur", blur, true);
    el.addEventListener("paste", paste, true);
    el.addEventListener("input", place, true);
    el.setAttribute("contenteditable", "plaintext-only");
    // The board's box around the picked element says where the keyboard is, so the browser's own ring goes.
    el.style.setProperty("outline", "none", "important");
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  };
  // Where a component carried over the page lands: inside the element under the point, before the child
  // whose middle is past it; beside an element that holds nothing; at the end of an instance, in its
  // unnamed slot. Its place is counted among the element's children as the card's file has them.
  const LEAF = new Set(["area", "br", "col", "embed", "hr", "img", "input", "source", "track", "wbr", "textarea", "select", "iframe", "svg", "math", "video", "audio", "canvas", "p", "h1", "h2", "h3", "h4", "h5", "h6", "a", "span", "button", "label", "strong", "em", "b", "i", "small", "code"]);
  const KIND = ["script", "style", "template", "link", "meta", "noscript"];
  const spot = (x, y) => {
    let el = own(document.elementFromPoint(x, y));
    if (el && el !== document.body && el !== root && LEAF.has(el.localName)) el = own(el.parentElement);
    if (!el || el === root) el = document.body;
    const page = el === document.body;
    const d = page ? null : describe(el);
    if (!page && !d) return null;
    const box = el.getBoundingClientRect();
    if (el.hasAttribute(${JSON.stringify(INSTANCE_ATTRIBUTE)})) return { into: d.selector, at: null, line: { x: box.x, y: box.bottom - 1, w: box.width, h: 2 } };
    const kids = [...el.children].filter((k) => !KIND.includes(k.localName) && !k.hasAttribute(IN));
    const cs = getComputedStyle(el);
    const row = cs.display.includes("flex") && !cs.flexDirection.startsWith("column");
    let at = null;
    for (const [i, k] of kids.entries()) {
      const r = k.getBoundingClientRect();
      if (row ? x < r.x + r.width / 2 : y < r.y + r.height / 2) { at = [...el.children].filter((c) => !c.hasAttribute(IN)).indexOf(k); break; }
    }
    const next = at === null ? null : [...el.children].filter((c) => !c.hasAttribute(IN))[at];
    const last = kids[kids.length - 1];
    const r = next ? next.getBoundingClientRect() : last ? last.getBoundingClientRect() : box;
    const line = row
      ? { x: next ? r.x - 1 : r.right - 1, y: r.y, w: 2, h: r.height }
      : { x: page ? 0 : box.x, y: next ? r.y - 1 : last ? r.bottom - 1 : box.y + 1, w: page ? root.clientWidth : box.width, h: 2 };
    return { into: page ? null : d.selector, at, line };
  };
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.type === ${JSON.stringify(CARD_FRAME_MODE)}) { pointer = m.pointer === true; over = null; return; }
    if (m.type === ${JSON.stringify(CARD_FRAME_DROP)}) {
      let found = null;
      try { found = typeof m.x === "number" && typeof m.y === "number" ? spot(m.x, m.y) : null; } catch (e) {}
      post({ type: ${JSON.stringify(CARD_FRAME_SPOT)}, spot: found });
      return;
    }
    if (m.type === ${JSON.stringify(CARD_FRAME_WHERE)} && Array.isArray(m.selectors)) {
      pinned = m.selectors.filter((x) => typeof x === "string" && x).slice(0, ${CARD_FRAME_WHERE_MAX});
      places();
      return;
    }
    const el = typeof m.selector === "string" ? find(m.selector) : null;
    if (m.type === ${JSON.stringify(CARD_FRAME_FIND)}) {
      const d = el && describe(el);
      picked = d ? own(el) : null;
      post({ type: ${JSON.stringify(CARD_FRAME_FOUND)}, element: d });
      return;
    }
    if (!el) return;
    if (m.type === ${JSON.stringify(CARD_FRAME_STYLE)} && Array.isArray(m.edits)) { restyle(el, m.edits); place(); }
    else if (m.type === ${JSON.stringify(CARD_FRAME_RETYPE)}) retype(el, m.selector);
  });
  const root = document.documentElement;
  let last = -1;
  const tell = () => {
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (height === last) return;
    last = height;
    post({ type: ${JSON.stringify(CARD_FRAME_HEIGHT)}, height });
  };
  addEventListener("load", () => { tell(); new ResizeObserver(tell).observe(root); });
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport", "WebSocket", "EventSource"]) {
    try { delete window[name]; } catch (e) {}
  }
})();`;
