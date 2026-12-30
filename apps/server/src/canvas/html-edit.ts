import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { DESIGN_EDIT_PROPS, type DesignEdit } from "@realm/contracts";
import { INSTANCE_ATTRIBUTE } from "./library";

/**
 * Edits made in a screen card (a style from the inspector, a text typed in place), written into the
 * card's own HTML. The element is found in the source by the selector the page reported, and only
 * the bytes of its `style` attribute or of its text run change, so the agent's formatting stays and a
 * diff of the card reads as the one edit.
 *
 * The selector comes from the page and was built on the live document (`PICK_DETAIL_JS`): an id, a
 * test hook, or `tag:nth-of-type(n)` steps. Here it is matched against the parsed source, never run.
 * An element the source does not have, or has more than once, was made or moved by the page's script,
 * and the edit is refused with a line saying so.
 */

export const MADE_BY_SCRIPT = "This text is made by the page's script; ask the agent to change it.";
export const ELEMENT_BY_SCRIPT = "This element is made by the page's script; ask the agent to change it.";
export const MORE_THAN_TEXT = "This element holds more than text; ask the agent to change it.";
export const NOT_A_STYLE = "Realm changes only the inspector's own properties here.";
export const IN_COMPONENT = "This is part of a component from a library; change the component, or the instance's data-prop- values in the card.";

export type HtmlEditResult = { ok: true; html: string } | { ok: false; reason: string };

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const EDITABLE = new Set<string>(DESIGN_EDIT_PROPS);
const NOT_TEXT = new Set(["script", "style", "template"]);

/** Each inspector edit, set in the element's `style` attribute; an empty value takes the property out. */
export function setStyles(html: string, selector: string, edits: DesignEdit[]): HtmlEditResult {
  const styles = edits.filter((e) => e.prop !== "text");
  if (styles.some((e) => !EDITABLE.has(e.prop) || /[;{}<>\n\r]/.test(e.value))) return { ok: false, reason: NOT_A_STYLE };
  const el = findOne(html, selector);
  if (!el) return { ok: false, reason: ELEMENT_BY_SCRIPT };
  const start = el.sourceCodeLocation!.startTag!;
  const attr = el.attrs.find((a) => a.name === "style" && !a.prefix);
  const loc = attr ? el.sourceCodeLocation!.attrs?.style : undefined;

  const declarations = attr ? declarationsOf(attr.value) : [];
  for (const { prop, value } of styles) {
    const at = declarations.findIndex((d) => d.split(":")[0]!.trim().toLowerCase() === prop);
    if (!value.trim()) { if (at >= 0) declarations.splice(at, 1); continue; }
    if (at >= 0) declarations[at] = `${prop}: ${value.trim()}`;
    else declarations.push(`${prop}: ${value.trim()}`);
  }
  const written = declarations.length ? `style="${escapeAttribute(declarations.join("; "))}"` : "";

  if (loc) {
    // Taken out with the space before it, so `<p style="x">` becomes `<p>`.
    let from = loc.startOffset;
    if (!written) while (from > 0 && /\s/.test(html[from - 1]!)) from--;
    return { ok: true, html: html.slice(0, from) + written + html.slice(loc.endOffset) };
  }
  if (!written) return { ok: true, html };
  const close = html.slice(start.startOffset, start.endOffset).endsWith("/>") ? start.endOffset - 2 : start.endOffset - 1;
  return { ok: true, html: `${html.slice(0, close)} ${written}${html.slice(close)}` };
}

/**
 * The element's text, retyped in place. `was` is the text the page showed before the edit: when the
 * source does not say the same, the page's script wrote it, and writing the source would not change
 * what is seen.
 */
export function setText(html: string, selector: string, was: string, text: string): HtmlEditResult {
  const el = findOne(html, selector);
  if (!el) return { ok: false, reason: MADE_BY_SCRIPT };
  if (isInstance(el)) return { ok: false, reason: IN_COMPONENT };
  if (NOT_TEXT.has(el.tagName) || el.childNodes.some((c) => "tagName" in c)) return { ok: false, reason: MORE_THAN_TEXT };
  const runs = el.childNodes.filter((c): c is DefaultTreeAdapterTypes.TextNode => c.nodeName === "#text");
  if (el.childNodes.length > runs.length || runs.length > 1) return { ok: false, reason: MORE_THAN_TEXT };
  const run = runs[0];
  if (collapse(run?.value ?? "") !== collapse(was)) return { ok: false, reason: MADE_BY_SCRIPT };

  const typed = escapeText(text.trim());
  if (!run) {
    const at = el.sourceCodeLocation!.startTag!.endOffset;
    return { ok: true, html: html.slice(0, at) + typed + html.slice(at) };
  }
  const { startOffset, endOffset } = run.sourceCodeLocation!;
  const raw = html.slice(startOffset, endOffset);
  // The source's own space around the run stays: an indented `\n    Save\n  ` keeps its indent.
  const lead = /^\s*/.exec(raw)![0];
  const trail = raw.length > lead.length ? /\s*$/.exec(raw)![0] : "";
  return { ok: true, html: html.slice(0, startOffset) + lead + typed + trail + html.slice(endOffset) };
}

/** The element's text as the source has it, when it holds one run of text and nothing else; null otherwise. */
export function textOf(html: string, selector: string): string | null {
  const el = findOne(html, selector);
  if (!el || NOT_TEXT.has(el.tagName) || el.childNodes.some((c) => c.nodeName !== "#text") || el.childNodes.length > 1) return null;
  return collapse((el.childNodes[0] as DefaultTreeAdapterTypes.TextNode | undefined)?.value ?? "");
}

