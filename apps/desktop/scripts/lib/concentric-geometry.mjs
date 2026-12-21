/* Nested corners as they are drawn: the painter's curve, a CSS superellipse or a circle, each in its
 * own corner frame, (s, t) = distance in from the side and from the top. concentric-live.mjs uses it. */

/** The painter's corner (public/squircle-paint.js), sampled. */
export function painterCorner(radius, budget, steps = 48) {
  if (radius <= 0) return [[0, 0]];
  const extent = Math.min(radius * 1.6, budget);
  const angle = Math.PI / 4 * (extent / radius - 1);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const chord = radius * (cos - sin);
  const tangent = radius * Math.tan(angle / 2);
  const tangentX = tangent * cos, tangentY = tangent * sin;
  const join = chord + tangentY;
  const edge = (extent - join - tangentX) / 3;
  const arc = (4 / 3) * radius * Math.tan((Math.PI / 2 - 2 * angle) / 4);
  const curves = [
    [-extent + 2 * edge, 0, -join - tangentX, 0, -join, tangentY],
    [-join + arc * cos, tangentY + arc * sin, -tangentY - arc * sin, join - arc * cos, -tangentY, join],
    [0, join + tangentX, 0, join + tangentX + edge, 0, extent],
  ];
  const pts = [];
  let p0 = [-extent, 0];
  for (const [ax, ay, bx, by, cx, cy] of curves) {
    for (let i = 0; i <= steps; i++) {
      const u = i / steps, v = 1 - u;
      const x = v * v * v * p0[0] + 3 * v * v * u * ax + 3 * v * u * u * bx + u * u * u * cx;
      const y = v * v * v * p0[1] + 3 * v * v * u * ay + 3 * v * u * u * by + u * u * u * cy;
      pts.push([-x, y]);
    }
    p0 = [cx, cy];
  }
  return pts;
}

/** A CSS corner: a superellipse of exponent 2^k (k = 1 is a circle) over a radius already clamped. */
export function cssCorner(radius, k, steps = 160) {
  if (radius <= 0) return [[0, 0]];
  const n = Math.pow(2, k);
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI / 2;
    pts.push([radius * (1 - Math.pow(Math.cos(a), 2 / n)), radius * (1 - Math.pow(Math.sin(a), 2 / n))]);
  }
  return pts;
}

const cornerOf = (shape) => shape.kind === "painter" ? painterCorner(shape.r, shape.budget) : cssCorner(shape.r, shape.k);

function distToPolyline(p, line) {
  let m = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay;
    const u = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(p[0] - ax - u * dx, p[1] - ay - u * dy));
  }
  return m;
}

/** The gap from the inner corner's arc to the outer outline, at every point of the arc. */
export function gapProfile(outer, inner, ix, iy) {
  const o = cornerOf(outer);
  // Along the top edge first, then round to the side.
  const ends = o[0][1] > o.at(-1)[1] ? [...o].reverse() : o;
  const outline = [[ends[0][0] + 400, 0], ...ends, [0, ends.at(-1)[1] + 400]];
  let lo = Math.min(ix, iy), hi = Math.max(ix, iy);
  for (const [s, t] of cornerOf(inner)) {
    const d = distToPolyline([ix + s, iy + t], outline);
    lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  return { lo, hi, spread: hi - lo };
}

/** The curve a shape is drawn on, for comparing two: the painter and a fitted superellipse are one curve. */
export const curveOf = (shape) => shape.kind === "painter" || shape.k > 1.05 || (shape.k > 0.5 && shape.k < 0.995) ? "squircle" : "circle";
/** A shape's corner in rung units. A box drawn on `--sq-*` with `superellipse(var(--sq-k))` declares
 *  1.6 times its rung; one on `--r-*` with a `--corner-*` fit, the painter and a circle declare the rung. */
export const rungOf = (shape) => shape.kind === "css" && shape.k >= 1.5 ? shape.r / 1.6 : shape.r;

export function judge(pair) {
  const { outer, inner, ix, iy } = pair;
  const gap = (ix + iy) / 2;
  const expected = rungOf(outer) - gap;
  const profile = gapProfile(outer, inner, ix, iy);
  const reasons = [];
  if (Math.abs(ix - iy) > 1) reasons.push("insets");
  if (Math.abs(rungOf(inner) - expected) > 1) reasons.push("radius");
  if (curveOf(outer) !== curveOf(inner)) reasons.push("curves");
  return { gap: +gap.toFixed(2), expected: +expected.toFixed(2), innerRung: +rungOf(inner).toFixed(2), outerRung: +rungOf(outer).toFixed(2),
    curves: `${curveOf(inner)} in ${curveOf(outer)}`, gmin: +profile.lo.toFixed(2), gmax: +profile.hi.toFixed(2), spread: +profile.spread.toFixed(2),
    even: profile.spread <= 0.5, reasons, flagged: reasons.length > 0 };
}

