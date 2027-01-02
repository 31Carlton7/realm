// Dock icons use the bundle's three flat planes and open doorway. Only the grounds,
// face colours and Sticker's die-cut border vary. shape.swift measures the macOS grid.
import { MARK, MARK_BOX, PLANES, planesLayer } from "./mark.mjs";

/** The grid: a 1024 canvas, the body 824 px square at (100, 100). Apple's macOS app icon template, and
 *  where macOS itself draws every app's body (measured on Finder, Mail, Terminal and the rest). */
const CANVAS = 1024;
const BODY = 824;
const ORIGIN = (CANVAS - BODY) / 2;

/**
 * The body's corner: Apple's continuous corner — the curve UIKit and SwiftUI draw for
 * `RoundedRectangle(cornerRadius:style: .continuous)` — at the radius macOS 27 draws app icons with.
 *
 * Neither a circular radius nor a superellipse: those miss the system's own edge by up to 55 and 21 px
 * at 1024. The curve's control points are SwiftUI's, read off `Path(roundedRect:cornerRadius:style:)`
 * on this Mac (shape.swift prints it). The radius is fitted to the body macOS renders for its own
 * apps: at 214.5 px the two edges lie within 0.15 px of each other along their whole length.
 */
const RADIUS = 214.5;
/** One corner of the continuous rounded rectangle, in multiples of the radius from the corner: where
 *  it leaves the straight edge, then three cubics as [control, control, end]. */
const CONTINUOUS = {
  start: [0, 1.528665],
  curves: [
    [[0, 1.08849], [0, 0.868407], [0.074911, 0.631494]],
    [[0.16906, 0.372824], [0.372824, 0.16906], [0.631494, 0.074911]],
    [[0.868407, 0], [1.08849, 0], [1.528665, 0]],
  ],
};

/** macOS's own icon shadow, fitted at 1024 to every pixel outside the body it draws for Finder: 24.8%
 *  black, 8 px down, a Gaussian of 14.75 px. macOS draws it again over a bundle's icon, so here it
 *  matters to the pictures handed straight to the Dock and to Settings. */
const SHADOW = { opacity: 0.248, dy: 8, blur: 14.75 };
/**
 * macOS's glass edge, for the pictures it does not draw itself: a specular line just inside the body,
 * strongest along the top, a little less along the bottom, and a faint shade down the sides. Fitted by
 * eye and by profile to what macOS does to a plain grey body (it is not a linear blend, so a vector can
 * only come close: within 7/255 rms along the edge).
 */
const GLASS = { width: 12, blur: 2.5, top: 1, bottom: 0.72, tail: 0.08, side: 0.16 };
/** Grid px per mark unit: the mark is its box's full 40 units across, so 560 px, 68% of the body. */
const MARK_SCALE = 14;
/** A sticker's die-cut margin round the mark, in mark units (the stroke is half outside). */
const OUTLINE = 3.4;

/** Settings order. Grounds run top to bottom unless rotated by angle. */
export const ICONS = [
  {
    id: "default",
    ground: ["#15161a"],
    planes: PLANES,
  },
  {
    id: "chalk",
    ground: ["#0b0b0b"],
    planes: { top: "#ffffff", left: "#b0b0b0", right: "#707070" },
  },
  {
    id: "ink",
    ground: ["#fafafa"],
    planes: { top: "#0b0b0b", left: "#474747", right: "#929292" },
  },
  {
    id: "indigo",
    ground: ["#544bf3", "#331cb2"],
    planes: { top: "#f1f0fb", left: "#b9b6e0", right: "#918de0" },
  },
  {
    id: "clay",
    ground: ["#f8f8f6", "#e5e5e1"],
    planes: { top: "#ff9c8f", left: "#6f8fff", right: "#4560ee" },
  },
  {
    id: "frost",
    ground: ["#f3f7fd", "#d8e3f3"],
    planes: { top: "#b9c8ff", left: "#8e9fff", right: "#5a52e0" },
  },
  {
    id: "smoke",
    ground: ["#28344b", "#0c1322"],
    planes: { top: "#ffffff", left: "#ccd6e6", right: "#8796b2" },
  },
  {
    id: "sticker",
    ground: ["#ff7f8e", "#c03ee6", "#6b35ea"], angle: 45,
    planes: { top: "#ffc4d6", left: "#c69bff", right: "#602cc4" },
    outline: "#ffffff",
  },
  {
    id: "ocean",
    ground: ["#4ad9ee", "#1a90de", "#0d4fbd"],
    planes: { top: "#ffffff", left: "#cbeaf5", right: "#9edafa" },
  },
  {
    id: "ember",
    ground: ["#ffb12e", "#ff5b3b", "#e81f72"],
    planes: { top: "#fffaf2", left: "#fdd9b7", right: "#eda985" },
  },
  {
    id: "mint",
    ground: ["#d6f6e0", "#ade8c2"],
    planes: { top: "#fff38f", left: "#79dca1", right: "#36ab6e" },
  },
  {
    id: "aurora",
    major: 4,
    ground: ["#202044", "#091329"],
    planes: { top: "#8fffd6", left: "#48b3ff", right: "#9175ff" },
  },
];

