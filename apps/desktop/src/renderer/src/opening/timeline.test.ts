import { describe, expect, it } from "vitest";
import {
  DIM_ALPHA, MARK_PLANES, OPENING, SKIP_TO, STILL_FADE_MS, STRIDE, frameAt, layoutGrains, makeFrame, revealInset, stillFrameAt, stillHandoverAt, timelineAt,
  type MarkCells, type Stage, type Tones,
} from "./timeline";

/** A small mark: a 6 × 4 block, the top row the top plane, the rest split left and right. */
function mark(): MarkCells {
  const xy: number[] = [], plane: number[] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) { xy.push(x, y); plane.push(y === 0 ? 0 : x < 3 ? 1 : 2); }
  return { xy: Int16Array.from(xy), plane: Uint8Array.from(plane), w: 6, h: 4 };
}
const stage = (over: Partial<Stage> = {}): Stage => ({ screen: { w: 1440, h: 900 }, cell: 1, window: null, mark: mark(), seed: 7, ...over });
const tones: Tones = { accent: [0.2, 0.5, 1], planes: MARK_PLANES, far: [0.3, 0.3, 0.3] };
const window = { x: 220, y: 100, w: 1000, h: 700 };

const grainsOf = (f: ReturnType<typeof makeFrame>) => Array.from({ length: f.count }, (_, i) => Array.from(f.data.subarray(i * STRIDE, i * STRIDE + STRIDE)));

describe("the opening's timeline", () => {
  it("dims the screen over its first 0.6 s, and draws no grain before the rise", () => {
    const g = layoutGrains(stage());
    const f = makeFrame(g);
    expect(frameAt(0, g, tones, f).dim).toBe(0);
    expect(frameAt(300, g, tones, f).dim).toBeGreaterThan(0);
    expect(frameAt(300, g, tones, f).count).toBe(0);
    expect(frameAt(OPENING.rise, g, tones, f).dim).toBeCloseTo(DIM_ALPHA);
  });

  it("lifts the grains from the bottom edge, in the accent", () => {
    const g = layoutGrains(stage());
    const f = frameAt(OPENING.rise + 900, g, tones, makeFrame(g));
    expect(f.count).toBeGreaterThan(0);
    const all = grainsOf(f);
    // Still below the mark, and none above the middle of the screen yet.
    expect(Math.min(...all.map(([, y]) => y!))).toBeGreaterThan(900 / 2 - 50);
    // Accent, premultiplied: blue over red, nowhere near a plane's tone.
    for (const [, , r, , b, a] of all) expect(b! / a!).toBeGreaterThan(r! / a! + 0.3);
  });

  it("has every grain on its mark cell, in its plane's tone, while the mark holds", () => {
    const s = stage({ window });
    const g = layoutGrains(s);
    const f = frameAt(OPENING.hold - 1, g, tones, makeFrame(g), 0);
    expect(f.count).toBe(24);
    const cells = new Set(grainsOf(f).map(([x, y]) => `${x},${y}`));
    expect(cells.size).toBe(24);
    // Whole cells from the window's top-left, centred on the window.
    for (const [x, y] of grainsOf(f)) { expect(Number.isInteger(x! - window.x)).toBe(true); expect(Number.isInteger(y! - window.y)).toBe(true); }
    const xs = grainsOf(f).map(([x]) => x!), ys = grainsOf(f).map(([, y]) => y!);
    expect((Math.min(...xs) + Math.max(...xs) + 1) / 2).toBeCloseTo(window.x + window.w / 2, 0);
    expect((Math.min(...ys) + Math.max(...ys) + 1) / 2).toBeCloseTo(window.y + window.h / 2, 0);
    const top = grainsOf(f).find((_, i) => g.plane[i] === 0 && i % 16 !== 0)!;
    expect(top.slice(2, 5).map((v) => +v.toFixed(3))).toEqual(MARK_PLANES[0].map((v) => +v.toFixed(3)));
  });

  it("bursts out to the window's edges and is gone at the burst's end, with the wall revealed whole", () => {
    const g = layoutGrains(stage({ window }));
    const f = makeFrame(g);
    const early = frameAt(OPENING.hold + 60, g, tones, f).reveal;
    const late = frameAt(OPENING.hold + 300, g, tones, f).reveal;
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(1);
    // Fast, then easing: most of the way in the first half (the snap).
    expect(frameAt(OPENING.hold + 200, g, tones, f).reveal).toBeGreaterThan(0.8);
    const end = frameAt(OPENING.burst, g, tones, f);
    expect(end.count).toBe(0);
    expect(end.reveal).toBe(1);
    expect(end.wall).toBe(1);
    // Every burst target lies on the window's edge.
    for (let i = 0; i < g.n; i++) {
      const onX = Math.abs(g.ex[i]! - window.x) < 13 || Math.abs(g.ex[i]! - (window.x + window.w)) < 13;
      const onY = Math.abs(g.ey[i]! - window.y) < 13 || Math.abs(g.ey[i]! - (window.y + window.h)) < 13;
      expect(onX || onY).toBe(true);
    }
  });

  it("grows the wall as the window itself, from the mark's centre, and never past the window", () => {
    const at = (k: number) => revealInset(k, window, 700, 440, 16);
    expect(at(1)).toEqual({ top: 0, right: 0, bottom: 0, left: 0, radius: 16 });
    const half = at(0.5);
    expect(half).toMatchObject({ left: 240, right: 260, top: 170, bottom: 180 });
    // Still rounder than the window halfway, so the corners arrive with the edges.
    expect(half.radius).toBeGreaterThan(16);
    expect(at(0)).toMatchObject({ left: 480, right: 520, top: 340, bottom: 360, radius: 0 });
  });

  it("keeps the wall's edge behind the grains that carry it", () => {
    const g = layoutGrains(stage({ window }));
    const f = makeFrame(g);
    for (const t of [OPENING.hold + 60, OPENING.hold + 140, OPENING.hold + 260]) {
      const { reveal } = frameAt(t, g, tones, f);
      // How far along its ray to the window's edge the hindmost grain is.
      const along = grainsOf(f).map(([x, y]) => Math.max(Math.abs(x! - g.cx) / (window.w / 2), Math.abs(y! - g.cy) / (window.h / 2)));
      expect(Math.min(...along)).toBeGreaterThanOrEqual(reveal - 0.03);
    }
  });

  it("makes the same grains from the same stage, and writes each frame into the same buffer", () => {
    const a = layoutGrains(stage()), b = layoutGrains(stage());
    expect(Array.from(a.sx)).toEqual(Array.from(b.sx));
    const f = makeFrame(a);
    const data = f.data;
    frameAt(1500, a, tones, f);
    frameAt(3100, a, tones, f);
    expect(f.data).toBe(data);
  });

  it("keeps the mark still while it holds, with a few cells breathing, so it waits alive", () => {
    const g = layoutGrains(stage({ window }));
    const at = (alive: number) => grainsOf(frameAt(OPENING.hold, g, tones, makeFrame(g), alive));
    const one = at(0), two = at(500);
    expect(one.map(([x, y]) => [x, y])).toEqual(two.map(([x, y]) => [x, y]));
    expect(one.some((v, i) => v[2] !== two[i]![2])).toBe(true);
  });
});

