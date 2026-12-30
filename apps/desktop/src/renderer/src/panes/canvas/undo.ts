import type { BoardApplyResult, BoardOp } from "@realm/contracts";

/** The board as the stack reaches it: one op sent, and each card's `rev` as the board holds it now. */
export type UndoBoard = {
  apply: (op: BoardOp) => Promise<BoardApplyResult>;
  revs: () => Promise<ReadonlyMap<string, number>>;
};

/**
 * What takes back one op. For a `card.set`, `base` is the card's rev before that op and `rev` its rev
 * once it landed: a card whose rev has moved on since was changed by someone else after it, and its
 * old fields are not put back. Null for the other ops.
 */
type Back = { op: BoardOp; base: number | null; rev: number | null };

/** One step a person takes back with one ⌘Z: the inverses of the ops it sent, in the order they were sent. */
type Step = Back[];

/**
 * A window's own changes to one board, and what takes each back. Only `run` puts a step here, with
 * the ops this window sends, so an agent's change, which reaches the board by `canvas.changed`, never
 * lands on it. Nor is one undone by it: ⌘Z puts a card's old fields back only while the card is as
 * this window left it, so after an agent moved the same card, that card stays where the agent put it.
 */
export class UndoStack {
  private done: Step[] = [];
  private undone: Step[] = [];

  /**
   * Send `ops` as one step, in order. When one is refused, the ones already sent are taken back, so
   * the board is as it was, and the refusal is thrown. Answers each op's result.
   */
  async run(ops: readonly BoardOp[], board: UndoBoard): Promise<BoardApplyResult[]> {
    const { results, back } = await sendAll(ops, board, new Map(await board.revs()));
    if (back.length > 0) { this.done.push(back); this.undone = []; }
    return results;
  }

  /**
   * Keep a step whose ops were sent another way, or never sent: what takes back a note typed over several
   * saves, the text a person let go of for the agent's, or what a Figma import changed. `ops` are the
   * inverses in the order their changes were sent; ⌘Z sends them last first.
   */
  record(...ops: BoardOp[]): void {
    if (!ops.length) return;
    this.done.push(ops.map((op) => ({ op, base: null, rev: null })));
    this.undone = [];
  }

  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }

  /** Take back the last step by sending its inverses. False when there is nothing to take back. */
  undo(board: UndoBoard): Promise<boolean> { return this.move(this.done, this.undone, board); }

  /** Do again what the last undo took back, by sending the inverses the undo answered with. */
  redo(board: UndoBoard): Promise<boolean> { return this.move(this.undone, this.done, board); }

  private async move(from: Step[], to: Step[], board: UndoBoard): Promise<boolean> {
    const step = from.pop();
    if (!step) return false;
    const revs = new Map(await board.revs());
    const still = step.filter((b) => b.rev === null || (b.op.op === "card.set" && revs.get(b.op.id) === b.rev)).reverse();
    // A refused step, most likely one naming a card that has gone since, leaves the board as it was
    // and is dropped, so the next ⌘Z reaches the step under it.
    const { back } = await sendAll(still.map((b) => b.op), board, revs);
    if (back.length > 0) to.push(back);
    // The card is now as it was before this step, under a new rev, so the step under it that left the
    // card at that point takes the new rev as its own.
    for (const b of still) {
      if (b.op.op !== "card.set" || b.base === null) continue;
      const id = b.op.id, now = revs.get(id);
      for (const o of from.flat()) if (o.op.op === "card.set" && o.op.id === id && o.rev === b.base) o.rev = now ?? null;
    }
    return true;
  }
}

/**
 * Each op's result, and what takes them all back, in the order they were sent. `revs` is each card's
 * rev before the first op; a `card.set` adds one to its card's.
 */
async function sendAll(ops: readonly BoardOp[], board: UndoBoard, revs: Map<string, number>): Promise<{ results: BoardApplyResult[]; back: Step }> {
  const results: BoardApplyResult[] = [];
  const back: Step = [];
  for (const op of ops) {
    let result: BoardApplyResult;
    try {
      result = await board.apply(op);
    } catch (e) {
      for (const r of [...results].reverse()) if (r.inverse) await board.apply(r.inverse).catch(() => {});
      throw e;
    }
    results.push(result);
    let base: number | null = null, rev: number | null = null;
    if (op.op === "card.set") {
      base = revs.get(op.id) ?? -1;
      rev = base + 1;
      revs.set(op.id, rev);
    }
    if (result.inverse) back.push({ op: result.inverse, base, rev });
  }
  return { results, back };
}
