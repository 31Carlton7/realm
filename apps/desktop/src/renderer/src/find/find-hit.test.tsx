import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";

vi.mock("../rpc/client", () => ({
  rpc: () => ({
    on: () => () => {},
    call: async (method: string) => method === "search.sessions"
      ? [{ sessionId: "sess1", spaceId: "s1", title: "Agent", seq: 401, snippet: [{ text: "alpha", match: true }] }]
      : [],
  }),
}));

import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { Transcript } from "../panes/session/Transcript";
import type { Block, Transcript as TranscriptModel } from "../panes/session/transcript-model";
import { FindBar } from "./FindBar";
import { finderFor } from "./finders";
import { findRanges } from "./text-find";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const model = (blocks: Block[], extra: Partial<TranscriptModel> = {}): TranscriptModel => ({
  blocks, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 },
  init: null, run: null, feedback: {}, summary: null, promptHint: null, ...extra,
});

/** Turns from `from` to `to`, a prompt and an answer each, both naming "alpha", at their own seqs. */
function turns(from: number, to: number, hit: { seq: number; text: string }): Block[] {
  const blocks: Block[] = [];
  for (let n = from; n <= to; n++) {
    const prompt = 2 * n, answer = 2 * n + 1;
    blocks.push({ kind: "user", text: prompt === hit.seq ? hit.text : `alpha prompt ${n}`, seq: prompt, ts: n });
    blocks.push({ kind: "assistant", messageId: `m${n}`, text: answer === hit.seq ? hit.text : `alpha answer ${n}`, streaming: false, seq: answer, ts: n });
  }
  return blocks;
}

/**
 * A session whose store holds its last 300 turns, with 150 more still on the server; the transcript
 * draws its newest 400 blocks. `unread`: a session opened for the first time, which draws nothing
 * until `readLog` is called.
 */
async function mount(hit: { seq: number; text: string }, face: "chat" | "terminal" = "chat", unread = false) {
  const store = createAppStore(fakeApi({
    sessions: [session("sess1", "s1", { status: "idle" })],
    items: { s1: [item("i1", "s1", { kind: "session" as const, refId: "sess1", title: "Agent" })] },
  }));
  await store.getState().boot();
  // Fake time from here, so how far the bar gets depends on the steps taken and not on how fast the
  // machine draws 900 messages: on a slow runner each draw ate enough of a wall-clock wait to fail it.
  vi.useFakeTimers();
  const older = turns(0, 149, hit), newer = turns(150, 449, hit);
  let reads = 0;
  let readLog = () => {};
  function Pane() {
    const pane = useRef<HTMLDivElement>(null);
    const [t, setT] = useState(() => model(unread ? [] : newer, unread ? {} : { earlier: { from: 300, settledAt: null } }));
    readLog = () => setT(model(newer, { earlier: { from: 300, settledAt: null } }));
    const onEarlier = async () => {
      reads++;
      await Promise.resolve();
      setT((cur) => ({ ...cur, blocks: [...older, ...cur.blocks], base: -older.length, earlier: undefined }));
    };
    return (
      <div ref={pane}>
        <FindBar itemId="i1" sessionId="sess1" spaceId="s1" paneRef={pane} />
        <Transcript transcript={t} sessionStatus="idle" onDecide={() => {}} onEarlier={onEarlier} face={face} />
      </div>
    );
  }
  render(<StoreContext.Provider value={store}><Pane /></StoreContext.Provider>);
  return { reads: () => reads, readLog: () => act(() => readLog()) };
}

/** Six seconds of the bar's waits (it finds again 120 ms after each redraw), more than reading back
 *  to the hit takes. */
async function settle() {
  for (let i = 0; i < 30; i++) await act(() => vi.advanceTimersByTimeAsync(200));
}

/** The bar's count is on the match inside the element holding `text`. */
async function expectOn(text: string) {
  await settle();
  const row = screen.getByText(text);
  const col = document.querySelector(".transcript-col")!;
  const ranges = findRanges(col, "alpha");
  const at = ranges.findIndex((r) => row.contains(r.startContainer));
  expect(at).toBeGreaterThanOrEqual(0);
  expect(document.querySelector(".find-count")!.textContent).toBe(`${at + 1} of ${ranges.length}${document.querySelector(".transcript-earlier") ? "+" : ""}`);
}

describe("a hit picked from All sessions", () => {
  it("reads the log back to a prompt on the server and lands on it", async () => {
    const { reads } = await mount({ seq: 40, text: "alpha the old prompt" });
    // THE MUTANT: dropping the hit's seq, so the bar finds only in the newest turns drawn.
    act(() => finderFor("i1")!.open({ query: "alpha", scope: "session", seq: 40 }));
    await expectOn("alpha the old prompt");
    expect(reads()).toBe(1);
  }, 15_000);

  it.each(["chat", "terminal"] as const)("draws back to an answer the store already holds and lands on it (%s)", async (face) => {
    const { reads } = await mount({ seq: 2 * 200 + 1, text: "alpha the old answer" }, face);
    act(() => finderFor("i1")!.open({ query: "alpha", scope: "session", seq: 401 }));
    await expectOn("alpha the old answer");
    // Drawn from memory: nothing read from the server.
    expect(reads()).toBe(0);
  }, 15_000);

  it("lands on a hit in the session it was picked from", async () => {
    Element.prototype.scrollIntoView = () => {};
    await mount({ seq: 401, text: "alpha the old answer" });
    act(() => finderFor("i1")!.open({ query: "alpha", scope: "all" }));
    await settle();
    // THE MUTANT: going back to This session without the hit's seq, on the newest match drawn.
    fireEvent.click(screen.getByRole("option", { name: /Agent/ }));
    await expectOn("alpha the old answer");
  }, 15_000);

  // A session opened for the first time draws nothing until its log is read, and the read can land
  // on either side of the bar opening on it.
  it.each(["before the bar opens", "just after it opens", "after the bar has looked"] as const)("waits for a session opened for the first time to read its log: read %s", async (when) => {
    const { readLog } = await mount({ seq: 40, text: "alpha the old prompt" }, "chat", true);
    if (when === "before the bar opens") readLog();
    // THE MUTANT: giving up on the hit while nothing is drawn yet.
    act(() => finderFor("i1")!.open({ query: "alpha", scope: "session", seq: 40 }));
    if (when === "just after it opens") readLog();
    if (when === "after the bar has looked") {
      await settle();
      expect(document.querySelector(".find-count")!.textContent).toBe("No matches");
      readLog();
    }
    await expectOn("alpha the old prompt");
  }, 15_000);
});