describe("the opening's clock", () => {
  it("runs with real time up to the hold", () => {
    expect(timelineAt(1234, null)).toBe(1234);
  });

  it("holds the mark until Realm is ready, then bursts from that moment", () => {
    expect(timelineAt(9000, null)).toBe(OPENING.hold);
    expect(timelineAt(9000, 8800)).toBe(OPENING.hold + 200);
  });

  it("never holds when Realm was ready before the hold", () => {
    expect(timelineAt(4300, 1000)).toBe(4300);
  });

  it("skips to the held mark, which hands over as soon as Realm is ready", () => {
    expect(SKIP_TO).toBe(OPENING.hold);
  });
});

describe("the opening under Reduce Motion", () => {
  it("is a plain fade: the dim, then the wall, with no grain", () => {
    const g = layoutGrains(stage());
    const f = makeFrame(g);
    expect(stillFrameAt(300, null, f).count).toBe(0);
    expect(stillFrameAt(5000, null, f).wall).toBe(0);
    expect(stillFrameAt(1000, 700, f).wall).toBeGreaterThan(0);
    expect(stillFrameAt(700 + STILL_FADE_MS, 700, f).wall).toBe(1);
    expect(stillFrameAt(700 + STILL_FADE_MS, 700, f).reveal).toBe(1);
    expect(stillHandoverAt(700)).toBe(700 + STILL_FADE_MS);
    expect(stillHandoverAt(100)).toBe(OPENING.rise + STILL_FADE_MS);
  });
});
