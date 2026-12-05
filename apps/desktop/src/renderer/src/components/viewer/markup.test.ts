import { describe, expect, it } from "vitest";
import type { Mark, Marking } from "../../state/viewer";
import { addMark, arrowHead, boxOf, keepable, markWidth, markedName, undoMark } from "./markup";

const marking = (marks: Mark[] = []): Marking => ({ path: "/work/hero.png", natural: { w: 400, h: 300 }, marks, drawing: true, tool: "pen", colour: "red" });
const pen: Mark = { tool: "pen", colour: "red", points: [[1, 1], [5, 5]], width: 3 };
const box: Mark = { tool: "box", colour: "blue", points: [[50, 40], [10, 20]], width: 3 };

describe("undo", () => {
  it("takes back the newest mark, one at a time, and stops at none", () => {
    const m = addMark(addMark(marking(), pen), box);
    expect(m.marks).toEqual([pen, box]);
    const once = undoMark(m);
    // THE MUTANT: slice(1) — undo takes the oldest mark, not the one just drawn.
    expect(once.marks).toEqual([pen]);
    expect(undoMark(undoMark(once)).marks).toEqual([]);
  });

  it("leaves the tool, the colour and the file alone", () => {
    const m = undoMark(addMark(marking(), box));
    expect(m).toMatchObject({ path: "/work/hero.png", tool: "pen", colour: "red", drawing: true });
  });

  it("never changes the marking it was given", () => {
    const m = marking([pen]);
    undoMark(m); addMark(m, box);
    expect(m.marks).toEqual([pen]);
  });
});

describe("the shapes", () => {
  it("spans a box whichever way it was dragged", () => {
    expect(boxOf(box)).toEqual({ x: 10, y: 20, w: 40, h: 20 });
  });

  it("puts an arrow's tip on the end it was dragged to, its wings behind it", () => {
    const [left, tip, right] = arrowHead([0, 0], [100, 0], 3);
    expect(tip).toEqual([100, 0]);
    expect(left![0]).toBeLessThan(100);
    expect(right![0]).toBeLessThan(100);
    expect(left![1]).toBeCloseTo(-right![1]!);
  });

  it("keeps a dot from the pen, but not an arrow or a box nobody dragged, nor empty text", () => {
    expect(keepable({ ...pen, points: [[1, 1]] }, 1)).toBe(true);
    expect(keepable({ ...box, points: [[10, 10], [11, 10]] }, 1)).toBe(false);
    // Zoomed in 8×, the same one-pixel drag is eight on screen, which was meant.
    expect(keepable({ ...box, points: [[10, 10], [11, 10]] }, 8)).toBe(true);
    expect(keepable({ tool: "text", colour: "white", points: [[1, 1]], width: 20, text: "  " }, 1)).toBe(false);
  });

  it("sizes a mark as it looks on screen, so one drawn zoomed in is finer on the picture", () => {
    expect(markWidth("pen", 1)).toBe(3);
    expect(markWidth("pen", 2)).toBe(1.5);
    expect(markWidth("highlighter", 0.5)).toBe(32);
  });

  it("names the copy after the file", () => {
    expect(markedName("/work/hero.png")).toBe("hero-marked.png");
    expect(markedName("/work/Makefile")).toBe("Makefile-marked.png");
  });
});
