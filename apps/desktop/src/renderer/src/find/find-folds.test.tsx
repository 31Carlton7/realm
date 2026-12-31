import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";

vi.mock("../rpc/client", () => ({ rpc: () => ({ on: () => () => {}, call: async () => [] }) }));

import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, item, session } from "../state/store.test-fakes";
import { Transcript } from "../panes/session/Transcript";
import { resetTerminalFolds } from "../panes/session/TerminalTranscript";
import type { Block, Transcript as TranscriptModel } from "../panes/session/transcript-model";
import { FindBar } from "./FindBar";
import { finderFor } from "./finders";
import { findRanges, matchTop } from "./text-find";

afterEach(() => { cleanup(); resetTerminalFolds(); });

const model = (blocks: Block[]): TranscriptModel => ({
  blocks, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 },
  init: null, run: null, feedback: {}, summary: null, promptHint: null,
});
const bash = (id: string, command: string, content: string, ts: number): Block =>
  ({ kind: "tool", toolUseId: id, name: "Bash", input: { command }, result: { content, isError: false }, ts });

async function mount(blocks: Block[], face: "chat" | "terminal") {
  const store = createAppStore(fakeApi({
    sessions: [session("sess1", "s1", { status: "idle" })],
    items: { s1: [item("i1", "s1", { kind: "session" as const, refId: "sess1", title: "Agent" })] },
  }));
  await store.getState().boot();
  function Pane() {
    const pane = useRef<HTMLDivElement>(null);
    return (
      <div ref={pane}>
        <FindBar itemId="i1" sessionId="sess1" spaceId="s1" paneRef={pane} />
        <Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} face={face} />
      </div>
    );
  }
  render(<StoreContext.Provider value={store}><Pane /></StoreContext.Provider>);
  act(() => finderFor("i1")!.open({ query: "needle" }));
  return screen.getByLabelText("Find in session");
}

const expanded = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-expanded");

describe("find in folded text", () => {
  it("counts a match inside a closed fold, and opens the fold when it steps to it", async () => {
    const field = await mount([
      { kind: "user", text: "start", ts: 0 },
      { kind: "thinking", messageId: "m0", text: "the needle in a thought", ts: 1 },
      bash("a", "ls", "nothing here", 2),
      bash("b", "cat notes", "a needle in a result", 3),
      { kind: "user", text: "keep going with the needle", goal: "continuation", ts: 4 },
      { kind: "assistant", messageId: "m1", text: "done", streaming: false, ts: 5 },
    ], "chat");
    // Thought, the second call's result, the same result raw, the goal's prompt.
    // THE MUTANT: drawing a fold's body only once it is open, so find never sees the words in it.
    await waitFor(() => expect(screen.getByText("1 of 4")).toBeTruthy());
    // The first match is in the thought's title, already on screen: nothing opens for it.
    expect(expanded(/2 tool calls/)).toBe("false");
    expect(expanded(/continued this goal/)).toBe("false");

    // The next opens the thought's run, and the call inside it, but not the raw payloads under the call.
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByText("2 of 4")).toBeTruthy();
    expect(expanded(/2 tool calls/)).toBe("true");
    const card = document.querySelector('[data-tool-use-id="b"]')!;
    expect(card.querySelector(".tool-row")!.getAttribute("aria-expanded")).toBe("true");
    expect(card.querySelector(".tool-raw-toggle")!.getAttribute("aria-expanded")).toBe("false");
    // The other call in the run had nothing to find and stays shut.
    expect(document.querySelector('[data-tool-use-id="a"] .tool-row')!.getAttribute("aria-expanded")).toBe("false");

    fireEvent.keyDown(field, { key: "Enter" });
    expect(card.querySelector(".tool-raw-toggle")!.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(expanded(/continued this goal/)).toBe("true");
  });

  it("opens a thought when the match is in the part of it cut from its title", async () => {
    await mount([
      { kind: "user", text: "start", ts: 0 },
      { kind: "thinking", messageId: "m0", text: "First look around.\n\nThen the needle.", ts: 1 },
      { kind: "assistant", messageId: "m1", text: "done", streaming: false, ts: 2 },
    ], "chat");
    await waitFor(() => expect(screen.getByText("1 of 1")).toBeTruthy());
    // THE MUTANT: a cut title that find does not know is folded, so the match stays out of sight.
    expect(expanded(/whole thought/)).toBe("true");
  });

  it("finds in a terminal transcript's clipped output and folded thoughts", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => (i === 15 ? "line with the needle" : `line ${i}`)).join("\n");
    await mount([
      { kind: "user", text: "start", ts: 0 },
      { kind: "thinking", messageId: "m0", text: "a needle thought", ts: 1 },
      { kind: "assistant", messageId: "m1", text: "looking", streaming: false, ts: 2 },
      bash("a", "cat big", lines, 3),
      { kind: "assistant", messageId: "m2", text: "done", streaming: false, ts: 4 },
    ], "terminal");
    await waitFor(() => expect(screen.getByText("1 of 2")).toBeTruthy());
    const field = screen.getByLabelText("Find in session");
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("button", { name: /Show less/ })).toBeTruthy());
  });
});

describe("matchTop", () => {
  it("puts a match in a hidden fold where the fold is", () => {
    // jsdom lays nothing out, so the boxes are given: the fold's parent is drawn, the fold is not.
    const root = document.createElement("div");
    root.innerHTML = "<section><div class='fold' hidden><p>the needle</p></div></section>";
    const section = root.querySelector("section")!;
    const box = (top: number) => ({ top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 0, 0));
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
      return (this === section ? [box(300)] : []) as unknown as DOMRectList;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return this === section ? box(300) : new DOMRect(); });
    // THE MUTANT: reading the hidden match's own empty box, which puts it at the window's top.
    expect(matchTop(findRanges(root, "needle")[0]!)).toBe(300);
    vi.restoreAllMocks();
  });
});
