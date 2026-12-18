import { hexToOklch, oklchToHex, parseOklch, srgbLuminance, type Oklch } from "@realm/contracts";

/**
 * The outlines Realm draws on someone else's page — the picker's hover box, design mode's selection,
 * annotate's hover and pins — are in the theme's accent, and a page can be any colour. A pastel accent
 * that glows on a dark page all but vanishes on a white one (Rose Pine's lavender is 2.09:1 on #fff),
 * so the line is held to a floor against what is actually under it, measured in the page.
 *
 * WCAG 1.4.11's 3:1 for a mark that is not text. Deliberately not `CONTRAST_FLOOR.chrome`: that one
 * is measured on Realm's own card ground, and this one on a ground nobody at Realm chose.
 */
export const PAGE_MARK_FLOOR = 3;

/** Every colour the line may take: the accent's hue and chroma at each lightness, as 8-bit hexes with
 *  the luminance of exactly that hex, and which of them is the accent itself. */
export type MarkLadder = { rungs: [hex: string, y: number][]; accent: number };

/** The step `lift()` takes: finer than an 8-bit channel at most lightnesses, so no hex is skipped. */
const STEP = 0.002;

function parseAccent(value: string): Oklch | null {
  const v = value.trim();
  try {
    if (v.startsWith("oklch(")) return parseOklch(v);
    if (v.startsWith("#")) return hexToOklch(v);
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
    if (rgb) return hexToOklch(`#${rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`);
  } catch {
    // Not a colour this can read: the page keeps the accent as given.
  }
  return null;
}

const channels = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/**
 * The accent with its lightness walked over the whole 0..1 range, both ways from where it stands, so
 * the page can go darker on a light ground and LIGHTER on a mid-dark one. Equal hexes collapse to one
 * rung. An accent this cannot parse gives no rungs, and the page draws the accent unchanged.
 */
export function markLadder(accent: string): MarkLadder {
  const o = parseAccent(accent);
  if (!o) return { rungs: [], accent: -1 };
  const rungs: [string, number][] = [];
  let at = -1;
  for (let k = -Math.floor(o.l / STEP); o.l + k * STEP <= 1 + 1e-9; k++) {
    const hex = oklchToHex({ ...o, l: o.l + k * STEP });
    if (rungs[rungs.length - 1]?.[0] !== hex) rungs.push([hex, srgbLuminance(channels(hex))]);
    if (k === 0) at = rungs.length - 1;
  }
  return { rungs, accent: at };
}

/**
 * Page-side source: `(ladder, accent, floor, own) => { line, stroke, aside, watch, lum }`.
 *
 * `line(points, wash)` reads what the page paints at each point — `elementsFromPoint`, into open shadow
 * roots, skipping Realm's own nodes (`own`), composited top-down until a layer is opaque — and returns
 * the rung nearest the accent, in either direction, that clears `floor` against every point it could
 * read. That is the accent itself wherever it already clears, which is every ordinary dark page. A
 * point over a picture, a gradient, a filter or a blend is unknown and left out; with nothing known, or
 * no rung that clears them all, the accent stands. A point flagged as inside a wash of `wash` alpha
 * also counts the wash over that ground, which is what the line's inner side really meets.
 *
 * `watch(fn)` calls `fn` again when the page may have changed colour without anything moving: the
 * system's scheme, a class, style or data-theme on html or body, and once more 300 ms after, since
 * styles read mid-transition are on their way somewhere else. Nothing is cached, so that is enough.
 *
 * Evaluated by `mark-contrast.test.ts` from this same source, as `FRAME_LABEL_JS` is.
 */
