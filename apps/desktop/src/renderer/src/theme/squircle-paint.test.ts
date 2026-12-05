import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { smoothCorner } from "../panes/machine/squircle-path";
import { describe, expect, it } from "vitest";

/**
 * The painter itself, run outside a paint worklet: `registerPaint` is the one global it touches, and
 * a canvas that records its own calls is enough to read back what was stroked. jsdom has no CSS
 * Painting API, so this is the only place the ring's PATH — as opposed to the inputs it is handed —
 * can be checked; whether it then lands on the right pixels is `tray-edges`'s live check.
 */
function repoFile(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) { const p = join(dir, rel); if (existsSync(p)) return p; dir = dirname(dir); }
  throw new Error(`cannot locate ${rel} from ${process.cwd()}`);
}

type Point = [number, number];
type Painter = { paint(ctx: unknown, size: { width: number; height: number }, props: { get(name: string): unknown }): void };

function loadPainter(): Painter {
  const source = readFileSync(repoFile("apps/desktop/src/renderer/public/squircle-paint.js"), "utf8");
  let Painter: (new () => Painter) | null = null;
  new Function("registerPaint", source)((_name: string, cls: new () => Painter) => { Painter = cls; });
  if (!Painter) throw new Error("the worklet registered no painter");
  return new (Painter as new () => Painter)();
}

/** A 2D context that keeps the path it is building, and every path it was asked to stroke. */
function recorder() {
  let path: Point[][] = [];
  let closed = false;
  const strokes: { subpaths: Point[][]; closed: boolean }[] = [];
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 0,
    beginPath() { path = []; closed = false; },
    moveTo(x: number, y: number) { path.push([[x, y]]); },
    lineTo(x: number, y: number) { (path.at(-1) ?? path[path.push([]) - 1]!).push([x, y]); },
    bezierCurveTo(...args: [number, number, number, number, number, number]) { appendCurve(path.at(-1)!, ...args); },
    closePath() { closed = true; },
    fill() {}, clip() {}, save() {}, restore() {},
    stroke() { strokes.push({ subpaths: path.map((p) => [...p]), closed }); },
  };
  return { ctx, strokes };
}

function appendCurve(line: Point[], ax: number, ay: number, bx: number, by: number, x: number, y: number) {
  const [fromX, fromY] = line.at(-1)!;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24, s = 1 - t;
    line.push([
      s ** 3 * fromX + 3 * s ** 2 * t * ax + 3 * s * t ** 2 * bx + t ** 3 * x,
      s ** 3 * fromY + 3 * s ** 2 * t * ay + 3 * s * t ** 2 * by + t ** 3 * y,
    ]);
  }
}

const props = (over: Record<string, unknown> = {}) => {
  const all: Record<string, unknown> = {
    "--sq-fill": "#1a1b1d", "--sq-ring": "#ffffff14", "--sq-ring-w": { value: 0.5 }, "--sq-ring-open": "none",
    "--sq-radius-top": { value: 0 }, "--sq-radius-bottom": { value: 0 }, ...over,
  };
  return { get: (name: string) => all[name] };
};

/** Every straight run along the shape's top edge (y = 0) that the stroke draws. */
const topRuns = (subpaths: Point[][]) => subpaths.flatMap((p) => p.slice(1)
  .map((pt, i) => [p[i]!, pt] as const)
  .filter(([a, b]) => Math.abs(a[1]) < 1e-6 && Math.abs(b[1]) < 1e-6 && Math.abs(a[0] - b[0]) > 1e-6));