const num = (n) => (Math.abs(n) < 5e-5 ? "0" : n.toFixed(4).replace(/\.?0+$/, ""));

/**
 * The body's outline: Apple's continuous rounded rectangle on the grid. Each corner is the same curve
 * turned a quarter at a time — written for the top left, mapped through the corner's own frame.
 */
export function bodyPath() {
  const lo = ORIGIN, hi = ORIGIN + BODY, r = RADIUS;
  const corners = [
    ([x, y]) => [lo + x * r, lo + y * r], // top left: leaves the left edge, joins the top
    ([x, y]) => [hi - y * r, lo + x * r], // top right
    ([x, y]) => [hi - x * r, hi - y * r], // bottom right
    ([x, y]) => [lo + y * r, hi - x * r], // bottom left
  ];
  const at = (p) => `${num(p[0])} ${num(p[1])}`;
  return corners.map((place, i) =>
    `${i === 0 ? "M" : "L"}${at(place(CONTINUOUS.start))}${CONTINUOUS.curves.map((c) => `C${c.map((p) => at(place(p))).join(" ")}`).join("")}`,
  ).join("") + "Z";
}

const stops = (colors) => colors.map((c, i) => `<stop offset="${colors.length === 1 ? 0 : i / (colors.length - 1)}" stop-color="${c}"/>`).join("");

/** The ground's gradient line across the body: straight down, or turned clockwise by `angle`. */
function groundLine(angle = 0) {
  const a = (angle * Math.PI) / 180, c = CANVAS / 2, h = BODY / 2;
  const dx = Math.sin(a) * h, dy = Math.cos(a) * h;
  return `x1="${num(c - dx)}" y1="${num(c - dy)}" x2="${num(c + dx)}" y2="${num(c + dy)}"`;
}

/** The glass edge's three strokes, inside the body. */
function glassEdge() {
  const lo = ORIGIN, hi = ORIGIN + BODY;
  const y = `x1="0" y1="${lo}" x2="0" y2="${hi}" gradientUnits="userSpaceOnUse"`;
  return {
    defs: [
      `<clipPath id="inside"><use href="#body"/></clipPath>`,
      `<linearGradient id="glass-light" ${y}><stop offset="0" stop-color="#fff" stop-opacity="${GLASS.top}"/><stop offset=".2" stop-color="#fff" stop-opacity="0"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="${GLASS.bottom}"/></linearGradient>`,
      `<linearGradient id="glass-shade" ${y}><stop offset=".18" stop-color="#000" stop-opacity="0"/><stop offset=".3" stop-color="#000" stop-opacity="${GLASS.side}"/><stop offset=".7" stop-color="#000" stop-opacity="${GLASS.side}"/><stop offset=".82" stop-color="#000" stop-opacity="0"/></linearGradient>`,
      `<filter id="glass-line" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="${GLASS.blur}"/></filter>`,
      `<filter id="glass-tail" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5"/></filter>`,
    ],
    body: `<g clip-path="url(#inside)">`
      + `<use href="#body" fill="none" stroke="url(#glass-light)" stroke-width="${GLASS.width}" filter="url(#glass-line)"/>`
      + `<use href="#body" fill="none" stroke="url(#glass-light)" stroke-opacity="${GLASS.tail}" stroke-width="28" filter="url(#glass-tail)"/>`
      + `<use href="#body" fill="none" stroke="url(#glass-shade)" stroke-width="10" filter="url(#glass-line)"/></g>`,
  };
}

/** One icon as a 1024 px SVG on the macOS grid; `glass` adds the edge macOS gives a bundle's icon. */
export function iconSvg(icon, { glass = false } = {}) {
  const tx = CANVAS / 2 - (MARK_BOX.width / 2) * MARK_SCALE;
  const ty = CANVAS / 2 - (MARK_BOX.height / 2) * MARK_SCALE;
  const mark = planesLayer(icon.planes, "mark-");
  const edge = glass ? glassEdge() : { defs: [], body: "" };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
<defs>
<path id="body" d="${bodyPath()}"/>
<linearGradient id="ground" ${groundLine(icon.angle)} gradientUnits="userSpaceOnUse">${stops(icon.ground)}</linearGradient>
<filter id="shadow" x="-15%" y="-15%" width="130%" height="135%"><feGaussianBlur stdDeviation="${SHADOW.blur}"/></filter>
${mark.defs.join("\n")}
${edge.defs.join("\n")}
</defs>
<use href="#body" fill="#000000" fill-opacity="${SHADOW.opacity}" transform="translate(0 ${SHADOW.dy})" filter="url(#shadow)"/>
<use href="#body" fill="url(#ground)"/>
<g transform="translate(${num(tx)} ${num(ty)}) scale(${MARK_SCALE})">
${icon.outline ? `<path d="${MARK.silhouette}" fill="none" stroke="${icon.outline}" stroke-width="${OUTLINE}" stroke-linejoin="round"/>` : ""}
${mark.body.join("\n")}
</g>
${edge.body}
</svg>
`;
}