export const MARK_LINE_JS = String.raw`function (ladder, accent, floor, own) {
  var rungs = ladder.rungs, at = ladder.accent;
  var SVG = "http://www.w3.org/2000/svg";
  var MEDIA = { IMG: 1, VIDEO: 1, CANVAS: 1, IFRAME: 1, EMBED: 1, OBJECT: 1 };
  var lin = function (c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  var lum = function (p) { return 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]); };
  var ratio = function (a, b) { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  var drawn = function (v) { return !!v && v !== "none" && v !== "normal"; };
  var ctx, tried = false;
  var parse = function (v) {
    if (!v || v === "transparent") return [0, 0, 0, 0];
    var m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,\/]\s*([\d.]+)(%?)\s*)?\)$/.exec(v);
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : m[5] ? m[4] / 100 : +m[4]];
    if (!tried) {
      tried = true;
      try { var c = document.createElement("canvas"); c.width = c.height = 1; ctx = c.getContext("2d", { willReadFrequently: true }); } catch (e) {}
    }
    if (!ctx) return null;
    ctx.fillStyle = "#000"; ctx.fillStyle = v; var first = ctx.fillStyle;
    ctx.fillStyle = "#fff"; ctx.fillStyle = v;
    if (ctx.fillStyle !== first) return null;
    ctx.clearRect(0, 0, 1, 1); ctx.fillRect(0, 0, 1, 1);
    var d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  var stack = function (root, x, y, out) {
    var list = root.elementsFromPoint(x, y);
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      if (own(n) || out.indexOf(n) >= 0) continue;
      if (n.shadowRoot && n.shadowRoot !== root && typeof n.shadowRoot.elementsFromPoint === "function") stack(n.shadowRoot, x, y, out);
      if (out.indexOf(n) < 0) out.push(n);
    }
    return out;
  };
  var paint = function (n) {
    if (MEDIA[n.tagName] || n.namespaceURI === SVG) return null;
    var cs = getComputedStyle(n);
    if (drawn(cs.backgroundImage) || drawn(cs.filter) || drawn(cs.backdropFilter) || drawn(cs.mixBlendMode)) return null;
    return parse(cs.backgroundColor);
  };
  var probe = function () {
    var p = document.createElement("realm-ground-probe");
    p.style.cssText = "display:block;position:fixed;width:0;height:0;background-color:Canvas";
    document.documentElement.appendChild(p);
    var c = parse(getComputedStyle(p).backgroundColor);
    p.remove();
    return c && c[3] >= 0.999 ? c : null;
  };
  var ground = function (x, y) {
    var list = stack(document, x, y, []), layers = [], c;
    for (var i = 0; i < list.length && !(layers.length && layers[layers.length - 1][3] >= 0.999); i++) {
      c = paint(list[i]);
      if (!c) return null;
      if (c[3] > 0) layers.push(c);
    }
    /* Below everything is the canvas: the root's background, else the body's carried up to it, else
       the browser's own Canvas colour for the page's scheme. */
    var body = document.body;
    if (!(layers.length && layers[layers.length - 1][3] >= 0.999) && body && list.indexOf(body) < 0) {
      c = paint(body);
      if (!c) return null;
      if (c[3] > 0) layers.push(c);
    }
    if (!(layers.length && layers[layers.length - 1][3] >= 0.999)) {
      c = probe();
      if (!c) return null;
      layers.push(c);
    }
    var out = layers[layers.length - 1].slice(0, 3);
    for (var j = layers.length - 2; j >= 0; j--) for (var k = 0; k < 3; k++) out[k] = layers[j][3] * layers[j][k] + (1 - layers[j][3]) * out[k];
    return out.map(Math.round);
  };
  var tint = at >= 0 ? [1, 3, 5].map(function (i) { return parseInt(rungs[at][0].slice(i, i + 2), 16); }) : null;
  var line = function (points, wash) {
    if (at < 0 || typeof document.elementsFromPoint !== "function") return accent;
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = document.documentElement.clientHeight || window.innerHeight;
    var ys = [];
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p[0] < 0 || p[1] < 0 || p[0] >= vw || p[1] >= vh) continue;
      var g = ground(p[0], p[1]);
      if (!g) continue;
      ys.push(lum(g));
      /* The compositor's own rounding of the wash lands a step either side of the exact mix, so both count. */
      if (wash && p[2]) for (var e = 0; e < 2; e++) ys.push(lum(g.map(function (v, k) { var c = wash * tint[k] + (1 - wash) * v; return e ? Math.ceil(c) : Math.floor(c); })));
    }
    if (!ys.length) return accent;
    var clears = function (r) {
      if (r < 0 || r >= rungs.length) return false;
      for (var i = 0; i < ys.length; i++) if (ratio(rungs[r][1], ys[i]) < floor) return false;
      return true;
    };
    for (var d = 0; at - d >= 0 || at + d < rungs.length; d++) {
      var r = clears(at - d) ? at - d : clears(at + d) ? at + d : -1;
      if (r >= 0) return r === at ? accent : rungs[r][0];
    }
    return accent;
  };
  /* The stroke's centre at the middle of each side, for a line of width b drawn inside a box. */
  var stroke = function (l, t, w, h, b) {
    var c = b / 2;
    return [[l + w / 2, t + c, 1], [l + w / 2, t + h - c, 1], [l + c, t + h / 2, 1], [l + w - c, t + h / 2, 1]];
  };
  /* A pixel either side of each edge of a box drawn on the element's own rect: inside, then outside. */
  var aside = function (r) {
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return [[cx, r.top + 1, 1], [cx, r.top - 1, 0], [cx, r.bottom - 1, 1], [cx, r.bottom + 1, 0],
      [r.left + 1, cy, 1], [r.left - 1, cy, 0], [r.right - 1, cy, 1], [r.right + 1, cy, 0]];
  };
  var watch = function (fn) {
    var t = 0;
    var soon = function () { clearTimeout(t); t = setTimeout(fn, 300); };
    var again = function () { fn(); soon(); };
    var scheme = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    if (scheme && scheme.addEventListener) scheme.addEventListener("change", again);
    var seen = typeof MutationObserver === "function" ? new MutationObserver(again) : null;
    var what = { attributes: true, attributeFilter: ["class", "style", "data-theme"] };
    if (seen) { seen.observe(document.documentElement, what); if (document.body) seen.observe(document.body, what); }
    return {
      soon: soon,
      stop: function () { clearTimeout(t); if (scheme && scheme.removeEventListener) scheme.removeEventListener("change", again); if (seen) seen.disconnect(); },
    };
  };
  return { line: line, stroke: stroke, aside: aside, watch: watch, lum: lum };
}`;

/** The page expression for `accent`: a function of `own` (is this node Realm's?) that returns the
 *  helper above with this accent's ladder already in it. */
export function markLineScript(accent: string): string {
  return `(function (own) { return (${MARK_LINE_JS})(${JSON.stringify(markLadder(accent))}, ${JSON.stringify(accent)}, ${PAGE_MARK_FLOOR}, own); })`;
}