describe("the painter's ring", () => {
  const W = 600, H = 48;

  it("traces the whole closed outline by default, top edge included", () => {
    const { ctx, strokes } = recorder();
    loadPainter().paint(ctx, { width: W, height: H }, props());
    expect(strokes).toHaveLength(1);
    expect(strokes[0]!.closed).toBe(true);
    expect(topRuns(strokes[0]!.subpaths).length).toBeGreaterThan(0);
  });

  /* A tab stacked under another in the band above the prompter. Its top is a join inside the band, so
     a ring there rules a seam across the middle of one object — and dropping the ring altogether, the
     old answer, took the sides with it: the git footer under the plan strip read as an open-sided box.
     THE mutants: the open flag ignored (the seam comes back), or the open path cut short of a side. */
  it("leaves the top OPEN when asked, and still runs both sides the full height", () => {
    const { ctx, strokes } = recorder();
    loadPainter().paint(ctx, { width: W, height: H }, props({ "--sq-ring-open": "top" }));
    expect(strokes).toHaveLength(1);
    const { subpaths, closed } = strokes[0]!;
    expect(closed).toBe(false);
    expect(topRuns(subpaths)).toEqual([]);
    const points = subpaths.flat();
    // Down the right side from the very top, and up the left side to the very top.
    expect(points[0]).toEqual([W, 0]);
    expect(points.at(-1)).toEqual([0, 0]);
    expect(points.some(([x, y]) => x === W && y === H)).toBe(true);
    expect(points.some(([x, y]) => x === 0 && y === H)).toBe(true);
  });

  it("opens only at the top corners' ends on a tab that keeps rounded ones", () => {
    const { ctx, strokes } = recorder();
    loadPainter().paint(ctx, { width: W, height: H }, props({ "--sq-ring-open": "top", "--sq-radius-top": { value: 20 } }));
    const points = strokes[0]!.subpaths.flat();
    expect(points[0]).toEqual([W, 32]);
    expect(points.at(-1)).toEqual([0, 32]);
    expect(topRuns(strokes[0]!.subpaths)).toEqual([]);
  });

  it("draws no ring at all at zero width, open or not", () => {
    const { ctx, strokes } = recorder();
    loadPainter().paint(ctx, { width: W, height: H }, props({ "--sq-ring-open": "top", "--sq-ring-w": { value: 0 } }));
    expect(strokes).toEqual([]);
  });
});

/* A tab seated on the prompter's card (styles.css, the prompter on a thinned pane). It tucks 10px
   behind the card, and see-through, painting that overlap showed a denser band, while cutting it at
   the card's line left a notch where the card's corner has curved away from the line (the owner
   circled all four joins, 11-16). Read back the region the painter clips its fill to, and ask it
   about the points that matter. */
describe("a tab seated on the card", () => {
  const W = 500, H = 44, R = 28, INSET = 10;

  function clipRegion(seat: "top" | "bottom") {
    let path: Point[][] = [];
    const clips: { subpaths: Point[][]; rule?: string }[] = [];
    const ctx = {
      fillStyle: "", strokeStyle: "", lineWidth: 0,
      beginPath() { path = []; },
      moveTo(x: number, y: number) { path.push([[x, y]]); },
      lineTo(x: number, y: number) { path.at(-1)!.push([x, y]); },
      rect(x: number, y: number, w: number, h: number) { path.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); },
      bezierCurveTo(...args: [number, number, number, number, number, number]) { appendCurve(path.at(-1)!, ...args); },
      closePath() {}, fill() {}, stroke() {}, save() {}, restore() {},
      clip(rule?: string) { clips.push({ subpaths: path.map((p) => [...p]), rule }); },
    };
    loadPainter().paint(ctx, { width: W, height: H }, props({
      "--sq-seat": seat, "--sq-seat-radius": { value: R }, "--sq-seat-inset": { value: INSET },
      "--sq-radius-top": { value: seat === "bottom" ? R : 0 }, "--sq-radius-bottom": { value: seat === "bottom" ? 0 : R },
    }));
    const seated = clips.find((c) => c.rule === "evenodd");
    /** Even-odd, as canvas fills it: inside when a ray crosses the subpaths an odd number of times. */
    const painted = ([x, y]: Point) => {
      let inside = false;
      for (const poly of seated!.subpaths) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    return { seated, painted };
  }

  // THE mutants: the seat ignored (the band or the notch comes back), the card drawn without its
  // corner (a hard cut), or the seat put on the wrong edge.
  it("above the card: paints its tab down to the card's corner curve and nothing under the card", () => {
    const { seated, painted } = clipRegion("bottom");
    expect(seated).toBeDefined();
    expect(painted([W / 2, H - INSET - 1])).toBe(true);
    expect(painted([W / 2, H - INSET + 1])).toBe(false);
    // At the tab's side the card's top has curved down past its line: the tab fills that, no notch.
    expect(painted([1, H - INSET + 1])).toBe(true);
    expect(painted([W - 1, H - INSET + 1])).toBe(true);
    // and stops on the curve itself, so the card's corner is never painted over.
    expect(painted([1, H - 1])).toBe(false);
  });

  it("below the card: the same, mirrored", () => {
    const { seated, painted } = clipRegion("top");
    expect(seated).toBeDefined();
    expect(painted([W / 2, INSET + 1])).toBe(true);
    expect(painted([W / 2, INSET - 1])).toBe(false);
    expect(painted([1, INSET - 1])).toBe(true);
    expect(painted([W - 1, INSET - 1])).toBe(true);
    expect(painted([1, 1])).toBe(false);
  });

  it("clips nothing on a surface that is not seated", () => {
    const { ctx } = recorder();
    const rule: unknown[] = [];
    loadPainter().paint({ ...ctx, clip: (r?: string) => rule.push(r) }, { width: W, height: H }, props());
    expect(rule).not.toContain("evenodd");
  });
});

