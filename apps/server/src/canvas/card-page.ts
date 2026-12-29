import { randomBytes } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, resolve, sep } from "node:path";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import {
  agentViewCsp, CARD_FRAME_HEIGHT, CARD_FRAME_HOVER, CARD_FRAME_MODE, CARD_FRAME_PICK, CARD_FRAME_RETYPE, CARD_FRAME_STYLE, CARD_FRAME_TEXT,
  PICK_DETAIL_JS, PICK_SELECTOR_MAX, PICK_TEXT_MAX,
} from "@realm/contracts";
import { stripReachingTags, withNonce } from "../apps/agent-view";
import { resolveInRoot } from "../documents/paths";
import { RpcError } from "../store/rows";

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

/** The served page of one card and the policy it is served under, with a nonce of their own. */
export async function cardPage(spaceRoot: string, board: string, card: string): Promise<{ html: string; csp: string }> {
  const boardDir = await boardFolder(spaceRoot, board);
  const file = await insideBoard(boardDir, card);
  if (!file) throw new RpcError("BAD_PATH", `not a card of this board: ${card}`);
  const source = await readFile(file, "utf8");
  const nonce = randomBytes(18).toString("base64url");
  return { html: cardDocument(await inlineAssets(source, boardDir), nonce), csp: agentViewCsp(nonce) };
}

/** The board's folder with links resolved, when it is a `.board` folder inside the space's folder. */
async function boardFolder(spaceRoot: string, board: string): Promise<string> {
  const abs = resolveInRoot(spaceRoot, board);
  if (!basename(abs).endsWith(".board")) throw new RpcError("BAD_PATH", `not a board: ${board}`);
  const [root, real] = await Promise.all([realpath(spaceRoot), realpath(abs).catch(() => null)]);
  if (!real || !within(root, real)) throw new RpcError("BAD_PATH", `not a board in this space: ${board}`);
  return real;
}

/** A file named relative to the board, if it is one and it, and whatever it links to, stays inside. */
async function insideBoard(boardDir: string, rel: string): Promise<string | null> {
  if (!rel || rel.includes("\0") || isAbsolute(rel)) return null;
  const abs = resolve(boardDir, rel);
  if (!within(boardDir, abs)) return null;
  const real = await realpath(abs).catch(() => null);
  if (!real || !within(boardDir, real)) return null;
  const st = await stat(real).catch(() => null);
  return st?.isFile() ? real : null;
}

const within = (root: string, path: string): boolean => path.startsWith(root + sep);

/** The page: the light default, Realm's first script, then the card with its own scripts given the nonce. */
export function cardDocument(source: string, nonce: string): string {
  return `<!doctype html><meta charset="utf-8"><style>:root { color-scheme: light; }</style>` +
    `<script nonce="${nonce}">${PRELUDE}</script>${withNonce(stripReachingTags(source), nonce)}`;
}

type Splice = { start: number; end: number; text: string };
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type Element = DefaultTreeAdapterTypes.Element;

/**
 * The card's HTML with each local picture, font or media it names written in as a `data:` URL, read
 * only from inside `boardDir` (already free of links). Only the bytes of those attributes and `url()`s
 * change.
 */
export async function inlineAssets(html: string, boardDir: string): Promise<string> {
  const read = new Map<string, Promise<string | null>>();
  const data = (ref: string) => {
    if (!read.has(ref)) read.set(ref, assetData(ref, boardDir));
    return read.get(ref)!;
  };
  const cssWith = async (css: string): Promise<string> => {
    const refs = [...css.matchAll(CSS_URL)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
    const urls = new Map(await Promise.all(refs.map(async (r) => [r, await data(r)] as const)));
    // Unquoted, so it is safe inside a quoted style attribute: base64 has no quote, space or bracket.
    return css.replace(CSS_URL, (whole, a, b, c) => {
      const url = urls.get(a ?? b ?? c ?? "");
      return url ? `url(${url})` : whole;
    });
  };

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
        pending.push(data(attr.value).then((url) => (url ? { start: loc.startOffset, end: loc.endOffset, text: `${name}="${url}"` } : null)));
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

/** A reference as a `data:` URL, when it names a picture, font or media file inside the board. */
async function assetData(ref: string, boardDir: string): Promise<string | null> {
  const trimmed = ref.trim();
  // A web address, `//host`, `data:`, `/abs` or `#frag`: not a file of the board's.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("#")) return null;
  const cut = trimmed.search(/[?#]/);
  const fragment = cut >= 0 && trimmed[cut] === "#" ? trimmed.slice(cut) : "";
  let rel = cut >= 0 ? trimmed.slice(0, cut) : trimmed;
  try { rel = decodeURIComponent(rel); } catch { return null; }
  const type = ASSET_TYPES[extname(rel).slice(1).toLowerCase()];
  if (!type) return null;
  const file = await insideBoard(boardDir, rel);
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
 *  - one element made editable for an in-place text edit, its result reported on Enter or blur;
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
  const describe = (el) => {
    try {
      const d = read.call(el);
      if (!d.selector || d.selector.length > ${PICK_SELECTOR_MAX}) return null;
      return { selector: d.selector, rect: d.rect, text: String(d.text).slice(0, ${PICK_TEXT_MAX}), inspection: d.inspection };
    } catch (e) { return null; }
  };
  const find = (selector) => { try { return document.querySelector(selector); } catch (e) { return null; } };
  let pointer = true;
  let editing = null;
  const theirs = (e) => !pointer || e.altKey || (editing !== null && e.target instanceof Node && editing.contains(e.target));
  const keep = (e) => { if (!theirs(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick", "contextmenu", "touchstart", "touchend"]) {
    addEventListener(type, keep, { capture: true, passive: false });
  }
  let over = null;
  addEventListener("mousemove", (e) => {
    if (theirs(e) || !(e.target instanceof Element) || e.target === over) return;
    over = e.target;
    const d = describe(over);
    if (d) post({ type: ${JSON.stringify(CARD_FRAME_HOVER)}, ...d });
  }, true);
  addEventListener("click", (e) => {
    if (!theirs(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const d = e.target instanceof Element ? describe(e.target) : null;
      if (d) post({ type: ${JSON.stringify(CARD_FRAME_PICK)}, clicks: e.detail, ...d });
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
    editing = el;
    const end = (kept) => {
      if (editing !== el) return;
      editing = null;
      el.removeEventListener("keydown", key, true);
      el.removeEventListener("blur", blur, true);
      el.removeAttribute("contenteditable");
      if (!kept) { el.textContent = was; return; }
      post({ type: ${JSON.stringify(CARD_FRAME_TEXT)}, selector, was, text: el.textContent });
    };
    const key = (e) => {
      if (e.key === "Escape") { e.preventDefault(); end(false); }
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); end(true); }
    };
    const blur = () => end(true);
    el.addEventListener("keydown", key, true);
    el.addEventListener("blur", blur, true);
    el.setAttribute("contenteditable", "plaintext-only");
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  };
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || typeof m !== "object") return;
    if (m.type === ${JSON.stringify(CARD_FRAME_MODE)}) { pointer = m.pointer === true; over = null; return; }
    const el = typeof m.selector === "string" ? find(m.selector) : null;
    if (!el) return;
    if (m.type === ${JSON.stringify(CARD_FRAME_STYLE)} && Array.isArray(m.edits)) restyle(el, m.edits);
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
