import { describe, expect, it } from "vitest";
import { readTokens } from "../../test-utils/read-styles";
import { PICTURE_RADIUS } from "./fit";
import { smoothCorner, squirclePath } from "./squircle-path";

/** Every point the path visits, so a test can ask geometric questions of it rather than string ones. */
function points(d: string): Array<[number, number]> {
  return [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

describe("the smoothed clip path", () => {
  it("stays inside its box and closes", () => {
    const d = squirclePath(400, 300, 24);
    expect(d.endsWith("Z")).toBe(true);
    for (const [x, y] of points(d)) {
      expect(x).toBeGreaterThanOrEqual(-0.01);
      expect(x).toBeLessThanOrEqual(400.01);
      expect(y).toBeGreaterThanOrEqual(-0.01);
      expect(y).toBeLessThanOrEqual(300.01);
    }
  });

  it("joins the 60% shoulder to a circular arc with matching tangents", () => {
    const radius = 10;
    const { extent, curves: [before, arc, after] } = smoothCorner(radius, 16);
    expect(extent).toBe(16);
    const [, , bx, by, x, y] = before!;
    const [ax, ay, cx, cy, endX, endY] = arc!;
    const [nextX, nextY] = after!;
    expect(Math.atan2(y - by, x - bx)).toBeCloseTo(Math.PI * 0.15);
    expect(Math.atan2(ay - y, ax - x)).toBeCloseTo(Math.PI * 0.15);
    expect(Math.atan2(endY - cy, endX - cx)).toBeCloseTo(Math.PI * 0.35);
    expect(Math.atan2(nextY - endY, nextX - endX)).toBeCloseTo(Math.PI * 0.35);
    expect(Math.hypot(endX - x, endY - y)).toBeCloseTo(2 * radius * Math.sin(Math.PI / 10));
  });

  it("tapers the shoulder when the field has 44px for two 14px corners", () => {
    expect(smoothCorner(14, 22).extent).toBe(22);
    const [, , , , x, y] = smoothCorner(14, 22).curves[0]!;
    const [, , , , fullX, fullY] = smoothCorner(14, 23).curves[0]!;
    expect(y).toBeLessThan(fullY);
    expect(x).toBeLessThan(fullX);
    expect(squirclePath(160, 44, 14)).toContain("L160 22");
  });

  it("clamps to half the short side rather than returning a path that crosses itself", () => {
    // A self-crossing clip path clips to NOTHING, which is an invisible screen — the worst failure
    // available here, and reachable just by asking for a radius larger than a small guest.
    const d = squirclePath(40, 30, 200);
    for (const [, y] of points(d)) expect(y).toBeLessThanOrEqual(30.01);
    expect(points(d).some(([, y]) => y > 14 && y < 16)).toBe(true); // the corner reaches the middle
  });

  it("gives a zero-sized box no path at all, so a connecting screen is not clipped away", () => {
    expect(squirclePath(0, 500, 20)).toBe("");
    expect(squirclePath(500, 0, 20)).toBe("");
    expect(squirclePath(-1, -1, 20)).toBe("");
  });

  it("degenerates to the plain rectangle at radius 0", () => {
    expect(squirclePath(10, 20, 0)).toBe("M0 0L10 0L10 20L0 20Z");
  });
});

describe("Chromium’s fitted corner shapes", () => {
  const tokens = readTokens();

  it.each([
    ["sm", 32, 0.16],
    ["md", 44, 0.21],
    ["machine picture", 60, 0.25],
    ["lg", 64, 0.31],
    ["xl", 90, 0.43],
  ] as const)("fits the %s corner at %ipx to within %fpx", (corner, height, limit) => {
    const isPicture = corner === "machine picture";
    const radius = isPicture ? PICTURE_RADIUS : Number(new RegExp(`--r-${corner}: (\\d+)px;`).exec(tokens)![1]);
    // The picture has its own SVG clip. Keep its fitted superellipse as a reference curve.
    const k = isPicture ? 0.94 : Number(new RegExp(`--corner-${corner}: superellipse\\(([\\d.]+)\\);`).exec(tokens)![1]);
    const exponent = 2 ** k;
    const { extent, curves } = smoothCorner(radius, height / 2);

    // Sample the path out to the tangent. Compare points along diagonal lines so the error is measured in pixels, including near the edge.
    let fromX = -extent, fromY = 0, maxError = 0;
    for (const [ax, ay, bx, by, endX, endY] of curves) {
      for (let sample = 0; sample <= 100; sample++) {
        const t = sample / 100, s = 1 - t;
        const x = -(s ** 3 * fromX + 3 * s * s * t * ax + 3 * s * t * t * bx + t ** 3 * endX);
        const y = s ** 3 * fromY + 3 * s * s * t * ay + 3 * s * t * t * by + t ** 3 * endY;
        if (x < y) continue;
        let low = 0, high = radius;
        while (high - low > 0.00001) {
          const mid = (low + high) / 2;
          const native = Math.max(0, 1 - (mid + x - y) / radius) ** exponent + (1 - mid / radius) ** exponent;
          if (native > 1) low = mid;
          else high = mid;
        }
        maxError = Math.max(maxError, Math.SQRT2 * Math.abs(low - y));
      }
      fromX = endX;
      fromY = endY;
    }
    expect(maxError).toBeLessThan(limit);
  });
});
