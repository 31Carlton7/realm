import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Transcript } from "./Transcript";
import { CLIP_HEAD, CLIP_TAIL, clipLines, resetTerminalFolds } from "./TerminalTranscript";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";

afterEach(() => { cleanup(); resetTerminalFolds(); });

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null });

const tool = (id: string, name: string, input: Record<string, unknown>, content: string | null, over: Partial<Extract<Block, { kind: "tool" }>> = {}): Block =>
  ({ kind: "tool", toolUseId: id, name, input, result: content === null ? null : { content, isError: false }, ts: 1_000, ...over });

const terminal = (blocks: Block[], cwd = "/w/acme-api") => render(
  <Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} face="terminal" cwd={cwd} terminalHead={{ agent: "Claude", branch: "main" }} />,
);

/** What the transcript says, line by line, as a reader would read it off the screen. */
const lines = () => [...document.querySelectorAll(".terminal-view .t-block > .x, .terminal-view .out .l, .terminal-view .expander")]
  .map((el) => el.textContent!.replace(/\s+/g, " ").trim());

/** 205 lines of output: a header, 200 runs, a blank, and three summary lines, the last the verdict. */
const vitest = ["RUN v3.2.4", ...Array.from({ length: 200 }, (_, i) => `✓ retry (${i + 1}/200)`), "", "Test Files 1 passed", "Tests 200 passed", "Duration 4.81s"].join("\n");

describe("clipLines", () => {
  it("keeps five lines whole and folds a sixth into the first three, the count, and the last two", () => {
    expect(clipLines([1, 2, 3, 4, 5])).toBeNull();
    expect(clipLines([1, 2, 3, 4, 5, 6])).toEqual({ head: [1, 2, 3], hidden: [4], tail: [5, 6] });
    expect(CLIP_HEAD + CLIP_TAIL).toBe(5);
  });
});

