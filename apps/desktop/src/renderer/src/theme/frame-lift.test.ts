import { describe, expect, it } from "vitest";
import { readTokens } from "../test-utils/read-styles";

/** The frame's rim is a 1px border on the squircle, and its lift is a box-shadow cast from the same
 *  squircle. Right beside the edge the eye adds the lift's darkness to the line, so a lift that is
 *  weaker on the curve than on the straight edges makes the line itself look thin in the corner.
 *
 *  A blurred shadow of a convex shape loses strength where the shape bends tightest, and a 60%
 *  squircle bends tightest at 45°: its radius of curvature there is under half its corner radius
 *  (12px for the frame's 25.6). Measured in the built app at 2x, the old `0 0 18px -6px` fall put
 *  about 40% less darkness beside the curve than beside the straight edge; an `8px` fall with no
 *  spread is within 10%. So every blurred layer of the lift is held to a blur no wider than the
 *  curve it is cast from, with a negative spread tightening that curve further. */
const tokens = readTokens();

const token = (name: string): string[] =>
  [...tokens.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))].map((match) => match[1]!.replace(/\s+/g, " ").trim());

/** Radius of curvature at 45° of a `corner-shape: superellipse(k)` corner of radius `r`. The corner
 *  is |x|^n + |y|^n = r^n with n = 2^k; at x = y the curvature radius is √2·t·r / (n − 1), t = 2^(−1/n). */
function curvatureAt45(r: number, k: number): number {
  const n = 2 ** k;
  return (Math.SQRT2 * 2 ** (-1 / n) * r) / (n - 1);
}

/** Outer box-shadow layers as { blur, spread }. Inset layers sit inside the frame and are skipped. */
function outerLayers(shadow: string): { layer: string; blur: number; spread: number }[] {
  return shadow.split(/,(?![^(]*\))/).map((layer) => layer.trim()).filter((layer) => !layer.startsWith("inset"))
    .map((layer) => {
      const lengths = layer.replace(/rgba?\([^)]*\)/, "").trim().split(/\s+/).map(parseFloat);
      return { layer, blur: lengths[2] ?? 0, spread: lengths[3] ?? 0 };
    });
}

describe("the frame's lift", () => {
  const radius = parseFloat(token("--r-frame")[0]!) * 1.6;
  const k = parseFloat(token("--sq-k")[0]!);
  const frames = token("--shadow-frame");

  it("is declared for both faces", () => {
    expect(frames).toHaveLength(2);
    expect(radius).toBeCloseTo(25.6);
    expect(curvatureAt45(radius, 1)).toBeCloseTo(radius);
  });

  it.each(frames)("blurs no wider than the curve at 45° it is cast from: %s", (shadow) => {
    for (const { layer, blur, spread } of outerLayers(shadow)) {
      const curve = curvatureAt45(radius + spread, k);
      expect(blur, `${layer} against a ${curve.toFixed(1)}px curve`).toBeLessThanOrEqual(curve);
    }
  });
});
