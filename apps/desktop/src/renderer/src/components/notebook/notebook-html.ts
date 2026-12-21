import DOMPurify from "dompurify";
import { mediaUrl } from "@realm/contracts";
import { ALLOWED_URI, renderMarkdown } from "../../panes/session/Markdown";
import { renderTex } from "../../panes/session/rich/math";
import { TABLE_TOOLS_HTML, keepTableWords } from "../table-tools";

/**
 * A notebook's markup, made safe to draw. A notebook is a file from anywhere, so its markdown cells and
 * its `text/html` outputs are untrusted: no script, no frame, no form, no handler, no stylesheet and no
 * inline style, so what is left is drawn in Realm's own type and colours. A picture is drawn only from
 * the bytes in the notebook (`data:`), or, for a markdown cell, from a file beside the notebook; a
 * remote one is never fetched and reads as its alt text.
 *
 * An instance of its own, so its hooks never reach the transcript's sanitizer.
 */
const purify = DOMPurify(window);

const FORBID_TAGS = ["script", "style", "iframe", "object", "embed", "form", "link", "base", "meta"];

/* KaTeX lays a formula out with inline heights, depths and margins, and a markdown cell's math is
   KaTeX's markup with `trust` off. Those properties, and no others, are kept inside a formula; a
   position, a background picture or anything else written into a cell's own HTML goes. */
const KATEX_STYLE = new Set([
  "height", "width", "min-width", "vertical-align", "top", "margin-left", "margin-right", "margin-top", "margin-bottom",
  "padding-left", "border-bottom-width", "border-top-width", "border-right-width", "border-right-style", "color",
]);

function katexStyle(value: string): string {
  return value.split(";").map((d) => d.trim()).filter((d) => {
    const prop = d.slice(0, d.indexOf(":")).trim().toLowerCase();
    return KATEX_STYLE.has(prop) && !/url\(|expression|var\(/i.test(d);
  }).join(";");
}

purify.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName !== "style") return;
  const kept = node.parentElement?.closest(".katex") || (node as Element).classList?.contains("katex") ? katexStyle(data.attrValue) : "";
  if (kept) data.attrValue = kept;
  else data.keepAttr = false;
});
// Links open in the OS browser, as the transcript's do.
purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); }
});

/** Where a markdown cell's relative pictures may come from: the notebook's own folder, absolute. */
export type PictureRoot = string | null;

/** `figs/a.png` against the notebook's folder, or null when it is not a path inside that folder. */
export function pictureInFolder(src: string, folder: PictureRoot): string | null {
  if (!folder || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) return null;
  let raw: string;
  try { raw = decodeURIComponent(src.split(/[?#]/)[0]!); } catch { return null; }
  const base = folder.replace(/\/+$/, "");
  const parts: string[] = [];
  for (const part of (raw.startsWith("/") ? raw : `${base}/${raw}`).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop(); else parts.push(part);
  }
  const path = `/${parts.join("/")}`;
  return path.startsWith(`${base}/`) ? path : null;
}

/** Each `<img>` that is not `data:` becomes the picture beside the notebook it names, or its alt text. */
function settlePictures(root: ParentNode, folder: PictureRoot): void {
  const doc = (root as Node).ownerDocument ?? document;
  // A local picture the markdown renderer parked for the transcript's player (`md-media.ts`).
  for (const ref of Array.from(root.querySelectorAll<HTMLElement>(".md-media-ref"))) {
    const img = doc.createElement("img");
    img.setAttribute("src", ref.dataset["mediaPath"] ?? "");
    img.setAttribute("alt", ref.dataset["mediaAlt"] ?? "");
    ref.replaceWith(img);
  }
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const src = img.getAttribute("src") ?? "";
    if (/^data:image\//i.test(src)) continue;
    const path = pictureInFolder(src, folder);
    if (path) { img.setAttribute("src", mediaUrl(path)); continue; }
    const alt = img.getAttribute("alt") ?? "";
    if (alt) img.replaceWith(doc.createTextNode(alt)); else img.remove();
  }
  for (const img of Array.from(root.querySelectorAll("img"))) {
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
  }
}

/** A table is one card wherever it is drawn: the transcript's frame, card and scroller round it. */
function cardTables(root: ParentNode): void {
  const doc = (root as Node).ownerDocument ?? document;
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.closest(".md-table")) continue;
    const frame = doc.createElement("div");
    frame.className = "md-table-frame";
    frame.innerHTML = TABLE_TOOLS_HTML;
    const card = frame.appendChild(doc.createElement("div"));
    card.className = "md-table";
    const wrap = card.appendChild(doc.createElement("div"));
    wrap.className = "md-scroll";
    table.removeAttribute("border");
    table.replaceWith(frame);
    wrap.appendChild(table);
    keepTableWords(table);
  }
}

const serialize = (fragment: DocumentFragment): string => {
  const box = document.createElement("div");
  box.appendChild(fragment);
  return box.innerHTML;
};

/** A `text/html` output: the HTML profile alone, no inline style anywhere, pictures only from `data:`. */
export function notebookHtml(html: string): string {
  const fragment = purify.sanitize(html, {
    USE_PROFILES: { html: true }, FORBID_TAGS, FORBID_ATTR: ["style"], ADD_ATTR: ["target"],
    ALLOWED_URI_REGEXP: ALLOWED_URI, RETURN_DOM_FRAGMENT: true,
  });
  settlePictures(fragment, null);
  cardTables(fragment);
  return serialize(fragment);
}

/** `attachment:chart.png` in a cell's markdown, as the `data:` URL of the picture the cell carries. */
export function withAttachments(source: string, attachments: Record<string, Record<string, string>>): string {
  if (!source.includes("attachment:")) return source;
  return source.replace(/attachment:([^\s)"'>]+)/g, (whole, name: string) => {
    let key = name;
    try { key = decodeURIComponent(name); } catch { /* the name as written */ }
    const bundle = attachments[key] ?? attachments[name];
    const mime = bundle && Object.keys(bundle).find((m) => m.startsWith("image/"));
    if (!bundle || !mime) return whole;
    const data = bundle[mime]!;
    return mime === "image/svg+xml" ? svgDataUrl(data) : `data:${mime};base64,${data.replace(/\s+/g, "")}`;
  });
}

/** A markdown cell (or a `text/markdown` output): the transcript's renderer, math included, then held
 *  to the notebook's rules. */
export function notebookMarkdown(source: string, attachments: Record<string, Record<string, string>> = {}, folder: PictureRoot = null): string {
  const fragment = purify.sanitize(renderMarkdown(withAttachments(source, attachments)), {
    USE_PROFILES: { html: true, mathMl: true, svg: true }, FORBID_TAGS, ADD_ATTR: ["target", "contenteditable"],
    ALLOWED_URI_REGEXP: ALLOWED_URI, RETURN_DOM_FRAGMENT: true,
  });
  settlePictures(fragment, folder);
  return serialize(fragment);
}

/** A `text/latex` output, typeset as a display formula. Undefined while KaTeX is still loading. */
export function notebookLatex(tex: string): string | null | undefined {
  const body = tex.trim().replace(/^\$\$?([\s\S]*?)\$?\$$/, "$1").trim();
  const html = renderTex(body, true);
  if (!html) return html;
  return serialize(purify.sanitize(`<div class="math-display">${html}</div>`, {
    USE_PROFILES: { html: true, mathMl: true, svg: true }, FORBID_TAGS, RETURN_DOM_FRAGMENT: true,
  }));
}

/** An SVG output as a picture, so nothing inside it can run. */
export function svgDataUrl(svg: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(svg)) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