describe("Terminal view", () => {
  it("draws each kind of block as its terminal line, in the order the log has them", () => {
    terminal([
      { kind: "user", text: "Why is the retry test flaky?", ts: 0 },
      { kind: "thinking", messageId: "m0", text: "It sleeps a fixed 50 ms.", ts: 1_000 },
      tool("t1", "Read", { file_path: "/w/acme-api/src/queue/retry.test.ts" }, "     1\timport x\n     2\tit()\n     3\t", { ts: 5_000 }),
      { kind: "assistant", messageId: "m1", text: "The test sleeps a fixed **50 ms**. I'll wait on `ready`.", streaming: false, ts: 6_000 },
      { kind: "run", ms: 38_000, startedAt: 0, ts: 40_000, derived: true },
    ]);
    expect(document.querySelector(".t-head")!.textContent).toBe("acme-api·Claude·/w/acme-apimain");
    expect(lines()).toEqual([
      "Why is the retry test flaky?",
      "Thought for 4s",
      "Read(src/queue/retry.test.ts)",
      "⎿Read 3 lines",
      "The test sleeps a fixed 50 ms. I'll wait on ready.",
      "Worked for 38s",
    ]);
    // The prompt keeps the mark the scroll track and the landing find it by.
    expect(document.querySelector(".t-user")!.getAttribute("data-prompt")).toMatch(/^user:/);
    expect(document.querySelector(".t-tool .g.dot")!.getAttribute("data-state")).toBe("ok");
    // The answer's inline code is drawn as code, with no chip.
    expect(document.querySelector(".t-text code")!.textContent).toBe("ready");
  });

  it("says whose words a message is, and that an fyi was not asked", () => {
    terminal([
      { kind: "user", text: "check this", from: { sessionId: "s2", title: "Reviewer" }, ts: 1 },
      { kind: "user", text: "the icon is in", from: { sessionId: "s3", title: "@design" }, fyi: true, ts: 2 },
      { kind: "user", text: "Team board: #7 merged.", from: { sessionId: "s1", title: "Realm" }, board: true, ts: 3 },
    ]);
    expect([...document.querySelectorAll(".t-user .q")].map((e) => e.textContent)).toEqual(["Reviewer: ", "FYI from @design: ", "From the team board: "]);
  });

  it("folds a thought to how long it took, and opens it in place", () => {
    terminal([
      { kind: "thinking", messageId: "m0", text: "Wait on the ready event.", ts: 1_000 },
      { kind: "assistant", messageId: "m1", text: "Done.", streaming: false, ts: 5_000 },
    ]);
    const toggle = screen.getByRole("button", { name: "Thought for 4s" });
    expect(screen.queryByText("Wait on the ready event.")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Wait on the ready event.")).toBeTruthy();
  });

  it("clips long output to its first three and last two lines, counts the rest, and opens and folds it in place", () => {
    terminal([tool("b1", "Bash", { command: "pnpm vitest run --repeat 200" }, vitest)]);
    expect(lines()).toEqual([
      "Bash(pnpm vitest run --repeat 200)",
      "⎿RUN v3.2.4", "✓ retry (1/200)", "✓ retry (2/200)",
      "… +200 lines",
      "Tests 200 passed", "Duration 4.81s",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "… +200 lines" }));
    const open = lines();
    expect(open).toHaveLength(1 + 205 + 1);
    // The control stays where it was, under the pointer, and says how to fold it back.
    expect(open[4]).toBe("− 200 lines · Show less");
    expect(open[5]).toBe("✓ retry (3/200)");
    expect(open.at(-1)).toBe("Duration 4.81s");
    fireEvent.click(screen.getByRole("button", { name: "− 200 lines · Show less" }));
    expect(lines()).toHaveLength(7);
  });

  it("keeps an opened output open across a remount, as a pane switch rebuilds the pane", () => {
    const blocks = [tool("b1", "Bash", { command: "seq 9" }, "1\n2\n3\n4\n5\n6\n7\n8\n9")];
    terminal(blocks);
    fireEvent.click(screen.getByRole("button", { name: "… +4 lines" }));
    cleanup();
    terminal(blocks);
    expect(screen.getByRole("button", { name: "− 4 lines · Show less" })).toBeTruthy();
  });

  it("shows five lines of output whole", () => {
    terminal([tool("b1", "Bash", { command: "seq 5" }, "1\n2\n3\n4\n5\n")]);
    expect(lines()).toEqual(["Bash(seq 5)", "⎿1", "2", "3", "4", "5"]);
    expect(document.querySelector(".expander")).toBeNull();
  });

  it("draws an edit as its counts and its diff, with the sign on every changed row", () => {
    terminal([tool("e1", "Edit", { file_path: "/w/acme-api/src/a.ts", old_string: "a\nsleep(50);\nb", new_string: "a\nawait once();\nb" }, "ok")]);
    expect(lines().slice(0, 2)).toEqual(["Edit(src/a.ts)", "⎿Updated src/a.ts with 1 addition and 1 removal"]);
    const rows = [...document.querySelectorAll(".dl")].map((r) => [r.getAttribute("data-kind"), r.querySelector(".sg")!.textContent, r.querySelector(".cd")!.textContent]);
    expect(rows).toEqual([["ctx", "", "a"], ["del", "-", "sleep(50);"], ["add", "+", "await once();"], ["ctx", "", "b"]]);
  });

  it("hangs a sub-agent's first two calls under it, counts the rest, and ends on the line that says it finished", () => {
    terminal([
      tool("a1", "Task", { description: "Find other tests that sleep", model: "Sonnet 5.5" }, "2 more tests sleep a fixed time", { ts: 0, endedAt: 21_000 }),
      tool("n1", "Grep", { pattern: "sleep\\(", path: "/w/acme-api/src" }, "Found 3 files\nsrc/a.ts\nsrc/b.ts\nsrc/c.ts", { parentToolUseId: "a1" }),
      tool("n2", "Read", { file_path: "/w/acme-api/src/b.ts" }, "1\tx\n2\ty", { parentToolUseId: "a1" }),
      tool("n3", "Read", { file_path: "/w/acme-api/src/c.ts" }, "1\tx", { parentToolUseId: "a1" }),
      tool("n4", "Read", { file_path: "/w/acme-api/src/d.ts" }, "1\tx", { parentToolUseId: "a1" }),
    ]);
    expect(lines()).toEqual([
      "Sub-agent(Find other tests that sleep)Sonnet 5.5",
      "⎿Search(pattern: \"sleep\\\\(\", path: \"src\")", "Found 3 files",
      "Read(src/b.ts)", "Read 2 lines",
      "+2 more tool uses",
      "⎿Sub-agent finished · 2 more tests sleep a fixed time · 21s",
    ]);
  });

  it("marks a call waiting on you orange and says so, and a failed one red with its reason", () => {
    render(<Transcript face="terminal" onDecide={() => {}} sessionStatus="waiting_permission" transcript={{ ...model([
      tool("w1", "Bash", { command: "rm -rf build" }, null),
      tool("f1", "Bash", { command: "false" }, null, { result: { content: "Exit code 1\nboom", isError: true } }),
    ]), pendingPermissions: [{ requestId: "r1", toolName: "Bash", input: { command: "rm -rf build" }, title: "Run rm -rf build" }] }} />);
    const dots = [...document.querySelectorAll(".t-tool .g.dot")].map((d) => d.getAttribute("data-state"));
    expect(dots).toEqual(["wait", "err"]);
    expect(lines()).toContain("⎿Waiting for you");
    expect(lines()).toContain("⎿boom");
  });

  it("leaves Chat view as it was", () => {
    render(<Transcript transcript={model([{ kind: "assistant", messageId: "m1", text: "Hi", streaming: false, ts: 0 }])} sessionStatus="idle" onDecide={() => {}} />);
    expect(document.querySelector(".terminal-view")).toBeNull();
    expect(document.querySelector(".msg-assistant")).toBeTruthy();
  });
});

