import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { attribute } from "./library";

/**
 * Apple's symbols on a board's Apple-platform screens. A screen writes one as
 *
 *   <span data-symbol="house.fill" data-symbol-weight="bold" data-symbol-scale="large"></span>
 *
 * and the page it is served as draws it from this Mac's own copy, through the app's `symboldraw`
 * helper (apps/desktop/native/SymbolDraw.swift): an alpha mask filled with the text's colour, one em
 * by the symbol's own box, on the text's baseline. The masks exist only in the served page and in this
 * process's memory. They are never written to a board, a library, a log or anywhere else on disk, and
 * whatever takes HTML out of a board takes the card's file, where the element is as written.
 *
 * A page draws symbols only when a library it uses says `"platform": "apple"`. Anywhere else (a web
 * screen, a server with no helper, a name this Mac does not have, a helper that failed) the element is
 * a stand-in: a soft square in the text's colour, titled with the name.
 */

export const SYMBOL_ATTRIBUTE = "data-symbol";
/** Put on a drawn element in the served page only: which of the page's masks it wears. */
export const DRAWN_ATTRIBUTE = "data-symbol-drawn";
const WEIGHTS = new Set(["ultralight", "thin", "light", "regular", "medium", "semibold", "bold", "heavy", "black"]);
const SCALES = new Set(["small", "medium", "large"]);
/** What a symbol's name looks like: lower-case words joined by dots. Anything else is never asked for. */
const NAME = /^[a-z0-9]+(?:\.[a-z0-9]+)*$/;
const NAME_MAX = 100;
/** How long one page waits on the helper before it is served with stand-ins. */
const HELPER_WAIT_MS = 4000;
/** How many unknown names a notice lists. */
const NOTICE_NAMES = 8;

export type SymbolAsk = { name: string; weight: string; scale: string };
/** A symbol's mask, a PNG in base64, and its box and baseline in ems. */
export type DrawnSymbol = { png: string; w: number; h: number; baseline: number };
/**
 * Draws symbols, answering by `askKey`: a mask, or null for a name this Mac does not have. An ask
 * with no answer was not drawn this time (the helper hung or failed).
 */
export type SymbolDrawer = (asks: SymbolAsk[]) => Promise<Map<string, DrawnSymbol | null>>;

export const askKey = (a: SymbolAsk): string => `${a.name}\0${a.weight}\0${a.scale}`;

/**
 * A drawer that starts the helper once for the asks it has not answered before, and keeps every
 * answer in memory while Realm runs. The helper is ended once it has answered, or after `waitMs`.
 */
export function helperDrawer(bin: string, waitMs = HELPER_WAIT_MS): SymbolDrawer {
  const known = new Map<string, DrawnSymbol | null>();
  return async (asks) => {
    const fresh = [...new Map(asks.filter((a) => !known.has(askKey(a))).map((a) => [askKey(a), a])).values()];
    if (fresh.length) for (const [key, drawn] of await runHelper(bin, fresh, waitMs)) known.set(key, drawn);
    return new Map(asks.filter((a) => known.has(askKey(a))).map((a) => [askKey(a), known.get(askKey(a))!]));
  };
}

