import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Transcript } from "./Transcript";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("./width-skip", () => ({
  skipRowsWhileWidthMoves: () => Object.assign(() => {}, { shown: () => calls.push("shown") }),
}));

afterEach(() => cleanup());

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

const blocks: Block[] = Array.from({ length: 6 }, (_, i): Block[] => [
  { kind: "user", text: `question ${i}`, ts: i * 2 },
  { kind: "assistant", messageId: `m${i}`, text: `answer ${i}`, streaming: false, ts: i * 2 + 1 },
]).flat();

describe("a chat shown again", () => {
  it("lets the far rows be skipped before anything reads the chat's layout", () => {
    const view = render(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model(blocks)} visible />);
    const scroller = document.querySelector<HTMLElement>(".transcript")!;
    let top = 0;
    const read = (value: () => number) => ({ get: () => { calls.push("read"); return value(); }, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", read(() => 4000));
    Object.defineProperty(scroller, "clientHeight", read(() => 600));
    Object.defineProperty(scroller, "scrollTop", { ...read(() => top), set: (v: number) => { top = v; } });

    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model(blocks)} visible={false} />);
    calls.length = 0;
    view.rerender(<Transcript sessionStatus="idle" onDecide={() => {}} transcript={model(blocks)} visible />);

    // The chat at its end is stuck there again on show, which reads its height: after the rows are skipped.
    expect(calls).toContain("read");
    expect(calls[0]).toBe("shown");
    expect(calls.filter((c) => c === "shown")).toHaveLength(1);
  });
});
