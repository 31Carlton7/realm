import { describe, expect, it } from "vitest";
import { TranscriptRetention } from "./transcript-retention";

describe("which transcripts a window lets go of", () => {
  it("keeps a held one however long, and drops one let go once its grace is up", () => {
    const r = new TranscriptRetention(1000, 10);
    r.hold("a"); r.hold("b");
    r.release("b", 0);
    expect(r.evict(["a", "b"], 999)).toEqual([]);
    expect(r.nextDueIn(999)).toBe(1);
    expect(r.evict(["a", "b"], 1000)).toEqual(["b"]);
    expect(r.evict(["a"], 1_000_000)).toEqual([]);
  });

  it("counts holds, so a session shown in two panes stays while either shows it", () => {
    const r = new TranscriptRetention(0, 0);
    r.hold("a"); r.hold("a");
    r.release("a", 0);
    expect(r.evict(["a"], 5)).toEqual([]);
    r.release("a", 5);
    expect(r.evict(["a"], 5)).toEqual(["a"]);
  });

  it("keeps no more than the cap of those let go, dropping the one let go longest ago first", () => {
    const r = new TranscriptRetention(60_000, 2);
    for (const [i, id] of ["a", "b", "c"].entries()) { r.hold(id); r.release(id, i); }
    expect(r.evict(["a", "b", "c"], 10)).toEqual(["a"]);
    // Held again before its time: it is no longer waiting to go.
    r.hold("b");
    r.hold("d"); r.release("d", 20);
    expect(r.evict(["b", "c", "d"], 30)).toEqual([]);
  });

  it("counts one read with no holder as let go when first seen, and forgets what is gone", () => {
    const r = new TranscriptRetention(100, 10);
    expect(r.evict(["x"], 50)).toEqual([]);
    expect(r.nextDueIn(50)).toBe(100);
    expect(r.evict([], 60)).toEqual([]);
    expect(r.nextDueIn(60)).toBeNull();
  });
});
