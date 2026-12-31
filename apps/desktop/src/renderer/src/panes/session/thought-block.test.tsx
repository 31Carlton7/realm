import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SessionStatus } from "@realm/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

const label = vi.hoisted(() => ({ calls: 0 }));
vi.mock("./ToolCard", async (load) => {
  const real = await load<typeof import("./ToolCard")>();
  return { ...real, groupLabel: (...args: Parameters<typeof real.groupLabel>) => { label.calls++; return real.groupLabel(...args); } };
});

import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { Transcript, windowStart } from "./Transcript";
import { thoughtTitle } from "./ThoughtBlock";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });
const think = (text: string, ts = 1): Block => ({ kind: "thinking", messageId: `t${ts}`, text, ts });
const bash = (id: string, command: string, ts: number, result: { content: string; isError: boolean } | null = { content: "ok", isError: false }, extra: object = {}): Block =>
  ({ kind: "tool", toolUseId: id, name: "Bash", input: { command }, ...(result ? { result, endedAt: ts + 400 } : {}), ts, ...extra }) as Block;
const say = (text: string, ts: number): Block => ({ kind: "assistant", messageId: `m${ts}`, text, streaming: false, ts });
const user: Block = { kind: "user", text: "fix it", ts: 0 };

const draw = (blocks: Block[], status: SessionStatus = "idle") => render(<Transcript transcript={model(blocks)} sessionStatus={status} onDecide={() => {}} />);
const rerenderWith = (r: ReturnType<typeof draw>, blocks: Block[], status: SessionStatus = "idle") =>
  r.rerender(<Transcript transcript={model(blocks)} sessionStatus={status} onDecide={() => {}} />);
const thought = () => document.querySelector<HTMLElement>(".thought")!;
const toggle = () => thought().querySelector<HTMLButtonElement>(".thought-toggle");

