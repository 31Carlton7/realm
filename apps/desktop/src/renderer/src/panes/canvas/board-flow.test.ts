import { describe, expect, it } from "vitest";
import { cardsInSection, sectionAround, shownArrows, variantTitle, type BoardCard } from "@realm/contracts";
import { ARROW_CLEAR, ARROW_STUB, arrowRoute, arrowRoutes, cardAt, distanceTo, headOf, midpoint, pathOf, variantOp } from "./board-flow";

const card = (id: string, x: number, y: number, w = 100, h = 100, extra: Partial<BoardCard> = {}): BoardCard =>
  ({ id, kind: "screen", file: `cards/${id}.html`, title: "", x, y, w, h, z: 0, by: "you", rev: 1, ...extra });

describe("an arrow's route", () => {
  const a = card("aaaaaa", 0, 0);

  it("leaves and meets the sides that face each other, on all four sides", () => {
    expect(arrowRoute(a, card("b", 300, 0))).toMatchObject({ from: "right", to: "left", points: [{ x: 100 + ARROW_CLEAR, y: 50 }, { x: 300 - ARROW_CLEAR, y: 50 }] });
    expect(arrowRoute(a, card("b", -300, 0))).toMatchObject({ from: "left", to: "right", points: [{ x: -ARROW_CLEAR, y: 50 }, { x: -200 + ARROW_CLEAR, y: 50 }] });
    expect(arrowRoute(a, card("b", 0, 300))).toMatchObject({ from: "bottom", to: "top", points: [{ x: 50, y: 100 + ARROW_CLEAR }, { x: 50, y: 300 - ARROW_CLEAR }] });
    expect(arrowRoute(a, card("b", 0, -300))).toMatchObject({ from: "top", to: "bottom", points: [{ x: 50, y: -ARROW_CLEAR }, { x: 50, y: -200 + ARROW_CLEAR }] });
  });

  it("bends half way between cards that are not level", () => {
    expect(arrowRoute(a, card("b", 300, 200)).points).toEqual([{ x: 110, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 250 }, { x: 290, y: 250 }]);
  });

  it("goes over two cards that touch side by side, and beside two that touch one over the other", () => {
    const over = arrowRoute(a, card("b", 100, 0));
    expect(over).toMatchObject({ from: "top", to: "top" });
    expect(Math.max(...over.points.map((p) => p.y))).toBeLessThan(0);
    expect(over.points[1]!.y).toBe(-ARROW_STUB);
    const beside = arrowRoute(a, card("b", 0, 100));
    expect(beside).toMatchObject({ from: "right", to: "right" });
    expect(Math.min(...beside.points.map((p) => p.x))).toBeGreaterThan(100);
  });

  it("keeps off both cards when they overlap", () => {
    const b = card("b", 40, 60, 200, 100);
    const r = arrowRoute(a, b);
    const inside = (p: { x: number; y: number }, c: BoardCard) => p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h;
    for (const p of r.points) expect(inside(p, a) || inside(p, b)).toBe(false);
  });

  it("shares a side out between the arrows on it, in the order of their other ends", () => {
    // Two arrows into the left of `m`, one out of its right, and one each way between `m` and `n`.
    const cards = new Map([["m", card("m", 300, 0)], ["up", card("up", 0, -200)], ["down", card("down", 0, 200)], ["n", card("n", 600, 0)]]);
    const routes = arrowRoutes([
      { id: "1", from: "down", to: "m" }, { id: "2", from: "up", to: "m" }, { id: "3", from: "m", to: "n" }, { id: "4", from: "n", to: "m" },
    ], cards);
    const tip = (id: string) => routes.get(id)!.points.at(-1)!, start = (id: string) => routes.get(id)!.points[0]!;
    const third = 100 / 3;
    expect(tip("2").y).toBeCloseTo(third);
    expect(tip("1").y).toBeCloseTo(2 * third);
    expect([start("3").x, tip("4").x]).toEqual([400 + ARROW_CLEAR, 400 + ARROW_CLEAR]);
    expect(start("3").y).toBeCloseTo(third);
    expect(tip("4").y).toBeCloseTo(2 * third);
    expect(routes.get("3")!.points).toHaveLength(2);
  });

  it("draws soft bends, a head at the tip, and is reached near its line", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(pathOf(pts)).toBe("M0,0L88,0Q100,0 100,12L100,100");
    expect(headOf(pts)).toMatch(/^M100,100L/);
    expect(midpoint(pts)).toEqual({ x: 100, y: 0, room: 100, upright: false });
    expect(midpoint([{ x: 0, y: 0 }, { x: 0, y: 60 }])).toEqual({ x: 0, y: 30, room: 60, upright: true });
    expect(distanceTo(pts, { x: 50, y: 4 })).toBe(4);
    expect(distanceTo(pts, { x: 50, y: 50 })).toBe(50);
  });
});

describe("sections", () => {
  it("take the cards more than half inside them", () => {
    const s = { x: 0, y: 0, w: 300, h: 300 };
    const cards = [card("in", 10, 10), card("half", 250, 0), card("most", 220, 0), card("out", 400, 0)];
    expect(cardsInSection(s, cards)).toEqual(["in", "most"]);
  });

  it("drawn round cards stand clear of them", () => {
    expect(sectionAround([card("a", 0, 0), card("b", 200, 50)])).toEqual({ x: -48, y: -48, w: 396, h: 246 });
  });
});

it("draws only the arrows whose two cards are on the board", () => {
  const arrows = [{ id: "1", from: "a", to: "b" }, { id: "2", from: "a", to: "gone" }, { id: "3", from: "a", to: "a" }];
  expect(shownArrows(arrows, [card("a", 0, 0), card("b", 0, 0)]).map((x) => x.id)).toEqual(["1"]);
});

it("finds the top card under a point", () => {
  expect(cardAt([card("back", 0, 0), card("front", 50, 50)], { x: 60, y: 60 })?.id).toBe("front");
  expect(cardAt([card("back", 0, 0)], { x: 160, y: 60 })).toBeNull();
});

describe("a variant of a screen", () => {
  it("is named with the next letter, after the original's name", () => {
    expect(variantTitle("Sign in", ["Sign in"])).toBe("Sign in B");
    expect(variantTitle("Sign in", ["Sign in", "Sign in B"])).toBe("Sign in C");
  });

  it("goes right of the original and its variants on that row, and keeps which card it is of", () => {
    const sign = card("aaaaaa", 0, 0, 390, 844, { title: "Sign in", z: 2 });
    const b = card("bbbbbb", 422, 0, 390, 844, { title: "Sign in B", of: "aaaaaa" });
    const op = variantOp([sign, b], "bbbbbb", "<p>hi</p>");
    expect(op).toEqual({
      op: "card.add",
      cards: [{ card: expect.objectContaining({ kind: "screen", title: "Sign in C", of: "aaaaaa", x: 844, y: 0, w: 390, h: 844, z: 3 }), body: "<p>hi</p>" }],
    });
    const added = (op as Extract<typeof op, { op: "card.add" }>).cards[0]!.card;
    expect(added).not.toHaveProperty("id");
    expect(added).not.toHaveProperty("file");
  });
});