function runHelper(bin: string, asks: SymbolAsk[], waitMs: number): Promise<Map<string, DrawnSymbol | null>> {
  return new Promise((done) => {
    const answers = new Map<string, DrawnSymbol | null>();
    const child = spawn(bin, [], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    const finish = () => { clearTimeout(timer); child.kill("SIGKILL"); done(answers); };
    const timer = setTimeout(finish, waitMs);
    child.on("error", finish);
    child.on("close", finish);
    child.stdout.on("data", (b: Buffer) => {
      out += b.toString("utf8");
      let end: number;
      while ((end = out.indexOf("\n")) >= 0) {
        const line = out.slice(0, end);
        out = out.slice(end + 1);
        const answer = parseAnswer(line);
        const ask = answer ? asks[answer.id] : undefined;
        if (answer && ask) answers.set(askKey(ask), answer.symbol);
      }
    });
    // A helper that quits before reading makes the write fail with EPIPE; its close ends the wait.
    child.stdin.on("error", () => {});
    child.stdin.end(asks.map((a, id) => JSON.stringify({ id, ...a })).join("\n") + "\n");
  });
}

function parseAnswer(line: string): { id: number; symbol: DrawnSymbol | null } | null {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const { id, symbol } = raw as { id?: unknown; symbol?: unknown };
  if (typeof id !== "number") return null;
  if (symbol === null) return { id, symbol: null };
  const s = symbol as Partial<DrawnSymbol> | undefined;
  const size = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 10;
  if (!s || typeof s.png !== "string" || !/^[A-Za-z0-9+/]+=*$/.test(s.png) || !size(s.w) || !size(s.h) || !size(s.baseline)) return null;
  return { id, symbol: { png: s.png, w: s.w, h: s.h, baseline: s.baseline } };
}

let macDrawer: SymbolDrawer | null | undefined;
/** This Mac's drawer, from the helper the app names in `REALM_SYMBOLDRAW_BIN`, or null where there is none. */
export function macSymbols(): SymbolDrawer | null {
  if (macDrawer === undefined) {
    const bin = process.env.REALM_SYMBOLDRAW_BIN;
    macDrawer = process.platform === "darwin" && bin && existsSync(bin) ? helperDrawer(bin) : null;
  }
  return macDrawer;
}

/* ── In a page ─────────────────────────────────────────────────────────────────────────────────── */

type Element = DefaultTreeAdapterTypes.Element;

/**
 * Every element of the page's markup that names a symbol, in order. A template's content is not
 * walked: it is not drawn.
 */
function symbolElements(html: string): Element[] {
  const out: Element[] = [];
  const visit = (node: DefaultTreeAdapterTypes.ParentNode) => {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      if (attribute(child, SYMBOL_ATTRIBUTE) !== undefined) out.push(child);
      visit(child);
    }
  };
  visit(parse(html, { sourceCodeLocationInfo: true }));
  return out;
}

/** What an element asks for: its name as written, and the weight and scale, regular and medium where it gives none it knows. */
function askOf(el: Element): SymbolAsk {
  const weight = (attribute(el, "data-symbol-weight") ?? "").trim().toLowerCase();
  const scale = (attribute(el, "data-symbol-scale") ?? "").trim().toLowerCase();
  return {
    name: attribute(el, SYMBOL_ATTRIBUTE)!.trim(),
    weight: WEIGHTS.has(weight) ? weight : "regular",
    scale: SCALES.has(scale) ? scale : "medium",
  };
}

const looksLikeName = (name: string): boolean => name.length <= NAME_MAX && NAME.test(name);

const escapeAttribute = (text: string): string => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Every element named: one in-flow box that a flex row never squeezes, a stand-in until a mask is laid over it. */
const BASE_CSS = `[${SYMBOL_ATTRIBUTE}] { display: inline-block; box-sizing: border-box; width: 1em; height: 1em; vertical-align: -0.125em; ` +
  `border-radius: 0.25em; background-color: color-mix(in srgb, currentColor 18%, transparent); flex: none; }`;

const em = (n: number): string => `${Number(n.toFixed(4))}em`;

/** The rule that draws mask `i`: the symbol's own box in ems, its baseline on the text's, filled with the text's colour. */
const maskCss = (i: number, s: DrawnSymbol): string => {
  const url = `url(data:image/png;base64,${s.png})`;
  return `[${DRAWN_ATTRIBUTE}="${i}"] { width: ${em(s.w)}; height: ${em(s.h)}; vertical-align: ${em(-s.baseline)}; border-radius: 0; ` +
    `background-color: currentColor; -webkit-mask: ${url} center / 100% 100% no-repeat; mask: ${url} center / 100% 100% no-repeat; }`;
};