/** Where the named element's start tag (`tag`) or content (`inner`) lies in the source: what an edit
 *  changed, and where its undo puts the earlier bytes back. Null when the selector names no one element. */
export function partOf(html: string, selector: string, part: "tag" | "inner"): { from: number; to: number } | null {
  const loc = findOne(html, selector)?.sourceCodeLocation;
  if (!loc?.startTag) return null;
  if (part === "tag") return { from: loc.startTag.startOffset, to: loc.startTag.endOffset };
  return loc.endTag ? { from: loc.startTag.endOffset, to: loc.endTag.startOffset } : null;
}

/**
 * An instance's element (`data-rc`): its own style is the card's, and its text is what the component
 * draws. What it holds in the file is the card's markup, which the component's slots show, so that is
 * edited like any other.
 */
const isInstance = (el: Element): boolean => el.attrs.some((a) => a.name === INSTANCE_ATTRIBUTE && !a.prefix);

const collapse = (s: string): string => s.replace(/\s+/g, " ").trim();
const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** A style attribute's declarations as written, split on the semicolons outside brackets and quotes. */
function declarationsOf(style: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = "", from = 0;
  for (let i = 0; i < style.length; i++) {
    const c = style[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === "\"" || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) { out.push(style.slice(from, i)); from = i + 1; }
  }
  out.push(style.slice(from));
  return out.map((d) => d.trim()).filter(Boolean);
}

/* ── Selectors ─────────────────────────────────────────────────────────────────────────────────── */

/** One step of a picked selector: an element name with its place among siblings of that name, an id,
 *  or an attribute's exact value. */
type Step = { tag: string; nth: number | null } | { id: string } | { attr: string; value: string };

/** The one element of the source the selector names, or null when it names none or several. */
export function findOne(html: string, selector: string): Element | null {
  const steps = parseSelector(selector);
  if (!steps) return null;
  const found: Element[] = [];
  const visit = (node: ParentNode) => {
    for (const child of node.childNodes) {
      if (!("tagName" in child)) continue;
      if (matchesUp(child, steps, steps.length - 1)) found.push(child);
      visit(child);
    }
  };
  visit(parse(html, { sourceCodeLocationInfo: true }));
  return found.length === 1 && found[0]!.sourceCodeLocation?.startTag ? found[0]! : null;
}

function matchesUp(el: Element, steps: Step[], i: number): boolean {
  if (!matches(el, steps[i]!)) return false;
  if (i === 0) return true;
  const parent = el.parentNode;
  return !!parent && "tagName" in parent && matchesUp(parent, steps, i - 1);
}

function matches(el: Element, step: Step): boolean {
  if ("id" in step) return el.attrs.some((a) => a.name === "id" && !a.prefix && a.value === step.id);
  if ("attr" in step) return el.attrs.some((a) => a.name === step.attr && !a.prefix && a.value === step.value);
  if (el.tagName.toLowerCase() !== step.tag) return false;
  if (step.nth === null) return true;
  const same = (el.parentNode?.childNodes ?? []).filter((c): c is Element => "tagName" in c && c.tagName.toLowerCase() === step.tag);
  return same.indexOf(el) + 1 === step.nth;
}

/** `a > b:nth-of-type(2) > #id`, in the forms the picker writes, or null for anything else. */
export function parseSelector(selector: string): Step[] | null {
  const steps: Step[] = [];
  let i = 0;
  while (i < selector.length) {
    if (steps.length > 0) {
      if (!selector.startsWith(" > ", i)) return null;
      i += 3;
    }
    const c = selector[i];
    if (c === "#") {
      const id = readIdent(selector, i + 1);
      if (!id || !id.value) return null;
      steps.push({ id: id.value });
      i = id.end;
    } else if (c === "[") {
      const m = /^\[([a-z][a-z0-9-]*)="/.exec(selector.slice(i));
      if (!m) return null;
      let j = i + m[0].length, value = "";
      while (j < selector.length && selector[j] !== "\"") {
        if (selector[j] === "\\") j++;
        value += selector[j] ?? "";
        j++;
      }
      if (selector.slice(j, j + 2) !== "\"]") return null;
      steps.push({ attr: m[1]!, value });
      i = j + 2;
    } else {
      const m = /^([a-zA-Z][a-zA-Z0-9-]*)(?::nth-of-type\((\d+)\))?/.exec(selector.slice(i));
      if (!m) return null;
      steps.push({ tag: m[1]!.toLowerCase(), nth: m[2] ? Number(m[2]) : null });
      i += m[0].length;
    }
  }
  return steps.length ? steps : null;
}

/** A CSS identifier as `CSS.escape` writes it: `\` before a character, or `\` hex digits and one space. */
function readIdent(s: string, from: number): { value: string; end: number } | null {
  let value = "";
  let i = from;
  while (i < s.length && s[i] !== " ") {
    if (s[i] !== "\\") { value += s[i]; i++; continue; }
    const hex = /^[0-9a-fA-F]{1,6}/.exec(s.slice(i + 1));
    if (hex) {
      value += String.fromCodePoint(parseInt(hex[0], 16));
      i += 1 + hex[0].length;
      // CSS.escape always ends a hex escape with one space, so `#\31  > p` is id "1" then ` > `.
      if (s[i] === " ") i++;
      continue;
    }
    if (i + 1 >= s.length) return null;
    value += s[i + 1];
    i += 2;
  }
  return { value, end: i };
}
