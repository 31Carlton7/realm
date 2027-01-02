import { BLUE, FLAT_PATH, MARK_BOX } from "./mark.mjs";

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

export const ICON_SCALE = 14 * CANVAS / BODY;

// Every tile is exactly two fills. The doorway shows its own background.
export const ICONS = [
  { id: "default", ground: "#15161a", ink: BLUE },
  { id: "chalk", ground: "#0b0b0b", ink: "#ffffff" },
  { id: "ink", ground: "#fafafa", ink: "#0b0b0b" },
  { id: "indigo", ground: "#4938dc", ink: "#f1f0fb" },
  { id: "clay", ground: "#ffac9c", ink: "#46223b" },
  { id: "frost", ground: "#e6efff", ink: "#5264dc" },
  { id: "smoke", ground: "#27334a", ink: "#ccd6e6" },
  { id: "sticker", ground: "#a037da", ink: "#ffffff" },
  { id: "ocean", ground: "#127dc7", ink: "#e2faff" },
  { id: "ember", ground: "#ea462c", ink: "#fff3ca" },
  { id: "mint", ground: "#b1f0cd", ink: "#11614c" },
  { id: "aurora", major: 4, ground: "#19193c", ink: "#8fffd6" },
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

/** Centre the same mark on the Mac grid and on full-bleed phone icons. */
export function iconMark(ink, scale = ICON_SCALE) {
  const tx = (CANVAS - MARK_BOX.width * scale) / 2;
  const ty = (CANVAS - MARK_BOX.height * scale) / 2;
  return `<path transform="translate(${num(tx)} ${num(ty)}) scale(${num(scale)})" fill="${ink}" fill-rule="evenodd" d="${FLAT_PATH}"/>`;
}

export function iconSvg(icon) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">
<path fill="${icon.ground}" d="${bodyPath()}"/>
${iconMark(icon.ink, 14)}
</svg>
`;
}
