import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { ELEMENT_BY_SCRIPT, findOne, type HtmlEditResult } from "./html-edit";
import { INSTANCE_ATTRIBUTE, PROP_PREFIX, STYLES_ATTRIBUTE, VARIANT_ATTRIBUTE, attribute, parseVariant, wordsOf } from "./library";

/**
 * Components put into a screen's own HTML from the Library panel, and an instance changed there. Each
 * change is the bytes of one element, so the rest of the card stays as the agent wrote it.
 */

export const NOT_AN_INSTANCE = "This element is not a component instance.";
export const HOLDS_NOTHING = "Nothing can go inside this element.";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.ChildNode;

/** Elements whose content is not markup, or that have none: a component never goes inside one. */
const NO_CHILDREN = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
  "script", "style", "template", "textarea", "title", "iframe", "noscript", "select", "option", "svg", "math"]);

/** An instance's markup as the card holds it. */
export const instanceMarkup = (component: string): string => `<div ${INSTANCE_ATTRIBUTE}="${escapeAttribute(component)}"></div>`;

/**
 * `component` as the `at`th element child of the element `into` names, or after its last child when
 * `at` is null or past the end. With `into` null it goes among the page's own elements the same way,
 * and at its end before `</body>` where the file has one, else after everything.
 */
export function insertComponent(html: string, component: string, into: string | null, at: number | null): HtmlEditResult {
  const markup = instanceMarkup(component);
  if (into === null) {
    const body = bodyOf(html);
    const before = at === null ? undefined : body?.childNodes.filter((c): c is Element => "tagName" in c)[at]?.sourceCodeLocation?.startOffset;
    if (before !== undefined) return { ok: true, html: html.slice(0, before) + markup + html.slice(before) };
    const end = body?.sourceCodeLocation?.endTag?.startOffset;
    if (end !== undefined) return { ok: true, html: `${html.slice(0, end)}${markup}\n${html.slice(end)}` };
    return { ok: true, html: `${html}${html === "" || html.endsWith("\n") ? "" : "\n"}${markup}\n` };
  }
  const el = findOne(html, into);
  if (!el) return { ok: false, reason: ELEMENT_BY_SCRIPT };
  if (NO_CHILDREN.has(el.tagName.toLowerCase())) return { ok: false, reason: HOLDS_NOTHING };
  const kids = el.childNodes.filter((c): c is Element => "tagName" in c);
  const before = at === null ? undefined : kids[at];
  const offset = before?.sourceCodeLocation?.startOffset ?? el.sourceCodeLocation?.endTag?.startOffset;
  if (offset === undefined) return { ok: false, reason: ELEMENT_BY_SCRIPT };
  return { ok: true, html: html.slice(0, offset) + markup + html.slice(offset) };
}

/**
 * The axes in `variant` and the texts in `props` changed on the instance; an axis or a text not named
 * stays as the file has it. A prop left empty is taken out, so its slot shows the component's own text. Words the card
 * gave a slot as a child of the instance, which win over a prop, are changed in that child.
 */
export function setInstance(html: string, selector: string, variant: Record<string, string>, props: Record<string, string>): HtmlEditResult {
  const el = findOne(html, selector);
  if (!el) return { ok: false, reason: ELEMENT_BY_SCRIPT };
  if (attribute(el, INSTANCE_ATTRIBUTE) === undefined) return { ok: false, reason: NOT_AN_INSTANCE };
  const held = el.attrs.filter((a) => !a.prefix && a.name.startsWith(PROP_PREFIX)).map((a) => [a.name.slice(PROP_PREFIX.length), a.value] as const);
  const asProps = new Map([...held, ...Object.entries(props)]);
  const edits: { from: number; to: number; text: string }[] = [];
  for (const [name, value] of Object.entries(props)) {
    const [child, another] = el.childNodes.filter((c): c is Element => "tagName" in c && attribute(c, "slot")?.toLowerCase() === name);
    const loc = child?.sourceCodeLocation;
    const words = child && !another ? wordsOf(child) : null;
    if (!loc?.startTag || words === null) continue;
    asProps.delete(name);
    if (value === "") edits.push({ from: loc.startOffset, to: loc.endOffset, text: "" });
    else if (value !== words) edits.push({ from: loc.startTag.endOffset, to: loc.endTag?.startOffset ?? loc.endOffset, text: escapeText(value) });
  }
  let after = html;
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) after = after.slice(0, from) + text + after.slice(to);
  const start = el.sourceCodeLocation!.startTag!;
  const locs = el.sourceCodeLocation!.attrs ?? {};
  const cut = el.attrs
    .filter((a) => !a.prefix && (a.name === VARIANT_ATTRIBUTE || a.name.startsWith(PROP_PREFIX)))
    .map((a) => locs[a.name])
    .filter((l): l is NonNullable<typeof l> => !!l)
    .sort((a, b) => b.startOffset - a.startOffset);
  let tag = html.slice(start.startOffset, start.endOffset);
  for (const l of cut) {
    let from = l.startOffset - start.startOffset;
    while (from > 0 && /\s/.test(tag[from - 1]!)) from--;
    tag = tag.slice(0, from) + tag.slice(l.endOffset - start.startOffset);
  }
  const axes = Object.entries({ ...parseVariant(attribute(el, VARIANT_ATTRIBUTE) ?? ""), ...variant }).filter(([axis, value]) => axis && value);
  const written = [
    ...(axes.length ? [`${VARIANT_ATTRIBUTE}="${escapeAttribute(axes.map(([a, v]) => `${a}=${v}`).join(", "))}"`] : []),
    ...[...asProps].filter(([name, value]) => /^[a-z0-9_-]+$/.test(name) && value !== "").map(([name, value]) => `${PROP_PREFIX}${name}="${escapeAttribute(value)}"`),
  ];
  const close = tag.endsWith("/>") ? tag.length - 2 : tag.length - 1;
  tag = `${tag.slice(0, close).replace(/\s+$/, "")}${written.map((w) => ` ${w}`).join("")}${tag.slice(close)}`;
  return { ok: true, html: after.slice(0, start.startOffset) + tag + after.slice(start.endOffset) };
}

