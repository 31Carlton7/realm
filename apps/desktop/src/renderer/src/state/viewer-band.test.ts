import { describe, expect, it } from "vitest";
import type { Block } from "../panes/session/transcript-model";
import { bandOf } from "./viewer";

const user = (text: string, ts: number): Block => ({ kind: "user", text, ts });
const said = (text: string, ts: number): Block => ({ kind: "assistant", messageId: `m${ts}`, text, streaming: false, ts });

describe("the viewer's turn card", () => {
  it("is nothing until the question has landed", () => {
    expect(bandOf([], false)).toBeNull();
    expect(bandOf([said("hello", 1)], false)).toBeNull();
  });

  it("holds the answer back and names the call in flight while the turn runs", () => {
    const blocks: Block[] = [user("Warm the sky", 1000), { kind: "tool", toolUseId: "t1", name: "Edit", input: { file_path: "/work/hero.png" }, result: null, ts: 2000 }];
    expect(bandOf(blocks, true)).toMatchObject({ ask: "Warm the sky", startedAt: 1000, endedAt: null, step: "Edit hero.png" });
  });

  it("closes at the last block with the last answer once the turn ends", () => {
    const blocks: Block[] = [user("Warm the sky", 1000), said("First thoughts", 2000), said("Done, v2 is on the stage.", 39000)];
    expect(bandOf(blocks, false)).toEqual({ ask: "Warm the sky", answer: "Done, v2 is on the stage.", startedAt: 1000, endedAt: 39000, step: null });
  });

  it("names the file a finished turn wrote", () => {
    const blocks: Block[] = [user("Warm the sky", 1000), { kind: "tool", toolUseId: "t1", name: "Write", input: { file_path: "/work/hero-v2.png" }, result: { content: "ok", isError: false }, ts: 2000 }, said("Done.", 3000)];
    expect(bandOf(blocks, false)).toMatchObject({ step: "Wrote hero-v2.png" });
  });
});
