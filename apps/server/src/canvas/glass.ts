/**
 * Glass for a screen: any element with `data-glass` is drawn as a pane of glass that bends what is
 * behind it at its edge. Realm adds this to a served page that has such an element, in the card or in
 * a component, since a component cannot bring a script of its own.
 *
 * The bend is a displacement map drawn for the element's own size and corner radius, used as a
 * `backdrop-filter`, with a tint and a lit rim on top. The numbers were measured against the system's
 * glass and are the defaults; a screen changes them with custom properties on the element or above it:
 * `--glass-bend` (36), `--glass-bezel` (22, at most 0.45 of the height) and `--glass-tint` (0.36).
 *
 * What the element is given here loses to the screen's own rules, so a bar can still be `position: fixed`.
 *
 * The face is flat until the script runs, and flat for as long as Reduce Transparency is on. `data-mode="dark"`
 * on the element or above it makes it dark glass. Everything is drawn inside the page: no network.
 */

export const GLASS_ATTRIBUTE = "data-glass";
/** On the document element once the script has drawn the maps, so the face may let the backdrop through. */
const GLASS_ON = "data-glass-on";

export const hasGlass = (html: string): boolean => /<[^>]*\sdata-glass(?=[\s=/>])/i.test(html);

const DARK = `:is([data-mode="dark"] [data-glass], [data-glass][data-mode="dark"])`;

export const GLASS_CSS = `
:where([data-glass]) { position: relative; isolation: isolate; box-shadow: 0 8px 15px rgb(0 0 0 / 0.035), 0 1px 2px rgb(0 0 0 / 0.03); }
[data-glass]::before { content: ""; position: absolute; inset: 0; border-radius: inherit; z-index: -1; pointer-events: none;
  background: linear-gradient(to bottom, rgb(255 255 255 / 0.34), rgb(255 255 255 / 0.08) 50%, rgb(0 0 0 / 0.015)), rgb(247 247 247 / 0.94);
  box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 0.17), inset 0 1px 0.5px rgb(255 255 255 / 0.95), inset 0 -1px 1px rgb(255 255 255 / 0.6),
    inset 1.25px 0 1px -0.75px rgb(255 255 255 / 0.9), inset -1.25px 0 1px -0.75px rgb(255 255 255 / 0.9), inset 0 -14px 16px -14px rgb(0 0 0 / 0.07); }
[${GLASS_ON}] [data-glass]::before {
  background: linear-gradient(to bottom, rgb(255 255 255 / 0.34), rgb(255 255 255 / 0.08) 50%, rgb(0 0 0 / 0.015)), rgb(242 242 242 / var(--glass-tint, 0.36)); }
:where(${DARK}) { box-shadow: 0 8px 18px rgb(0 0 0 / 0.22), 0 1px 2px rgb(0 0 0 / 0.2); }
${DARK}::before {
  background: linear-gradient(to bottom, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.02) 50%, rgb(0 0 0 / 0.06)), rgb(34 34 36 / 0.94);
  box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.16), inset 0 1px 0.5px rgb(255 255 255 / 0.3), inset 0 -1px 1px rgb(255 255 255 / 0.08),
    inset 1.25px 0 1px -0.75px rgb(255 255 255 / 0.22), inset -1.25px 0 1px -0.75px rgb(255 255 255 / 0.22), inset 0 -14px 16px -14px rgb(0 0 0 / 0.3); }
[${GLASS_ON}] ${DARK}::before {
  background: linear-gradient(to bottom, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.02) 50%, rgb(0 0 0 / 0.06)), rgb(28 28 30 / var(--glass-tint, 0.36)); }
@media (prefers-reduced-transparency: reduce) {
  [data-glass] { backdrop-filter: none !important; }
  [data-glass]::before { background: rgb(247 247 247 / 0.94) !important; }
  ${DARK}::before { background: rgb(34 34 36 / 0.94) !important; }
}`;

/**
 * Draws and keeps the maps: one SVG filter for each size, corner and setting in use, redrawn as an
 * element changes size, setting or mode, and made for one that arrives later.
 */
