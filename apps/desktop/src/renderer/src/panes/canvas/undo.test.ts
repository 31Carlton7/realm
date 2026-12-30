import { describe, expect, it } from "vitest";
import type { BoardApplyResult, BoardOp } from "@realm/contracts";
import { UndoStack } from "./undo";

/** A board of card x positions that answers each op as the service does, with the op that takes it back. */
function board(xs: Record<string, number>) {
  const sent: BoardOp[] = [];
  let refuse: string | null = null;
  const apply = async (op: BoardOp): Promise<BoardApplyResult> => {
    sent.push(op);
    if (op.op !== "card.set") throw new Error(`unexpected ${op.op}`);
    if (op.id === refuse || !(op.id in xs)) throw new Error(`no card ${op.id} on this board`);
    const before = xs[op.id]!;
    xs[op.id] = op.fields.x!;
    return { rev: 1, cards: [op.id], inverse: { op: "card.set", id: op.id, fields: { x: before } }, conflict: null };
  };
  return { xs, sent, apply, refuse: (id: string | null) => { refuse = id; } };
}
const move = (id: string, x: number): BoardOp => ({ op: "card.set", id, fields: { x } });

describe("UndoStack", () => {
  it("takes a step back by sending each op's inverse, last first, and never the op again", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.apply);
    b.sent.length = 0;
    expect(await stack.undo(b.apply)).toBe(true);
    expect(b.sent).toEqual([move("bbbbbb", 100), move("aaaaaa", 0)]);
    expect(b.xs).toEqual({ aaaaaa: 0, bbbbbb: 100 });
  });

  it("does it again with the inverses the undo answered, in the first order", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.apply);
    await stack.undo(b.apply);
    b.sent.length = 0;
    expect(await stack.redo(b.apply)).toBe(true);
    expect(b.sent).toEqual([move("aaaaaa", 10), move("bbbbbb", 110)]);
    await stack.undo(b.apply);
    expect(b.xs).toEqual({ aaaaaa: 0, bbbbbb: 100 });
  });

  it("answers false with nothing to take back or do again, and a new step drops what was undone", async () => {
    const b = board({ aaaaaa: 0 });
    const stack = new UndoStack();
    expect(await stack.undo(b.apply)).toBe(false);
    await stack.run([move("aaaaaa", 10)], b.apply);
    await stack.undo(b.apply);
    await stack.run([move("aaaaaa", 20)], b.apply);
    expect(stack.canRedo).toBe(false);
    expect(await stack.redo(b.apply)).toBe(false);
  });

  it("takes back the ops already sent when one of a step is refused, and keeps no step for it", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    b.refuse("bbbbbb");
    await expect(stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.apply)).rejects.toThrow("no card bbbbbb");
    expect(b.xs.aaaaaa).toBe(0);
    expect(stack.canUndo).toBe(false);
  });

  it("drops a step whose undo is refused, so the next undo reaches the step under it", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10)], b.apply);
    await stack.run([move("bbbbbb", 110)], b.apply);
    b.refuse("bbbbbb");
    await expect(stack.undo(b.apply)).rejects.toThrow();
    b.refuse(null);
    await stack.undo(b.apply);
    expect(b.xs.aaaaaa).toBe(0);
  });
});
