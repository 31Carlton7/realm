/** Whether `deadline` (epoch ms) has passed. No deadline never passes. */
const pastDeadline = (deadline: number | undefined): boolean => deadline !== undefined && Date.now() > deadline;

/** `fn`, refusing every call once `deadline` has passed, so an act that stalls part-way sends nothing
 *  more once whoever asked for it has stopped waiting. */
export function untilDeadline<A extends unknown[], R>(fn: (...args: A) => Promise<R>, deadline: number | undefined): (...args: A) => Promise<R> {
  return (...args) => (pastDeadline(deadline) ? Promise.reject(new Error("this act's time ran out part-way, so the rest of it was not sent")) : fn(...args));
}

/** `p`'s value, or false once `deadline` passes first. No deadline waits for `p`. */
async function byDeadline(p: Promise<boolean>, deadline: number | undefined): Promise<boolean> {
  if (deadline === undefined) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now())); });
  try { return await Promise.race([p, expired]); } finally { clearTimeout(timer); }
}

/**
 * Acts on one surface take turns, each bounded by its deadline: the moment whoever asked for it stops
 * waiting and tells the agent it failed. A page, Realm's own window and a machine's screen each keep
 * one of these, so two sessions' acts on one surface never interleave, and an act that never settles
 * (a click that opens `alert()`, a guest that stops answering) holds the others up only until then.
 */
export class ActTurns {
  private readonly turns = new Map<string, Promise<void>>();

  /** `expired` is the refusal an act gets when its deadline passes while it waits its turn. */
  constructor(private readonly expired: string) {}

  /**
   * Run `fn` once every act queued before it under `key` has finished or outlived its deadline. An act
   * still queued at its own deadline is refused and never runs. The turn is handed on when `fn` settles
   * or its deadline passes, whichever is first.
   */
  async take<T>(key: string, deadline: number | undefined, fn: () => Promise<T>): Promise<T> {
    const before = this.turns.get(key) ?? Promise.resolve();
    const run = (async () => {
      if (!(await byDeadline(before.then(() => true), deadline)) || pastDeadline(deadline)) throw new Error(this.expired);
      return fn();
    })();
    const after = before.then(() => byDeadline(run.then(() => true, () => true), deadline)).then(() => {});
    this.turns.set(key, after);
    try { return await run; } finally { if (this.turns.get(key) === after) this.turns.delete(key); }
  }
}