/** Elements and attributes a component's body may not bring into the card, where scripts run. */
const DROPPED = new Set(["script", "link", "meta", "base", "iframe", "frame", "frameset", "object", "embed", "applet", "noscript", "portal"]);

/**
 * The instance replaced by `body`, the component's own markup for its variant, with the instance's
 * slots filled as a page fills them: its children by `slot` name, its `data-prop-*` texts, and the rest
 * into the unnamed slot. What could run is left out, since the card's own markup is the card's to run.
 * Its outer elements name `library`, so the page goes on loading the stylesheet they are drawn with.
 */
export function detachInstance(html: string, selector: string, library: string, body: string): HtmlEditResult {
  const el = findOne(html, selector);
  if (!el) return { ok: false, reason: ELEMENT_BY_SCRIPT };
  if (attribute(el, INSTANCE_ATTRIBUTE) === undefined) return { ok: false, reason: NOT_AN_INSTANCE };
  const loc = el.sourceCodeLocation!;
  const end = loc.endTag?.endOffset ?? loc.startTag!.endOffset;
  const props = new Map(el.attrs.filter((a) => !a.prefix && a.name.startsWith(PROP_PREFIX)).map((a) => [a.name.slice(PROP_PREFIX.length), a.value]));
  // The instance's children as the card wrote them, each serialized from its own bytes.
  const given = new Map<string, string[]>();
  for (const child of el.childNodes) {
    if (child.nodeName === "#comment") continue;
    const name = "tagName" in child ? (attribute(child, "slot") ?? "").toLowerCase() : "";
    const l = child.sourceCodeLocation;
    if (!l) continue;
    given.set(name, [...(given.get(name) ?? []), html.slice(l.startOffset, l.endOffset)]);
  }
  if ((given.get("") ?? []).every((t) => !t.trim())) given.delete("");
  const fragment = parseFragment(body);
  for (const node of fragment.childNodes) if ("tagName" in node) node.attrs.push({ name: STYLES_ATTRIBUTE, value: library });
  fill(fragment, props, given);
  return { ok: true, html: html.slice(0, loc.startOffset) + serialize(fragment) + html.slice(end) };
}

function fill(parent: DefaultTreeAdapterTypes.ParentNode, props: Map<string, string>, given: Map<string, string[]>): void {
  const kept: Node[] = [];
  for (const node of parent.childNodes) {
    if (!("tagName" in node)) { kept.push(node); continue; }
    const tag = node.tagName.toLowerCase();
    if (DROPPED.has(tag)) continue;
    if (tag === "slot") {
      const name = (attribute(node, "name") ?? "").toLowerCase();
      const nodes = given.get(name);
      const text = name ? props.get(name) : undefined;
      let put: Node[];
      if (nodes) { given.delete(name); put = parseFragment(nodes.join("")).childNodes; }
      else if (text !== undefined) put = parseFragment(escapeText(text)).childNodes;
      else { fill(node, props, given); put = node.childNodes; }
      for (const child of put) { child.parentNode = parent; kept.push(child); }
      continue;
    }
    node.attrs = node.attrs.filter((a) => {
      const name = (a.prefix ? `${a.prefix}:${a.name}` : a.name).toLowerCase();
      return !name.startsWith("on") && name !== "srcdoc" && !/^[\s\0-\x1f]*(javascript|vbscript|data:text\/html)/i.test(a.value);
    });
    // An instance inside the component stays an instance, with what the component gave it.
    if (attribute(node, INSTANCE_ATTRIBUTE) === undefined) fill(node, props, given);
    kept.push(node);
  }
  parent.childNodes = kept;
}

/** The page's `<body>` as the parser found it. */
function bodyOf(html: string): Element | null {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const htmlEl = doc.childNodes.find((c): c is Element => "tagName" in c && c.tagName === "html");
  return htmlEl?.childNodes.find((c): c is Element => "tagName" in c && c.tagName === "body") ?? null;
}

const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