export type PageSymbols = { html: string; css: string; notice: string | null };

/**
 * The page's symbols: each element marked with the mask it wears, or titled with its name as a
 * stand-in, and hidden from a screen reader unless it has a label; the CSS that draws them; and one
 * sentence on what could not be drawn, for an agent. `apple` is whether a library the page uses says
 * it is for Apple's platforms. Only the bytes of each element's start tag change, and the helper is
 * asked once, for every name the page has.
 */
export async function drawSymbols(html: string, apple: boolean, drawer: SymbolDrawer | null): Promise<PageSymbols> {
  const elements = html.includes(SYMBOL_ATTRIBUTE) ? symbolElements(html) : [];
  if (!elements.length) return { html, css: "", notice: null };
  const asks = elements.map(askOf);
  const askable = asks.filter((a) => looksLikeName(a.name));
  let answers = new Map<string, DrawnSymbol | null>();
  let failed = false;
  if (apple && drawer && askable.length) {
    try { answers = await drawer(askable); } catch { failed = true; }
    if (askable.some((a) => !answers.has(askKey(a)))) failed = true;
  }

  const masks = new Map<string, number>();
  let css = BASE_CSS;
  const splices: { at: number; text: string }[] = [];
  elements.forEach((el, n) => {
    const ask = asks[n]!;
    const drawn = answers.get(askKey(ask));
    const has = (name: string) => attribute(el, name) !== undefined;
    let added = "";
    if (drawn) {
      let i = masks.get(askKey(ask));
      if (i === undefined) {
        masks.set(askKey(ask), (i = masks.size));
        css += `\n${maskCss(i, drawn)}`;
      }
      added += ` ${DRAWN_ATTRIBUTE}="${i}"`;
    } else if (!has("title")) {
      added += ` title="${escapeAttribute(ask.name)}"`;
    }
    if (has("aria-label") || has("aria-labelledby")) { if (!has("role")) added += ` role="img"`; }
    else if (!has("aria-hidden")) added += ` aria-hidden="true"`;
    // Right after the tag's name, so what Realm adds comes before anything of the same name the card wrote.
    const start = el.sourceCodeLocation?.startTag;
    if (start && added) splices.push({ at: start.startOffset + 1 + el.tagName.length, text: added });
  });
  let out = html;
  for (const s of splices.sort((a, b) => b.at - a.at)) out = out.slice(0, s.at) + s.text + out.slice(s.at);

  return { html: out, css, notice: noticeOf(asks, answers, { apple, drawer: drawer !== null, failed }) };
}

function noticeOf(asks: SymbolAsk[], answers: Map<string, DrawnSymbol | null>, o: { apple: boolean; drawer: boolean; failed: boolean }): string | null {
  if (!o.apple) return "Apple's symbols are drawn only on a screen that uses an Apple-platform library, such as iphone, so this screen's data-symbol elements are stand-ins.";
  if (!o.drawer) return "Apple's symbols are drawn only by Realm's app on a Mac, so this screen's data-symbol elements are stand-ins here.";
  const unknown = [...new Set(asks.filter((a) => !looksLikeName(a.name) || answers.get(askKey(a)) === null).map((a) => a.name))];
  const parts: string[] = [];
  if (unknown.length) {
    const named = unknown.slice(0, NOTICE_NAMES).map((n) => JSON.stringify(n)).join(", ");
    parts.push(`This Mac has no symbol named ${named}${unknown.length > NOTICE_NAMES ? ` and ${unknown.length - NOTICE_NAMES} more` : ""}, so ${unknown.length === 1 ? "it is" : "they are"} drawn as a stand-in.`);
  }
  if (o.failed) parts.push("Realm could not ask this Mac for some symbols this time, so they are stand-ins until the screen is drawn again.");
  return parts.join(" ") || null;
}
