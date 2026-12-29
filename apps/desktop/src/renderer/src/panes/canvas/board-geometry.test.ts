import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM } from "../../components/viewer/zoom";
import { NEAR, fitView, groundDots, nearCards, panView, stepView, toBoard, toScreen, zoomAround } from "./board-geometry";

const box = { w: 800, h: 600 };

describe("zoom round the pointer", () => {
  it("keeps the board point under the pointer where it was", () => {
    const v = { left: 37, top: -120, scale: 0.8 };
    const at = { x: 610, y: 95 };
    const under = toBoard(v, at);
    for (const to of [0.25, 1, 2.5]) {
      const next = zoomAround(v, to, at);
      expect(next.scale).toBe(to);
      const back = toScreen(next, under);
      expect(back.x).toBeCloseTo(at.x, 6);
      expect(back.y).toBeCloseTo(at.y, 6);
    }
  });

  it("holds the scale to the viewer's rungs at both ends", () => {
    const v = { left: 0, top: 0, scale: 1 };
    expect(zoomAround(v, 100, { x: 0, y: 0 }).scale).toBe(MAX_ZOOM);
    expect(zoomAround(v, 0.001, { x: 0, y: 0 }).scale).toBe(MIN_ZOOM);
  });

  it("steps round the middle of the ground", () => {
    const v = { left: 10, top: 20, scale: 1 };
    const middle = toBoard(v, { x: 400, y: 300 });
    const next = stepView(v, 1, box);
    expect(next.scale).toBeGreaterThan(1);
    expect(toScreen(next, middle).x).toBeCloseTo(400, 6);
    expect(stepView(v, -1, box).scale).toBeLessThan(1);
  });

  it("pans by the pixels moved, at any zoom", () => {
    expect(panView({ left: 5, top: 5, scale: 3 }, 10, -4)).toEqual({ left: 15, top: 1, scale: 3 });
  });
});

describe("fit", () => {
  const cards = [{ x: 0, y: 0, w: 300, h: 200 }, { x: 1200, y: 900, w: 400, h: 300 }];

  it("shows every card inside the ground, centred", () => {
    const v = fitView(cards, box);
    const a = toScreen(v, { x: 0, y: 0 });
    const b = toScreen(v, { x: 1600, y: 1200 });
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(b.x).toBeLessThanOrEqual(box.w);
    expect(b.y).toBeLessThanOrEqual(box.h);
    expect(a.x + b.x).toBeCloseTo(box.w, 6);
  });

  it("never blows a small board up past 100%", () => {
    expect(fitView([{ x: 0, y: 0, w: 100, h: 50 }], box).scale).toBe(1);
  });

  it("puts an empty board's origin a margin in, at 100%", () => {
    const v = fitView([], box);
    expect(v.scale).toBe(1);
    expect(v.left).toBeGreaterThan(0);
  });
});

describe("culling", () => {
  const card = (x: number, y: number) => ({ id: `${x},${y}`, x, y, w: 200, h: 100 });
  const grid = Array.from({ length: 20 }, (_, i) => Array.from({ length: 20 }, (_, j) => card(i * 400, j * 400))).flat();

  it("mounts only the cards within the view and its margin", () => {
    const v = { left: 0, top: 0, scale: 1 };
    const near = nearCards(grid, v, box);
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThan(grid.length);
    for (const c of near) {
      expect(c.x).toBeLessThan(box.w + NEAR);
      expect(c.y).toBeLessThan(box.h + NEAR);
    }
    const far = grid.filter((c) => !near.includes(c));
    expect(far.every((c) => c.x >= box.w + NEAR || c.y >= box.h + NEAR)).toBe(true);
  });

  it("mounts fewer cards zoomed in than zoomed out", () => {
    const out = nearCards(grid, { left: 0, top: 0, scale: 0.1 }, box).length;
    const into = nearCards(grid, { left: -2000, top: -2000, scale: 4 }, box).length;
    expect(out).toBe(grid.length);
    expect(into).toBeLessThan(out / 10);
  });

  it("follows a pan: a card scrolled far past the edge is dropped", () => {
    const one = [card(0, 0)];
    expect(nearCards(one, { left: -(200 + NEAR + 1), top: 0, scale: 1 }, box)).toEqual([]);
    expect(nearCards(one, { left: -(200 + NEAR - 1), top: 0, scale: 1 }, box)).toHaveLength(1);
  });
});

it("lays the dots on the board's origin, at a spacing that follows the zoom", () => {
  expect(groundDots({ left: 45, top: -5, scale: 1 })).toEqual({ size: 20, x: 5, y: 15 });
  expect(groundDots({ left: 0, top: 0, scale: 2 }).size).toBe(40);
  expect(groundDots({ left: 0, top: 0, scale: 0.25 }).size).toBe(10);
});
