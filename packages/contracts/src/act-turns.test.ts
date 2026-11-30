import { afterEach, describe, expect, it, vi } from "vitest";
import { ActTurns, untilDeadline } from "./act-turns";

afterEach(() => { vi.useRealTimers(); });

const held = () => {
  let release!: () => void;
  const done = new Promise<void>((r) => { release = r; });
  return { done, release };
};

describe("ActTurns", () => {
  it("runs acts under one key in the order they came, and acts under another key at once", async () => {
    const turns = new ActTurns("expired");
    const ran: string[] = [];
    const first = held();
    const a = turns.take("page", undefined, async () => { ran.push("a"); await first.done; });
    const b = turns.take("page", undefined, async () => { ran.push("b"); });
    const c = turns.take("other", undefined, async () => { ran.push("c"); });
    await c;
    expect(ran).toEqual(["a", "c"]);
    first.release();
    await Promise.all([a, b]);
    expect(ran).toEqual(["a", "c", "b"]);
  });

  it("refuses an act still queued at its own deadline, and never runs it", async () => {
    vi.useFakeTimers();
    const turns = new ActTurns("expired");
    void turns.take("page", Date.now() + 60_000, () => new Promise(() => {}));
    let ran = false;
    const late = turns.take("page", Date.now() + 1000, async () => { ran = true; });
    const settled = expect(late).rejects.toThrow("expired");
    await vi.advanceTimersByTimeAsync(1001);
    await settled;
    expect(ran).toBe(false);
  });

  it("hands the turn on at the holder's deadline even if its act never settles", async () => {
    vi.useFakeTimers();
    const turns = new ActTurns("expired");
    void turns.take("page", Date.now() + 1000, () => new Promise(() => {}));
    const next = turns.take("page", Date.now() + 60_000, async () => "ran");
    await vi.advanceTimersByTimeAsync(1001);
    expect(await next).toBe("ran");
  });

  it("hands the turn on when an act fails", async () => {
    const turns = new ActTurns("expired");
    await expect(turns.take("page", undefined, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await turns.take("page", undefined, async () => "ran")).toBe("ran");
  });
});

describe("untilDeadline", () => {
  it("passes calls through until the deadline, and refuses them after", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const send = untilDeadline(async (n: number) => { calls.push(n); return n; }, Date.now() + 1000);
    expect(await send(1)).toBe(1);
    vi.advanceTimersByTime(1001);
    await expect(send(2)).rejects.toThrow("ran out part-way");
    expect(calls).toEqual([1]);
  });
});
