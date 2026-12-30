import { describe, expect, it } from "vitest";
import type { BoardApplyResult, BoardOp } from "@realm/contracts";
import { UndoStack } from "./undo";

/**
 * A board of card x positions that answers each op as the service does, with the op that takes it
 * back, and counts each card's changes in its `rev`. `agent` changes a card as another writer would.
 */
function board(xs: Record<string, number>) {
  const sent: BoardOp[] = [];
  const revs = new Map(Object.keys(xs).map((id) => [id, 1]));
  let refuse: string | null = null;
  const set = (id: string, x: number) => { xs[id] = x; revs.set(id, revs.get(id)! + 1); };
  const apply = async (op: BoardOp): Promise<BoardApplyResult> => {
    sent.push(op);
    if (op.op !== "card.set") throw new Error(`unexpected ${op.op}`);
    if (op.id === refuse || !(op.id in xs)) throw new Error(`no card ${op.id} on this board`);
    const before = xs[op.id]!;
    set(op.id, op.fields.x!);
    return { rev: 1, cards: [op.id], inverse: { op: "card.set", id: op.id, fields: { x: before } }, conflict: null };
  };
  const io = { apply, revs: async () => new Map(revs) };
  return { xs, sent, io, agent: set, refuse: (id: string | null) => { refuse = id; } };
}
const move = (id: string, x: number): BoardOp => ({ op: "card.set", id, fields: { x } });

describe("UndoStack", () => {
  it("takes a step back by sending each op's inverse, last first, and never the op again", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.io);
    b.sent.length = 0;
    expect(await stack.undo(b.io)).toBe(true);
    expect(b.sent).toEqual([move("bbbbbb", 100), move("aaaaaa", 0)]);
    expect(b.xs).toEqual({ aaaaaa: 0, bbbbbb: 100 });
  });

  it("does it again with the inverses the undo answered, in the first order", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.io);
    await stack.undo(b.io);
    b.sent.length = 0;
    expect(await stack.redo(b.io)).toBe(true);
    expect(b.sent).toEqual([move("aaaaaa", 10), move("bbbbbb", 110)]);
    await stack.undo(b.io);
    expect(b.xs).toEqual({ aaaaaa: 0, bbbbbb: 100 });
  });

  it("answers false with nothing to take back or do again, and a new step drops what was undone", async () => {
    const b = board({ aaaaaa: 0 });
    const stack = new UndoStack();
    expect(await stack.undo(b.io)).toBe(false);
    await stack.run([move("aaaaaa", 10)], b.io);
    await stack.undo(b.io);
    await stack.run([move("aaaaaa", 20)], b.io);
    expect(stack.canRedo).toBe(false);
    expect(await stack.redo(b.io)).toBe(false);
  });

  it("takes back the ops already sent when one of a step is refused, and keeps no step for it", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    b.refuse("bbbbbb");
    await expect(stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.io)).rejects.toThrow("no card bbbbbb");
    expect(b.xs.aaaaaa).toBe(0);
    expect(stack.canUndo).toBe(false);
  });

  it("drops a step whose undo is refused, so the next undo reaches the step under it", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10)], b.io);
    await stack.run([move("bbbbbb", 110)], b.io);
    b.refuse("bbbbbb");
    await expect(stack.undo(b.io)).rejects.toThrow();
    b.refuse(null);
    await stack.undo(b.io);
    expect(b.xs.aaaaaa).toBe(0);
  });

  it("leaves a card an agent changed after the person: its old fields are not put back, the step's other cards are", async () => {
    const b = board({ aaaaaa: 0, bbbbbb: 100 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10), move("bbbbbb", 110)], b.io);
    b.agent("aaaaaa", 500);
    b.sent.length = 0;
    expect(await stack.undo(b.io)).toBe(true);
    expect(b.sent).toEqual([move("bbbbbb", 100)]);
    expect(b.xs).toEqual({ aaaaaa: 500, bbbbbb: 100 });
    // What the undo took back is all a redo does again.
    b.sent.length = 0;
    await stack.redo(b.io);
    expect(b.sent).toEqual([move("bbbbbb", 110)]);
  });

  it("takes back a card the person moved twice, step by step, while no one else changed it", async () => {
    const b = board({ aaaaaa: 0 });
    const stack = new UndoStack();
    await stack.run([move("aaaaaa", 10)], b.io);
    await stack.run([move("aaaaaa", 20)], b.io);
    await stack.undo(b.io);
    await stack.undo(b.io);
    expect(b.xs.aaaaaa).toBe(0);
    await stack.redo(b.io);
    await stack.redo(b.io);
    expect(b.xs.aaaaaa).toBe(20);
  });
});