describe("a thought followed by calls", () => {
  it("is one block: its words are the title, the run's line is under them, and one click opens the calls", () => {
    draw([user, think("The height is set twice."), bash("a", "ls", 2), bash("b", "cat notes", 3), say("Found it.", 4)]);
    expect(document.querySelectorAll(".thought")).toHaveLength(1);
    expect(thought().querySelector(".thought-title p")!.textContent).toBe("The height is set twice.");
    expect(thought().querySelector(".thought-sub")!.textContent).toBe("Ran 2 commands");
    // THE MUTANT: the run drawn as its own row under the thought, as today.
    expect(document.querySelector(".tool-group-row")).toBeNull();
    const button = screen.getByRole("button", { name: "Show 2 tool calls" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-tool-use-id="a"]')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("Hide 2 tool calls");
    expect(thought().querySelectorAll(".thought-steps .tool-row")).toHaveLength(2);
  });

  it("says failures and calls Full access allowed on the line under the title, in their own tones", () => {
    draw([user, think("Run the tests."), bash("a", "pnpm test", 2, { content: "1 failed", isError: true }), bash("b", "ls", 3, undefined, { ranUnasked: true }), say("Done.", 4)]);
    const sub = thought().querySelector(".thought-sub")!;
    expect(sub.querySelector(".tool-failed")!.textContent).toBe("1 failed");
    expect(sub.querySelector('.tool-meta[data-tone="quiet"]')!.textContent).toBe("1 ran without asking");
    expect(thought().querySelector(".thought-title p")!.textContent).toBe("Run the tests.");
  });

  it("opens itself while its run works and on a turn that stopped on its failure, and a toggle wins for good", () => {
    const working = [user, think("Look."), bash("a", "ls", 2), bash("b", "cat notes", 3, null)];
    const r = draw(working, "running");
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(thought().querySelector(".thought-sub")!.textContent).toBe("Running cat notes");
    fireEvent.click(toggle()!);
    rerenderWith(r, [...working, bash("c", "pwd", 4, null)], "running");
    expect(toggle()!.getAttribute("aria-expanded")).toBe("false");
    cleanup();
    draw([user, think("Try it."), bash("a", "ls", 2), bash("b", "make", 3, { content: "boom", isError: true })], "idle");
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
  });

  it("with one call names that call under the title, and opens straight onto its details", () => {
    draw([user, think("List the folder."), bash("a", "ls src", 2), say("Here.", 3)]);
    expect(thought().querySelector(".thought-sub")!.textContent).toBe("Ranls src");
    expect(thought().querySelector(".thought-sub-verb")!.textContent).toBe("Ran");
    // The wrapper a tool row's command stands in: it carries the code face.
    expect(thought().querySelector(".thought-sub .tool-object")!.textContent).toBe("ls src");
    // No second row to click: the call's own row is the thought.
    expect(document.querySelector(".tool-row")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the call" }));
    expect(thought().querySelector(".thought-call .tool-body")).not.toBeNull();
    expect(document.querySelector(".tool-row")).toBeNull();
  });

  it("keeps a call that stands alone on its own line", () => {
    // A sub-agent's line reads the store for the session it started.
    const start: Block = { kind: "tool", toolUseId: "s", name: "agent_start", input: { task: "look" }, result: null, ts: 2 };
    render(<StoreContext.Provider value={createAppStore(fakeApi())}>
      <Transcript transcript={model([user, think("Ask the team."), start])} sessionStatus="idle" onDecide={() => {}} />
    </StoreContext.Provider>);
    expect(thought().querySelector(".thought-sub")).toBeNull();
    expect(toggle()).toBeNull();
    expect(thought().querySelector('[data-tool-use-id="s"]')).toBeNull();
  });
});

describe("a thought with nothing after it", () => {
  it("is the same grid with no line under it and no chevron", () => {
    draw([user, think("Say it plainly."), say("Done.", 3)]);
    expect(thought().querySelector(".thought-sub")).toBeNull();
    expect(toggle()).toBeNull();
    fireEvent.click(thought().querySelector(".thought-head")!);
    expect(thought().hasAttribute("data-open")).toBe(false);
  });

  it("offers to open only when it is cut, and opens whole", () => {
    draw([user, think("First thing.\n\nSecond thing.\n\n- a\n- b"), say("Done.", 3)]);
    const button = screen.getByRole("button", { name: "Show the whole thought" });
    expect(thought().querySelector(".thought-title")!.hasAttribute("data-folded")).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // Open, nothing is cut, and the button that closes it stays.
    expect(screen.getByRole("button", { name: "Hide the whole thought" })).toBeTruthy();
  });
});

describe("a thought's words", () => {
  it("draw inline markdown, and Codex's bold heading reads as a plain title", () => {
    expect(thoughtTitle("**Inspecting the sidebar**")).toBe("Inspecting the sidebar");
    expect(thoughtTitle("**Inspecting**\n\nThen more.")).toBe("Inspecting\n\nThen more.");
    expect(thoughtTitle("Keep **this** bold")).toBe("Keep **this** bold");
    draw([user, think("**Inspecting the sidebar**"), bash("a", "ls", 2), say("ok", 3)]);
    expect(thought().querySelector(".thought-title p")!.textContent).toBe("Inspecting the sidebar");
    expect(thought().querySelector(".thought-title strong")).toBeNull();
    cleanup();
    draw([user, think("Read `setHeight` **twice**"), bash("a", "ls", 2), say("ok", 3)]);
    expect(thought().querySelector(".thought-title code")!.textContent).toBe("setHeight");
    expect(thought().querySelector(".thought-title strong")!.textContent).toBe("twice");
  });

  it("stay selectable: a click that ends a drag across them does not toggle", () => {
    draw([user, think("Select me."), bash("a", "ls", 2), bash("b", "pwd", 3), say("ok", 4)]);
    const words = thought().querySelector(".thought-title p")!.firstChild!;
    vi.spyOn(document, "getSelection").mockReturnValue({ isCollapsed: false, anchorNode: words } as unknown as Selection);
    fireEvent.click(thought().querySelector(".thought-title p")!);
    expect(toggle()!.getAttribute("aria-expanded")).toBe("false");
    vi.restoreAllMocks();
    // With nothing selected, a click anywhere on the block opens it.
    fireEvent.click(thought().querySelector(".thought-title p")!);
    expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(toggle()!.tagName).toBe("BUTTON");
  });
});

describe("a run with no thought before it", () => {
  it("is drawn as it is today", () => {
    draw([user, bash("a", "ls", 2), bash("b", "pwd", 3), say("ok", 4)]);
    expect(document.querySelector(".thought")).toBeNull();
    expect(screen.getByRole("button", { name: "2 tool calls" }).classList.contains("tool-group-row")).toBe(true);
  });
});

describe("live", () => {
  it("joins the first call to the thought already on screen without remounting it", () => {
    const r = draw([user, think("Look first.", 1)], "running");
    const before = thought();
    const enter = before.getAttribute("data-enter");
    rerenderWith(r, [user, think("Look first.", 1), bash("a", "ls", 2, null)], "running");
    expect(thought()).toBe(before);
    expect(thought().getAttribute("data-enter")).toBe(enter);
    rerenderWith(r, [user, think("Look first.", 1), bash("a", "ls", 2), bash("b", "pwd", 3, null)], "running");
    expect(thought()).toBe(before);
    expect(thought().querySelector(".thought-sub")!.textContent).toBe("Running pwd");
  });

  it("draws no settled block again when an event lands elsewhere in the log", () => {
    const settled = [user, think("Look."), bash("a", "ls", 2), bash("b", "pwd", 3)];
    const r = draw([...settled, say("Found", 4)]);
    const before = label.calls;
    expect(before).toBeGreaterThan(0);
    rerenderWith(r, [...settled, say("Found", 4), user, say("More", 6)]);
    // THE MUTANT: the block without its memo, which redraws its line on every event.
    expect(label.calls).toBe(before);
  });
});

describe("the window over a long log", () => {
  it("never opens between a thought and its run", () => {
    const blocks: Block[] = [say("a", 1), say("b", 2), think("plan", 3), bash("x", "ls", 4), bash("y", "pwd", 5), bash("z", "id", 6), say("c", 7), say("d", 8)];
    // A cut at the second call moves back to the thought; one in plain prose stays put.
    expect(windowStart(blocks, 4, blocks.length, 0)).toBe(2);
    expect(windowStart(blocks, 2, blocks.length, 0)).toBe(6);
  });
});