it.each([[10, 32], [14, 44], [28, 36], [28, 96]])(
  "paints the same %ipx corner as the clip path at height %i",
  (radius, height) => {
    const width = 200;
    const { ctx } = recorder();
    const curves: number[][] = [];
    loadPainter().paint({ ...ctx, bezierCurveTo: (...points: number[]) => curves.push(points) },
      { width, height }, props({ "--sq-radius-top": radius, "--sq-radius-bottom": radius, "--sq-ring-w": 0 }));
    const budget = height / 2;
    const reference = smoothCorner(Math.min(radius, budget), budget);
    expect(curves.slice(0, 3)).toEqual(reference.curves.map(([ax, ay, bx, by, x, y]) =>
      [width + ax, ay, width + bx, by, width + x, y]));
  },
);

/* A raised control's lit top edge (controls.css, `--sq-light`). As an inset box-shadow it was a
   straight line that stopped dead where the corner began, beside a ring that followed the curve. */
describe("the painter's lit top edge", () => {
  const W = 120, H = 32, R = 10;

  function paintLight(light: unknown) {
    const { ctx, strokes } = recorder();
    const stops: [number, string][] = [];
    const grads: number[][] = [];
    const styles: unknown[] = [];
    const paint = { ...ctx, createLinearGradient: (...a: number[]) => { grads.push(a); return { addColorStop: (o: number, c: string) => stops.push([o, c]) }; } };
    paint.stroke = function (this: typeof paint) { styles.push(this.strokeStyle); ctx.stroke(); };
    loadPainter().paint(paint, { width: W, height: H }, props({
      "--sq-light": light, "--sq-radius-top": { value: R }, "--sq-radius-bottom": { value: R },
    }));
    return { strokes, stops, grads, styles };
  }

  // THE mutants: the light stroked after the ring (it covers the ring's band), faded to `transparent`
  // (it greys on the way out), or drawn when the control asked for none.
  it("strokes the closed curve under the ring, fading from the colour to the same colour at no alpha by the corner's end", () => {
    const { strokes, stops, grads, styles } = paintLight("rgba(255, 255, 255, 0.09)");
    expect(strokes).toHaveLength(2);
    expect(typeof styles[0]).toBe("object");
    expect(styles[1]).toBe("#ffffff14");
    expect(strokes[0]!.closed).toBe(true);
    expect(stops).toEqual([[0, "rgba(255, 255, 255, 0.09)"], [1, "rgba(255, 255, 255, 0)"]]);
    expect(grads[0]).toEqual([0, 0, 0, R * 1.6]);
  });

  it("draws nothing for a clear or missing light", () => {
    for (const light of ["rgba(0, 0, 0, 0)", undefined, "transparent"]) expect(paintLight(light).strokes, String(light)).toHaveLength(1);
  });
});