export const GLASS_JS = `(() => {
  const NS = "http://www.w3.org/2000/svg";
  const number = (style, name, fallback) => { const v = parseFloat(style.getPropertyValue(name)); return Number.isFinite(v) ? v : fallback; };
  // Which way each pixel of the edge pulls what is behind it: red is x, green is y, 128 is no pull.
  const map = (w, h, radius, bezel) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d"), img = g.createImageData(w, h), r = Math.min(radius, w / 2, h / 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      let nx = 0, ny = 0, d;
      if (qx > 0 && qy > 0) { const len = Math.hypot(qx, qy); d = r - len; nx = Math.sign(px) * qx / len; ny = Math.sign(py) * qy / len; }
      else if (qx > qy) { d = r - qx; nx = Math.sign(px); }
      else { d = r - qy; ny = Math.sign(py); }
      const t = d >= 0 && d < bezel ? 1 - d / bezel : 0, k = t * t, i = (y * w + x) * 4;
      img.data[i] = 128 + Math.round(-nx * k * 127); img.data[i + 1] = 128 + Math.round(-ny * k * 127); img.data[i + 2] = 128; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  };
  let defs = null;
  const filters = new Map();
  const filterFor = (w, h, radius, bend, bezel) => {
    const key = [w, h, radius, bend, bezel].join(" ");
    if (filters.has(key)) return filters.get(key);
    if (!defs) {
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
      defs = document.createElementNS(NS, "defs");
      svg.append(defs);
      document.documentElement.append(svg);
    }
    const id = "realm-glass-" + filters.size;
    const f = document.createElementNS(NS, "filter");
    for (const [k, v] of [["id", id], ["x", "0"], ["y", "0"], ["width", "1"], ["height", "1"], ["primitiveUnits", "userSpaceOnUse"], ["color-interpolation-filters", "sRGB"]]) f.setAttribute(k, v);
    const part = (name, attrs) => { const p = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v); f.append(p); };
    part("feImage", { x: "0", y: "0", width: String(w), height: String(h), preserveAspectRatio: "none", href: map(w, h, radius, bezel), result: "map" });
    part("feDisplacementMap", { in: "SourceGraphic", in2: "map", scale: String(bend), xChannelSelector: "R", yChannelSelector: "G", result: "bent" });
    part("feGaussianBlur", { in: "bent", stdDeviation: "3.2", result: "soft" });
    part("feColorMatrix", { in: "soft", type: "saturate", values: "1.5" });
    defs.append(f);
    filters.set(key, id);
    return id;
  };
  const drawn = new WeakMap();
  const draw = (el) => {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (w < 1 || h < 1) return;
    const style = getComputedStyle(el);
    const radius = Math.round(parseFloat(style.borderTopLeftRadius) || 0);
    const bend = number(style, "--glass-bend", 36);
    const bezel = Math.min(number(style, "--glass-bezel", 22), h * 0.45);
    const dark = el.closest("[data-mode]")?.getAttribute("data-mode") === "dark";
    const filter = "url(#" + filterFor(w, h, radius, bend, Math.round(bezel * 10) / 10) + ") brightness(" + (dark ? "0.92" : "1.06") + ")";
    // Written only when it differs: the write is itself a change of style, which is watched below.
    if (drawn.get(el) === filter && el.style.backdropFilter) return;
    drawn.set(el, filter);
    el.style.setProperty("backdrop-filter", filter);
  };
  const sizes = new ResizeObserver((entries) => { for (const e of entries) draw(e.target); });
  const seen = new WeakSet();
  const watch = (root) => {
    const found = root.matches?.("[data-glass]") ? [root] : [];
    for (const el of [...found, ...(root.querySelectorAll?.("[data-glass]") ?? [])]) {
      if (seen.has(el)) continue;
      seen.add(el);
      sizes.observe(el);
    }
  };
  let frame = 0;
  const redraw = () => { frame ||= requestAnimationFrame(() => { frame = 0; document.querySelectorAll("[data-glass]").forEach(draw); }); };
  const start = () => {
    document.documentElement.setAttribute(${JSON.stringify(GLASS_ON)}, "");
    watch(document);
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") { watch(r.target); redraw(); }
        else for (const n of r.addedNodes) if (n.nodeType === 1) watch(n);
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-glass", "data-mode", "class", "style"] });
  };
  const begin = () => {
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  };
  // On at load, nothing is drawn until it is turned off. Turned on later, the style sheet flattens what is drawn.
  const flat = matchMedia("(prefers-reduced-transparency: reduce)");
  if (flat.matches) flat.addEventListener("change", begin, { once: true });
  else begin();
})();`;
