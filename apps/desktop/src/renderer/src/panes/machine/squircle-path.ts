export function smoothCorner(radius: number, budget: number) {
  const curves: [number, number, number, number, number, number][] = [];
  if (!radius) return { extent: 0, curves };

  // Figma smoothing joins a circular arc to the straight edges with tangent cubics.
  // https://www.figma.com/blog/desperately-seeking-squircles/
  // The paint worklet follows the same curve.
  const extent = Math.min(radius * 1.6, budget);
  const angle = Math.PI / 4 * (extent / radius - 1);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const chord = radius * (cos - sin);
  const tangent = radius * Math.tan(angle / 2);
  const tangentX = tangent * cos, tangentY = tangent * sin;
  const join = chord + tangentY;
  const edge = (extent - join - tangentX) / 3;
  const arc = (4 / 3) * radius * Math.tan((Math.PI / 2 - 2 * angle) / 4);

  curves.push(
    [-extent + 2 * edge, 0, -join - tangentX, 0, -join, tangentY],
    [-join + arc * cos, tangentY + arc * sin, -tangentY - arc * sin, join - arc * cos, -tangentY, join],
    [0, join + tangentX, 0, join + tangentX + edge, 0, extent],
  );
  return { extent, curves };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** CSS-pixel path for content that paints over its own background, such as a screen. */
export function squirclePath(width: number, height: number, radius: number): string {
  if (!(width > 0) || !(height > 0)) return "";
  const budget = Math.min(width, height) / 2;
  const { extent, curves } = smoothCorner(Math.max(0, Math.min(radius, budget)), budget);
  if (!extent) return `M0 0L${round(width)} 0L${round(width)} ${round(height)}L0 ${round(height)}Z`;
  const path = [`M${round(extent)} 0`];
  for (const [x, y, dx, dy] of [[width, 0, 1, 0], [width, height, 0, 1], [0, height, -1, 0], [0, 0, 0, -1]] as const) {
    const point = (u: number, v: number) => `${round(x + u * dx - v * dy)} ${round(y + u * dy + v * dx)}`;
    path.push(`L${point(-extent, 0)}`);
    for (const [ax, ay, bx, by, cx, cy] of curves) {
      path.push(`C${point(ax, ay)} ${point(bx, by)} ${point(cx, cy)}`);
    }
  }
  return path.join("") + "Z";
}
