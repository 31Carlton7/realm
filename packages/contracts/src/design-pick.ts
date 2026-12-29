import { PICK_SELECTOR_MAX } from "./browser-agent";

/**
 * How the inspector names an element's size on one axis: `Fill` when it spans its parent's content
 * box, `Hug` when it is as big as its content, otherwise its pixels. Width asks Fill first, because a
 * block fills across by default; height asks Hug first, because a block is as tall as its content,
 * and a parent sized by its only child would otherwise read every such child as Fill.
 */
export const AXIS_SIZE_JS = `function axisSize(axis, size, parentContent, fitted) {
  const near = (a, b) => Math.abs(a - b) < 0.5;
  const fill = parentContent > 0 && near(size, parentContent);
  const hug = near(size, fitted);
  if (axis === "width" ? fill : fill && !hug) return "Fill";
  if (hug) return "Hug";
  return String(Math.round(size * 10) / 10);
}`;

/**
 * The page-side half of a pick: a CSS path, the collapsed text, the markup and the live rect, read
 * off the node in one round trip.
 *
 * The path prefers a test hook, then an id, and otherwise walks up composing `:nth-of-type` segments
 * — checking `querySelectorAll(...).length === 1` at every level so it stops at the shortest path
 * that is actually unambiguous, and only reaching the document element when nothing shorter is. A
 * class-based path was rejected: CSS-in-JS class names are content-hashed, so a selector built from
 * them names this build of the page rather than the element.
 *
 * Evaluated in the page's own world, like `readPageText` and the action ring. A page that has
 * replaced `querySelectorAll` can lie about all of it, which is why the result is treated as page
 * text everywhere downstream and why `ref` — which the page cannot influence — stays the handle
 * anything acts through.
 *
 * Here in contracts because two callers run it: the browser pane through CDP with `this` as the picked
 * node (`main/browser-agent.ts`), and a board's screen card from its own first script on a clicked
 * element (`server/canvas/card-page.ts`). Same reading, same `BrowserInspection`.
 */
export const PICK_DETAIL_JS = `function () {
  const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
  const esc = (v) => (self.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/[^\\w-]/g, (c) => "\\\\" + c));
  const hook = (node) => {
    for (const a of ["data-testid", "data-test-id", "data-test", "data-cy"]) {
      const v = node.getAttribute(a);
      if (v) return "[" + a + '="' + v.replace(/["\\\\]/g, "\\\\$&") + '"]';
    }
    return node.id ? "#" + esc(node.id) : null;
  };
  const segment = (node) => {
    const parent = node.parentElement;
    if (!parent) return node.localName;
    let total = 0, index = 0;
    for (const sib of parent.children) if (sib.localName === node.localName) { total++; if (sib === node) index = total; }
    return total > 1 ? node.localName + ":nth-of-type(" + index + ")" : node.localName;
  };
  const pathFor = (element) => {
    const parts = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const anchor = hook(node);
      if (anchor && unique(anchor)) return [anchor, ...parts].join(" > ");
      parts.unshift(segment(node));
      if (unique(parts.join(" > "))) return parts.join(" > ");
    }
    return "";
  };
  const selector = pathFor(this);
  const parents = [];
  for (let node = this.parentElement; node; node = node.parentElement) {
    parents.unshift(pathFor(node).slice(0, ${PICK_SELECTOR_MAX}));
    if (node === document.body) break;
  }
  if (parents.length > 100) parents.splice(1, parents.length - 100);
  const style = getComputedStyle(this);
  const read = (name) => style.getPropertyValue(name).slice(0, 300);
  const readSource = (file, line, column) => {
    if (typeof file !== "string" || !file.trim() || file.length > 1024 || !Number.isSafeInteger(+line) || +line < 1) return null;
    return { file, line: +line, column: Number.isSafeInteger(+column) && +column > 0 ? +column : null };
  };
  let source = readSource(this.getAttribute("data-source-file"), this.getAttribute("data-source-line"), this.getAttribute("data-source-column"));
  if (!source) {
    const explicit = this.getAttribute("data-source")?.match(/^(.+?):(\\d+)(?::(\\d+))?$/);
    if (explicit) source = readSource(explicit[1], explicit[2], explicit[3]);
  }
  let debugStack;
  if (!source) {
    const reactKey = Object.keys(this).find((k) => k.startsWith("__reactFiber$"));
    const fiber = reactKey ? this[reactKey] : null;
    const debug = fiber?._debugSource;
    if (debug) source = readSource(debug.fileName, debug.lineNumber, debug.columnNumber);
    if (!source && typeof fiber?._debugStack?.stack === "string") debugStack = fiber._debugStack.stack.slice(0, 4096);
  }
  const box = this.getBoundingClientRect();
  const parent = this.parentElement;
  const parentBox = parent ? parent.getBoundingClientRect() : null;
  const parentStyle = parent ? getComputedStyle(parent) : null;
  const inset = (a, b) => ["padding-" + a, "padding-" + b, "border-" + a + "-width", "border-" + b + "-width"]
    .reduce((sum, name) => sum + (parseFloat(parentStyle.getPropertyValue(name)) || 0), 0);
  // The content's own size, read by sizing the element to max-content, with no max, for one
  // synchronous layout and putting its style attribute back exactly before anything paints. So text
  // wrapped at a max-width reads as its width and not as Hug.
  const fitted = (axis) => {
    const before = this.getAttribute("style");
    this.style.setProperty(axis, "max-content", "important");
    this.style.setProperty("max-" + axis, "none", "important");
    this.style.setProperty("flex-grow", "0", "important");
    const size = this.getBoundingClientRect()[axis];
    if (before === null) this.removeAttribute("style"); else this.setAttribute("style", before);
    return size;
  };
  const axisSize = ${AXIS_SIZE_JS};
  const sizeOf = (axis) => axisSize(axis, box[axis],
    parentBox ? parentBox[axis] - (axis === "width" ? inset("left", "right") : inset("top", "bottom")) : 0, fitted(axis));
  return {
    selector,
    debugStack,
    inspection: {
      parents,
      source,
      styles: {
        type: { family: read("font-family"), size: read("font-size"), weight: read("font-weight"), leading: read("line-height"), tracking: read("letter-spacing"), align: read("text-align") },
        colour: { ink: read("color"), fill: read("background-color") },
        spacing: { padding: read("padding"), margin: read("margin") },
        layout: {
          display: read("display"), direction: read("flex-direction"), wrap: read("flex-wrap"), gap: read("gap"),
          justify: read("justify-content"), align: read("align-items"), width: sizeOf("width"), height: sizeOf("height"),
        },
        shape: {
          radius: read("border-radius"), border: ["top", "right", "bottom", "left"].map((side) => read("border-" + side)),
          opacity: read("opacity"), shadow: style.getPropertyValue("box-shadow").slice(0, 1000),
        },
      },
      leaf: this.children.length === 0,
    },
    text: (this.innerText || this.textContent || "").replace(/\\s+/g, " ").trim(),
    html: this.outerHTML || "",
    rect: { x: box.x, y: box.y, w: box.width, h: box.height },
  };
}`;
