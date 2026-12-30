import { parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;

/** What Figma's SVG export draws with. Anything else (script, foreignObject, a, iframe, style) is dropped. */
const KEPT_ELEMENTS = new Set([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "defs", "lineargradient",
  "radialgradient", "stop", "clippath", "mask", "pattern", "use", "symbol", "image", "title", "desc", "text", "tspan",
  "filter", "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite", "feflood", "fegaussianblur", "femerge",
  "femergenode", "femorphology", "feoffset", "fedropshadow", "fefunca", "fefuncr", "fefuncg", "fefuncb",
]);

const PICTURE_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]*$/i;
/** A `url(...)` that points anywhere but at an element of the same SVG. */
const OUTSIDE_URL = /url\(\s*['"]?\s*(?!#)/i;

/**
 * Figma's SVG of a node, cut down to drawing: no scripts, event handlers, `foreignObject`, styles or
 * links out. A reference may point only inside the SVG, and a picture only at PNG, JPEG, GIF or WebP
 * data. Null when there is no `<svg>` in it.
 */
export function cleanSvg(text: string): string | null {
  const fragment = parseFragment(text);
  const root = fragment.childNodes.find((n): n is Element => "tagName" in n && n.tagName.toLowerCase() === "svg");
  if (!root) return null;
  cleanElement(root);
  if (!root.attrs.some((a) => a.name === "xmlns" && !a.prefix)) root.attrs.unshift({ name: "xmlns", value: "http://www.w3.org/2000/svg" });
  // HTML's serializer writes a no-break space as `&nbsp;`, which XML does not know.
  return serialize({ ...fragment, childNodes: [root] }).replace(/&nbsp;/g, "&#160;");
}

function cleanElement(el: Element): void {
  el.attrs = el.attrs.filter((a) => {
    const name = a.name.toLowerCase();
    if (name.startsWith("on")) return false;
    if (name === "href") return a.value.trim().startsWith("#") || (el.tagName.toLowerCase() === "image" && PICTURE_DATA.test(a.value.trim()));
    if (name === "style" && /@import|expression\s*\(|javascript:/i.test(a.value)) return false;
    return !OUTSIDE_URL.test(a.value);
  });
  const kept: ChildNode[] = [];
  for (const child of el.childNodes) {
    if (child.nodeName === "#comment") continue;
    if (!("tagName" in child)) { kept.push(child); continue; }
    if (!KEPT_ELEMENTS.has(child.tagName.toLowerCase())) continue;
    cleanElement(child);
    kept.push(child);
  }
  el.childNodes = kept;
}

/** The size an SVG says it is drawn at: its `width` and `height`, else its `viewBox`. */
export function svgSize(svg: string): { width: number; height: number } | null {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0];
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const width = Number.parseFloat(attr("width") ?? "");
  const height = Number.parseFloat(attr("height") ?? "");
  if (width > 0 && height > 0) return { width, height };
  const box = (attr("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  return box.length === 4 && box[2]! > 0 && box[3]! > 0 ? { width: box[2]!, height: box[3]! } : null;
}