describe("Terminal view prints nothing a terminal would not", () => {
  it("draws no closing summary card under a finished turn", () => {
    const blocks: Block[] = [
      { kind: "user", text: "Tidy the readme", ts: 0 },
      tool("r1", "Read", { file_path: "/w/acme-api/README.md" }, "1\tacme", { ts: 1_000 }),
      { kind: "assistant", messageId: "m1", text: "Done.", streaming: false, ts: 2_000 },
      { kind: "run", ms: 2_000, startedAt: 0, ts: 3_000, derived: true },
    ];
    render(<Transcript transcript={model(blocks)} sessionStatus="idle" onDecide={() => {}} />);
    expect(document.body.textContent).toContain("You asked");
    cleanup();
    terminal(blocks);
    expect(document.body.textContent).not.toContain("You asked");
  });

  it("prints an answered question as who asked, then each question and its answer", () => {
    terminal([{ kind: "question", requestId: "q1", input: {}, decision: "allow", answers: { db: "pg" }, ts: 0,
      card: { asker: { kind: "agent", name: "Claude" }, mode: "question", questions: [{ id: "db", kind: "choice", prompt: "Which database?", options: [{ value: "pg", label: "Postgres" }] }] } as never }]);
    expect(lines()).toEqual(["Claude asked", "⎿Which database? → Postgres"]);
    expect(document.querySelector(".question-answered")).toBeNull();
  });

  it("prints a group of finished sub-agents as one line and a line each, each opening its sub-agent", () => {
    const opened: string[] = [];
    render(<Transcript face="terminal" onDecide={() => {}} sessionStatus="idle" onOpenSubagent={(id) => opened.push(id)} transcript={model([{ kind: "delegation_completed", ts: 0,
      group: { id: "g1", elapsedMs: 42_000, members: [{ sessionId: "c1", title: "Survey the docs", outcome: "done", summary: "Done. The docs are current. Long detail.", takeaway: "Done. The docs are current." },
        { sessionId: "c2", title: "Rename the flag", outcome: "failed" }] } as never }])} />);
    // THE MUTANT: the takeaway left out of the terminal line, or its "Done." printed beside the Done label.
    expect(lines()).toEqual(["Sub-agents(2 reports)42s", "⎿Survey the docs · Done · The docs are current.", "Rename the flag · Failed"]);
    expect(document.querySelector(".delegation-group")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Rename the flag/ }));
    expect(opened).toEqual(["c2"]);
  });
});
