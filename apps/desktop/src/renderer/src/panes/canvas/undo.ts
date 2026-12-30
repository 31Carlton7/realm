import type { BoardApplyResult, BoardOp } from "@realm/contracts";

type Apply = (op: BoardOp) => Promise<BoardApplyResult>;

/** One step a person takes back with one ⌘Z: the inverses of the ops it sent, in the order they were sent. */
type Step = BoardOp[];

/**
 * A window's own changes to one board, and what takes each back. Only `run` puts a step here, with
 * the ops this window sends, so an agent's change, which reaches the board by `canvas.changed`, never
 * lands on it: ⌘Z takes back the person's last change and leaves the agent's later one where it is.
 */
export class UndoStack {
  private done: Step[] = [];
  private undone: Step[] = [];

  /**
   * Send `ops` as one step, in order. When one is refused, the ones already sent are taken back, so
   * the board is as it was, and the refusal is thrown. Answers each op's result.
   */
  async run(ops: readonly BoardOp[], apply: Apply): Promise<BoardApplyResult[]> {
    const { results, back } = await sendAll(ops, apply);
    if (back.length > 0) { this.done.push(back); this.undone = []; }
    return results;
  }

  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }

  /** Take back the last step by sending its inverses. False when there is nothing to take back. */
  undo(apply: Apply): Promise<boolean> { return this.move(this.done, this.undone, apply); }

  /** Do again what the last undo took back, by sending the inverses the undo answered with. */
  redo(apply: Apply): Promise<boolean> { return this.move(this.undone, this.done, apply); }

  private async move(from: Step[], to: Step[], apply: Apply): Promise<boolean> {
    const step = from.pop();
    if (!step) return false;
    // A refused step, most likely one naming a card that has gone since, leaves the board as it was
    // and is dropped, so the next ⌘Z reaches the step under it.
    const { back } = await sendAll([...step].reverse(), apply);
    if (back.length > 0) to.push(back);
    return true;
  }
}

/** Each op's result, and the inverses that take them all back, in the order they were sent. */
async function sendAll(ops: readonly BoardOp[], apply: Apply): Promise<{ results: BoardApplyResult[]; back: Step }> {
  const results: BoardApplyResult[] = [];
  for (const op of ops) {
    try {
      results.push(await apply(op));
    } catch (e) {
      for (const r of [...results].reverse()) if (r.inverse) await apply(r.inverse).catch(() => {});
      throw e;
    }
  }
  return { results, back: results.flatMap((r) => (r.inverse ? [r.inverse] : [])) };
}
