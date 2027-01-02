// Realm uses the same single-colour silhouette and cutout at every size.
// The doorway lies on the two diagonals of the hexagon's right half.
export const BLUE = "#4f8cf5";
export const MARK_BOX = { width: 40, height: 48 };
const R = 20;
const CENTRE = [20, 24];
const CORNER = 1.8;
const V = [0, 1, 2, 3, 4, 5].map((i) => [CENTRE[0] + R * Math.cos((-i * Math.PI) / 3), CENTRE[1] + R * Math.sin((-i * Math.PI) / 3)]);
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];

const fixed = (n) => (Math.abs(n) < 5e-7 ? "0" : n.toFixed(4).replace(/\.?0+$/, ""));
const point = (p) => `${fixed(p[0])} ${fixed(p[1])}`;
/** A closed polygon. */
const polygon = (pts) => `M${pts.map(point).join("L")}Z`;

/** A convex polygon with every corner rounded to `r`. */
function roundedPolygon(pts, r) {
  return pts.map((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
    const ua = sub(a, p), ub = sub(b, p);
    const la = Math.hypot(...ua), lb = Math.hypot(...ub);
    const half = Math.acos((ua[0] * ub[0] + ua[1] * ub[1]) / (la * lb)) / 2;
    const t = r / Math.tan(half);
    return `${i === 0 ? "M" : "L"}${point(add(p, mul(ua, t / la)))}A${r} ${r} 0 0 1 ${point(add(p, mul(ub, t / lb)))}`;
  }).join("") + "Z";
}

const silhouette = roundedPolygon([V[3], V[2], V[1], V[0], V[5], V[4]], CORNER);
const doorPoint = (u, v) => add(CENTRE, add(mul(sub(V[1], CENTRE), u), mul(sub(V[5], CENTRE), v)));
const door = [doorPoint(.33, .15), doorPoint(.67, .15), doorPoint(.67, .67), doorPoint(.33, .67)];
export const FLAT_PATH = silhouette + polygon(door);

// Icon Composer uses nonzero winding. Reverse the inner path there so the hole stays open.
export function flatMarkSvg(ink = "currentColor", { composer = false } = {}) {
  const path = composer ? silhouette + polygon([...door].reverse()) : FLAT_PATH;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${MARK_BOX.width}" height="${MARK_BOX.height}" viewBox="0 0 ${MARK_BOX.width} ${MARK_BOX.height}" fill="none">
<path fill="${ink}" fill-rule="evenodd" d="${path}"/>
</svg>
`;
}
