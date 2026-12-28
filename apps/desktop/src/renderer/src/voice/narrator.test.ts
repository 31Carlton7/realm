import { describe, expect, it } from "vitest";
import { emptyTranscript, type Block, type PendingPermission, type Transcript } from "../panes/session/transcript-model";
import { Narrator, TOOL_STATUS_GAP_MS, permissionPrompt, toolStatus } from "./narrator";

const t = (blocks: Block[], pendingPermissions: PendingPermission[] = []): Transcript => ({ ...emptyTranscript(), blocks, pendingPermissions });
const reply = (text: string, streaming = true, messageId = "m1"): Block => ({ kind: "assistant", messageId, text, streaming, ts: 0 });
const tool = (id: string, name: string, input: Record<string, unknown> = {}, extra: Partial<Extract<Block, { kind: "tool" }>> = {}): Block =>
  ({ kind: "tool", toolUseId: id, name, input, result: null, ts: 0, ...extra });

describe("Narrator", () => {
  it("reads nothing that was there before voice mode opened", () => {
    const before = t([{ kind: "user", text: "hi", ts: 0 }, reply("An old answer.", false)]);
    const n = new Narrator(before, "Claude");
    // THE MUTANT: start from the top. Opening voice mode on a long session reads the whole log.
    expect(n.next(before, 0, true)).toEqual([]);
    expect(n.next(t([...before.blocks, { kind: "user", text: "and?", ts: 1 }, reply("New answer.", false, "m2")]), 0, true)).toEqual(["New answer."]);
  });

  it("follows a reply as it streams and finishes it when it settles", () => {
    const n = new Narrator(emptyTranscript(), "Claude");
    expect(n.next(t([reply("First. Sec")]), 0, true)).toEqual(["First."]);
    expect(n.next(t([reply("First. Second")]), 0, true)).toEqual([]);
    expect(n.next(t([reply("First. Second", false)]), 0, true)).toEqual(["Second"]);
  });

  it("says a tool's status in passing: not behind speech, not ten in a row, not a sub-agent's", () => {
    const n = new Narrator(emptyTranscript(), "Claude");
    const blocks = [tool("a", "Bash", { command: "pnpm test", description: "Run the tests" })];
    expect(n.next(t(blocks), 0, true)).toEqual(["Run the tests."]);
    // Inside the gap: the next call is quiet.
    blocks.push(tool("b", "Read", { file_path: "/x/src/app.ts" }));
    // THE MUTANT: no gap. An agent reading ten files says "reading" ten times.
    expect(n.next(t(blocks), 1000, true)).toEqual([]);
    blocks.push(tool("c", "Read", { file_path: "/x/src/b.ts" }, { parentToolUseId: "a" }));
    expect(n.next(t(blocks), TOOL_STATUS_GAP_MS + 1000, true)).toEqual([]);
    blocks.push(tool("d", "Edit", { file_path: "/x/src/c.ts" }));
    // Not while something is being said.
    expect(n.next(t(blocks), TOOL_STATUS_GAP_MS * 2, false)).toEqual([]);
    blocks.push(tool("e", "Edit", { file_path: "/x/src/d.ts" }));
    expect(n.next(t(blocks), TOOL_STATUS_GAP_MS * 3, true)).toEqual(["Editing d.ts."]);
  });

  it("reads each permission once, and how to answer it", () => {
    const n = new Narrator(emptyTranscript(), "Mina");
    const p: PendingPermission = { requestId: "r1", toolName: "Bash", input: { command: "rm -rf dist" }, title: "Run `rm -rf dist`" };
    expect(n.next(t([], [p]), 0, true)).toEqual(["Mina asks to run rm -rf dist. Say yes or no."]);
    // THE MUTANT: the fallback title read as it is drawn, "asks to allow Bash?. Say yes or no."
    const fallback: PendingPermission = { requestId: "r9", toolName: "Bash", input: {}, title: "Allow Bash?" };
    expect(new Narrator(emptyTranscript(), "Mina").next(t([], [fallback]), 0, true)).toEqual(["Mina asks to use Bash. Say yes or no."]);
    // THE MUTANT: forget which were read. The same question every time the transcript changes.
    expect(n.next(t([], [p]), 0, true)).toEqual([]);
  });

  it("reads one card at a time, so a yes can only be to the card just read", () => {
    const n = new Narrator(emptyTranscript(), "Mina");
    const first: PendingPermission = { requestId: "r1", toolName: "Bash", input: {}, title: "Run `pnpm build`" };
    const second: PendingPermission = { requestId: "r2", toolName: "Bash", input: {}, title: "Run `rm -rf dist`" };
    // THE MUTANT: read every open card. The person hears the last, and a yes answers the first.
    expect(n.next(t([], [first, second]), 0, true)).toEqual(["Mina asks to run pnpm build. Say yes or no."]);
    expect(n.cardBeingRead(t([], [first, second]))?.requestId).toBe("r1");
    expect(n.next(t([], [first, second]), 0, true)).toEqual([]);
    expect(n.next(t([], [second]), 0, true)).toEqual(["Mina asks to run rm -rf dist. Say yes or no."]);
    expect(n.cardBeingRead(t([], [second]))?.requestId).toBe("r2");
  });

  it("has no card being read until it has read one, and never a question", () => {
    const n = new Narrator(emptyTranscript(), "Mina");
    const card: PendingPermission = { requestId: "r1", toolName: "Bash", input: {}, title: "Run `pnpm build`" };
    const question: PendingPermission = { requestId: "q", toolName: "AskUserQuestion", input: {}, title: "Which branch?", ask: { questions: [] } as never };
    expect(n.cardBeingRead(t([], [card]))).toBeNull();
    // A question ahead of it does not hold the card back.
    expect(n.next(t([], [question, card]), 0, true)).toEqual(["Mina has a question for you in the chat.", "Mina asks to run pnpm build. Say yes or no."]);
    expect(n.cardBeingRead(t([], [question, card]))?.requestId).toBe("r1");
    expect(n.cardBeingRead(t([], [question]))).toBeNull();
  });

  it("says a failure in a sentence", () => {
    const n = new Narrator(emptyTranscript(), "Claude");
    expect(n.next(t([{ kind: "error", message: "Rate limited. Try again in a minute.", ts: 0 }]), 0, true)).toEqual(["That failed: Rate limited."]);
    expect(n.next(t([{ kind: "error", message: "Rate limited. Try again in a minute.", ts: 0 }]), 0, true)).toEqual([]);
  });

  it("reads the reply that takes an old error's place, and never the old error", () => {
    const failed: Block = { kind: "error", message: "Rate limited.", ts: 0 };
    const n = new Narrator(t([reply("Old.", false), failed]), "Claude");
    expect(n.next(t([reply("Old.", false), failed]), 0, true)).toEqual([]);
    // THE MUTANT: start past the error. The transcript drops it, and the next reply is never read.
    expect(n.next(t([reply("Old.", false), reply("New.", false, "m2")]), 0, true)).toEqual(["New."]);
  });

  it("reads a second failure that lands where the first one was", () => {
    const n = new Narrator(emptyTranscript(), "Claude");
    expect(n.next(t([{ kind: "error", message: "Rate limited.", ts: 0 }]), 0, true)).toEqual(["That failed: Rate limited."]);
    expect(n.next(t([{ kind: "error", message: "No connection.", ts: 5 }]), 0, true)).toEqual(["That failed: No connection."]);
  });

  it("reads none of the earlier turns loaded in front while it is open", () => {
    const opened = t([reply("Old.", false)]);
    const n = new Narrator(opened, "Claude");
    const earlier = [reply("Oldest.", false, "a"), reply("Older.", false, "b")];
    // THE MUTANT: count from the array's start, and scrolling up reads the old turns out.
    expect(n.next({ ...t([...earlier, ...opened.blocks, reply("New.", false, "m2")]), base: -2 }, 0, true)).toEqual(["New."]);
  });

  it("stops reading the reply it was on once told to skip past it", () => {
    const n = new Narrator(emptyTranscript(), "Claude");
    expect(n.next(t([reply("One. Two")]), 0, true)).toEqual(["One."]);
    n.skipPast(t([reply("One. Two")]));
    // THE MUTANT: a barge-in hushes the speech but the narrator keeps feeding the old reply.
    expect(n.next(t([reply("One. Two. Three.", false)]), 0, true)).toEqual([]);
  });
});

describe("toolStatus and permissionPrompt", () => {
  it("names the file, not its path, and says nothing for planning", () => {
    expect(toolStatus("Read", { file_path: "/a/b/notes.md" })).toBe("Reading notes.md.");
    expect(toolStatus("TodoWrite", {})).toBeNull();
    expect(toolStatus("mcp__linear__get_issue", { id: "LIN-12" })).toBe("Working on LIN-12.");
  });

  it("sends a question to the chat rather than reading its options", () => {
    expect(permissionPrompt({ requestId: "q", toolName: "AskUserQuestion", input: {}, title: "Which branch?", ask: { questions: [] } as never }, "Claude"))
      .toBe("Claude has a question for you in the chat.");
  });
});
