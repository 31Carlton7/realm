import { describe, expect, it } from "vitest";
import { BoardCardSchema } from "@realm/contracts";
import { COPY_GAP, MIN_SIDE, cardsInBox, duplicateOp, movedBy, orderOps, placeOps, resizedBy, spanOf, toggled } from "./board-arrange";

const card = (id: string, f: Record<string, unknown> = {}) =>
  BoardCardSchema.parse({ id, kind: "note", file: `cards/${id}.md`, x: 0, y: 0, w: 100, h: 80, ...f });

describe("selecting", () => {
  it("a box drawn either way takes in every card it touches", () => {
    const cards = [card("aaaaaa"), card("bbbbbb", { x: 200 }), card("cccccc", { x: 400 })];
    expect(spanOf({ x: 250, y: 50 }, { x: 50, y: 10 })).toEqual({ x: 50, y: 10, w: 200, h: 40 });
    expect(cardsInBox(cards, spanOf({ x: 250, y: 50 }, { x: 50, y: 10 }))).toEqual(["aaaaaa", "bbbbbb"]);
    expect(cardsInBox(cards, { x: 100, y: 0, w: 100, h: 10 })).toEqual([]);
  });

  it("⇧-click adds a card or takes it away", () => {
    expect(toggled(["aaaaaa"], "bbbbbb")).toEqual(["aaaaaa", "bbbbbb"]);
    expect(toggled(["aaaaaa", "bbbbbb"], "aaaaaa")).toEqual(["bbbbbb"]);
  });
});

describe("moving and sizing", () => {
  it("moves on whole board units", () => {
    expect(movedBy({ x: 10, y: 20, w: 100, h: 80 }, 3.4, -2.6)).toEqual({ x: 13, y: 17, w: 100, h: 80 });
  });

  it("a corner sizes the card from the opposite corner, never under the least side", () => {
    const r = { x: 100, y: 100, w: 200, h: 150 };
    expect(resizedBy(r, "br", 30, 20)).toEqual({ x: 100, y: 100, w: 230, h: 170 });
    expect(resizedBy(r, "tl", 30, 20)).toEqual({ x: 130, y: 120, w: 170, h: 130 });
    expect(resizedBy(r, "tr", -500, -500)).toEqual({ x: 100, y: -400, w: MIN_SIDE, h: 650 });
    expect(resizedBy(r, "bl", 500, -500)).toEqual({ x: 300 - MIN_SIDE, y: 100, w: MIN_SIDE, h: MIN_SIDE });
  });

  it("writes one card.set per card that moved, naming only what changed", () => {
    const cards = [card("aaaaaa"), card("bbbbbb", { x: 200 })];
    const to = new Map([["aaaaaa", { x: 0, y: 0, w: 100, h: 80 }], ["bbbbbb", { x: 210, y: 0, w: 100, h: 90 }]]);
    expect(placeOps(cards, to)).toEqual([{ op: "card.set", id: "bbbbbb", fields: { x: 210, h: 90 } }]);
  });
});

describe("ordering", () => {
  const cards = [card("aaaaaa", { z: 0 }), card("bbbbbb", { z: 1 }), card("cccccc", { z: 2 }), card("dddddd", { z: 3 })];

  it("brings the chosen cards in front of the rest, keeping their own order", () => {
    expect(orderOps(cards, ["bbbbbb", "aaaaaa"], "front")).toEqual([
      { op: "card.set", id: "aaaaaa", fields: { z: 4 } },
      { op: "card.set", id: "bbbbbb", fields: { z: 5 } },
    ]);
  });

  it("sends them behind the rest, and leaves a card already there alone", () => {
    expect(orderOps(cards, ["dddddd"], "back")).toEqual([{ op: "card.set", id: "dddddd", fields: { z: -1 } }]);
    expect(orderOps(cards, ["aaaaaa"], "back")).toEqual([]);
  });
});

describe("duplicating", () => {
  it("copies each card beside itself and in front, a note with its text in a file of its own", () => {
    const cards = [card("aaaaaa", { title: "Plan", by: "Claude", rev: 4, z: 2 }), card("bbbbbb", { kind: "image", file: "assets/a.png", x: 300, z: 5 })];
    expect(duplicateOp(cards, ["aaaaaa", "bbbbbb"], { aaaaaa: "# Plan" })).toEqual({
      op: "card.add",
      cards: [
        { card: { kind: "note", title: "Plan", x: 100 + COPY_GAP, y: 0, w: 100, h: 80, z: 6 }, body: "# Plan" },
        { card: { kind: "image", title: "", x: 400 + COPY_GAP, y: 0, w: 100, h: 80, z: 7, file: "assets/a.png" } },
      ],
    });
  });

  it("copies nothing when nothing is chosen", () => {
    expect(duplicateOp([card("aaaaaa")], [], {})).toBeNull();
  });
});
