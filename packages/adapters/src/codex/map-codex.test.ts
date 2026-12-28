import { describe, it, expect } from "vitest";
import { createCodexMapper, fileChangeTitle } from "./map-codex";
import type { SessionEvent } from "@realm/contracts";

const types = (evs: SessionEvent[]) => evs.map((e) => e.type);

describe("fast mode, as Codex reports it", () => {
  const usage = { tokenUsage: { total: { inputTokens: 10, outputTokens: 2 } } };

  it("says nothing until Codex has named a tier at all", () => {
    // Not "off": an engine that has said nothing has not refused, and the prompter offers no switch
    // on an unstated capability either way.
    const m = createCodexMapper();
    expect(m.map("thread/tokenUsage/updated", usage)[0]!.payload).not.toHaveProperty("fastMode");
  });

  it("reports the tier the THREAD is on, which Codex announces before each turn", () => {
    // Live 0.153.4: `turn/start{serviceTier}` is written onto the thread and echoed as
    // `thread/settings/updated` ahead of `turn/started`. That echo, not the request, is the truth.
    const m = createCodexMapper();
    m.map("thread/settings/updated", { threadSettings: { model: "gpt-6-astra", serviceTier: "priority" } });
    expect(m.map("thread/tokenUsage/updated", usage)[0]!.payload).toMatchObject({ fastMode: "on" });
    m.map("thread/settings/updated", { threadSettings: { model: "gpt-6-astra", serviceTier: null } });
    expect(m.map("thread/tokenUsage/updated", usage)[0]!.payload).toMatchObject({ fastMode: "off" });
  });

  it("a settings record that says nothing about the tier leaves the last answer standing", () => {
    const m = createCodexMapper();
    m.map("thread/settings/updated", { threadSettings: { serviceTier: "priority" } });
    m.map("thread/settings/updated", { threadSettings: { model: "gpt-6-astra" } });
    expect(m.map("thread/tokenUsage/updated", usage)[0]!.payload).toMatchObject({ fastMode: "on" });
  });
});

describe("createCodexMapper", () => {
  it("drops the userMessage echo so the transcript isn't duplicated", () => {
    const m = createCodexMapper();
    const out = m.map("item/started", { item: { type: "userMessage", id: "u1", content: [{ type: "text", text: "hi" }] } });
    expect(out).toEqual([]);
  });

  it("maps agent message deltas and the final text", () => {
    const m = createCodexMapper();
    expect(m.map("item/started", { item: { type: "agentMessage", id: "msg_1", text: "" } })).toEqual([]);
    const d = m.map("item/agentMessage/delta", { itemId: "msg_1", delta: "Run" });
    expect(d[0]).toMatchObject({ type: "assistant_delta", payload: { messageId: "msg_1", delta: "Run" } });
    const f = m.map("item/completed", { item: { type: "agentMessage", id: "msg_1", text: "Running it." } });
    expect(f[0]).toMatchObject({ type: "assistant_text", payload: { messageId: "msg_1", text: "Running it." } });
  });

  it("emits thinking once, from the completed reasoning item", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "reasoning", id: "rs_1", summary: [], content: [] } });
    expect(m.map("item/reasoning/summaryTextDelta", { itemId: "rs_1", delta: "Check", summaryIndex: 0 })).toEqual([]);
    const done = m.map("item/completed", { item: { type: "reasoning", id: "rs_1", summary: ["Checking the request."], content: [] } });
    expect(done[0]).toMatchObject({ type: "thinking", payload: { messageId: "rs_1", text: "Checking the request." } });
  });

  it("maps commandExecution to tool_call then tool_result", () => {
    const m = createCodexMapper();
    const start = m.map("item/started", { item: { type: "commandExecution", id: "call_1", command: "/bin/zsh -lc 'echo hi'", cwd: "/tmp", status: "inProgress" } });
    expect(start[0]).toMatchObject({ type: "tool_call", payload: { toolUseId: "call_1", name: "exec_command", input: { command: "/bin/zsh -lc 'echo hi'", cwd: "/tmp" }, parentToolUseId: null } });
    const done = m.map("item/completed", { item: { type: "commandExecution", id: "call_1", status: "completed", aggregatedOutput: "hi\n", exitCode: 0 } });
    expect(done[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "call_1", content: "hi\n", isError: false } });
  });

  describe("Codex's built-in image generation", () => {
    const saved = "/Users/u/.codex/generated_images/01a08390/exec-8c2c614d.png";
    const base64 = "iVBORw0KGgo" + "A".repeat(200_000);

    it("is a call from the moment it starts, named again with the saved path when it lands, and never carries the base64 picture", () => {
      const m = createCodexMapper();
      const started = m.map("item/started", { item: { type: "imageGeneration", id: "ig_1", status: "inProgress", revisedPrompt: "a logo", result: "", savedPath: null } });
      // THE mutant: emitting nothing on start, which left the transcript empty for the minute a picture takes.
      expect(started).toEqual([expect.objectContaining({ type: "tool_call", payload: { toolUseId: "ig_1", name: "image_generation", input: { prompt: "a logo" }, parentToolUseId: null } })]);
      const done = m.map("item/completed", { item: { type: "imageGeneration", id: "ig_1", status: "completed", revisedPrompt: "a logo", result: base64, transparentBackground: true, failure: null, savedPath: saved } });
      expect(types(done)).toEqual(["tool_call", "tool_result"]);
      expect(done[0]).toMatchObject({ payload: { toolUseId: "ig_1", name: "image_generation", input: { path: saved, prompt: "a logo" } } });
      expect(done[1]).toMatchObject({ payload: { toolUseId: "ig_1", content: `Saved ${saved}`, isError: false } });
      // THE mutant: the default toolInputFor/toolOutputFor, which spread or stringify the whole item.
      expect(JSON.stringify([...started, ...done])).not.toContain("AAAAAAAAAA");
      // Completed, it is no longer open: the turn's end has nothing left to close.
      expect(m.map("turn/completed", { turn: { status: "completed" } }).filter((e) => e.type === "tool_result")).toEqual([]);
    });

    it("closes a generation the turn was interrupted under, as it closes any call", () => {
      const m = createCodexMapper();
      m.map("item/started", { item: { type: "imageGeneration", id: "ig_3", status: "inProgress", revisedPrompt: "", result: "", savedPath: null } });
      const end = m.map("turn/completed", { turn: { status: "interrupted" } });
      expect(end.filter((e) => e.type === "tool_result")).toEqual([expect.objectContaining({ payload: { toolUseId: "ig_3", content: "interrupted", isError: true } })]);
    });

    it("names no path for a generation that failed, so nothing phantom is indexed", () => {
      const m = createCodexMapper();
      const done = m.map("item/completed", { item: { type: "imageGeneration", id: "ig_2", status: "failed", revisedPrompt: "a logo", result: "", failure: "content policy", savedPath: null } });
      expect(done[0]).toMatchObject({ type: "tool_call", payload: { name: "image_generation", input: { prompt: "a logo" } } });
      expect((done[0]!.payload as { input: Record<string, unknown> }).input).not.toHaveProperty("path");
      expect(done[1]).toMatchObject({ type: "tool_result", payload: { content: "content policy", isError: true } });
    });

    it("maps the Extension form Codex's rollouts record the same way", () => {
      const m = createCodexMapper();
      // THE mutant: matching on `type === "imageGeneration"` only.
      const done = m.map("item/completed", { item: { type: "Extension", kind: "image_gen.generation", id: "exec-1", status: "completed", revisedPrompt: "p", result: base64, savedPath: saved } });
      expect(done[0]).toMatchObject({ type: "tool_call", payload: { name: "image_generation", input: { path: saved } } });
      expect(JSON.stringify(done)).not.toContain("AAAAAAAAAA");
    });
  });

  it("marks a failed command as an error result", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "commandExecution", id: "c2", command: "false", cwd: "/tmp" } });
    const done = m.map("item/completed", { item: { type: "commandExecution", id: "c2", status: "failed", aggregatedOutput: "", exitCode: 1 } });
    expect(done[0]).toMatchObject({ type: "tool_result", payload: { isError: true } });
  });

  it("maps fileChange to a tool_call with a readable diff summary", () => {
    const m = createCodexMapper();
    const start = m.map("item/started", { item: { type: "fileChange", id: "p1", status: "inProgress", changes: [{ path: "/tmp/a.txt", kind: { type: "add" }, diff: "hello\n" }] } });
    expect(start[0]).toMatchObject({ type: "tool_call", payload: { toolUseId: "p1", name: "apply_patch" } });
    const done = m.map("item/completed", { item: { type: "fileChange", id: "p1", status: "completed", changes: [{ path: "/tmp/a.txt", kind: { type: "add" }, diff: "hello\n" }] } });
    expect(done[0]!.type).toBe("tool_result");
    expect((done[0] as { payload: { content: string } }).payload.content).toContain("add /tmp/a.txt");
  });

  it("force-closes open items when an interrupted turn completes", () => {
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "commandExecution", id: "c9", command: "sleep 60", cwd: "/tmp" } });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } });
    expect(types(out)).toEqual(["tool_result", "status"]);
    expect(out[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "c9", isError: true, content: "interrupted" } });
    expect(out[1]).toMatchObject({ type: "status", payload: { status: "idle" } });
  });

  it("labels a force-closed item with the turn status when the turn wasn't interrupted", () => {
    // Pins the non-interrupted branch of the force-close wording: it should never read as if the
    // turn itself succeeded/failed with that word as its result — it should say what actually happened
    // (the item never got its own item/completed).
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "commandExecution", id: "c10", command: "sleep 60", cwd: "/tmp" } });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "completed", items: [] } });
    expect(out[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "c10", isError: true, content: "turn ended without a result (completed)" } });
  });

  it("emits only status on a normal completion — no leftover tool_result once item/completed already closed the item", () => {
    // Regression guard for the openTools bookkeeping: if item/completed stopped deleting the id from
    // openTools, turn/completed would force-close it a second time and every tool call in every turn
    // would get a spurious extra error tool_result.
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "commandExecution", id: "c11", command: "echo hi", cwd: "/tmp" } });
    m.map("item/completed", { item: { type: "commandExecution", id: "c11", status: "completed", aggregatedOutput: "hi\n", exitCode: 0 } });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "completed", items: [] } });
    expect(types(out)).toEqual(["status"]);
  });

  it("persists a half-streamed message when an interrupted turn completes", () => {
    // assistant_delta is ephemeral (not in PERSISTED_EVENT_TYPES) and assistant_text only ever comes from
    // item/completed — which an interrupt never sends. Without a flush the answer is live-only and gone on reload.
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "agentMessage", id: "msg_9", text: "" } });
    m.map("item/agentMessage/delta", { itemId: "msg_9", delta: "half " });
    m.map("item/agentMessage/delta", { itemId: "msg_9", delta: "an answer" });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } });
    expect(types(out)).toEqual(["assistant_text", "status"]);
    expect(out[0]).toMatchObject({ type: "assistant_text", payload: { messageId: "msg_9", text: "half an answer" } });
  });

  it("persists half-streamed reasoning the same way", () => {
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "reasoning", id: "rs_9", summary: [], content: [] } });
    m.map("item/reasoning/summaryTextDelta", { itemId: "rs_9", delta: "Checking ", summaryIndex: 0 });
    m.map("item/reasoning/summaryTextDelta", { itemId: "rs_9", delta: "the request", summaryIndex: 0 });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } });
    expect(types(out)).toEqual(["thinking", "status"]);
    expect(out[0]).toMatchObject({ type: "thinking", payload: { messageId: "rs_9", text: "Checking the request" } });
  });

  it("emits exactly one assistant_text on a normal completion — never a second from the flush", () => {
    // If item/completed stopped clearing the run, every message in every turn would be persisted twice.
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "agentMessage", id: "msg_1", text: "" } });
    m.map("item/agentMessage/delta", { itemId: "msg_1", delta: "hel" });
    m.map("item/agentMessage/delta", { itemId: "msg_1", delta: "lo" });
    const done = m.map("item/completed", { item: { type: "agentMessage", id: "msg_1", text: "hello" } });
    expect(types(done)).toEqual(["assistant_text"]);
    const out = m.map("turn/completed", { turn: { id: "t1", status: "completed", items: [] } });
    expect(types(out)).toEqual(["status"]);
  });

  it("emits exactly one thinking on a normal reasoning completion", () => {
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "reasoning", id: "rs_1", summary: [], content: [] } });
    m.map("item/reasoning/summaryTextDelta", { itemId: "rs_1", delta: "Check", summaryIndex: 0 });
    const done = m.map("item/completed", { item: { type: "reasoning", id: "rs_1", summary: ["Checking the request."], content: [] } });
    expect(types(done)).toEqual(["thinking"]);
    expect(types(m.map("turn/completed", { turn: { id: "t1", status: "completed", items: [] } }))).toEqual(["status"]);
  });

  it("flushes an open message run when the process dies mid-stream", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "agentMessage", id: "msg_2", text: "" } });
    m.map("item/agentMessage/delta", { itemId: "msg_2", delta: "cut off" });
    const closed = m.closeOpenTools("process exited");
    expect(closed).toContainEqual({ type: "assistant_text", ts: expect.any(Number), payload: { messageId: "msg_2", text: "cut off" } });
    expect(m.closeOpenTools("again")).toEqual([]); // and the run is cleared, not replayed
  });

  it("does not manufacture an empty assistant_text for a run that streamed nothing", () => {
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    m.map("item/started", { item: { type: "agentMessage", id: "msg_3", text: "" } });
    expect(types(m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } }))).toEqual(["status"]);
  });

  it("reports a failed turn as an error before going idle", () => {
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    const out = m.map("turn/completed", { turn: { id: "t1", status: "failed", error: { message: "model exploded" }, items: [] } });
    expect(types(out)).toEqual(["error", "status"]);
    expect(out[0]).toMatchObject({ payload: { message: "model exploded" } });
  });

  it("spends from tokenUsage.total and measures the window from tokenUsage.last", () => {
    // The two are different questions off one sample. `total` is thread-cumulative — what the thread
    // has SPENT, which passes the window on any long thread — and `last` is the prompt of the most
    // recent request, which is what the window is CARRYING. Dividing `total` by the window is the
    // bug the Claude side had: a fraction that can only climb.
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    const out = m.map("thread/tokenUsage/updated", {
      tokenUsage: { total: { totalTokens: 154, inputTokens: 120, outputTokens: 34 }, last: { inputTokens: 96_000, outputTokens: 1 }, modelContextWindow: 258_400 },
    });
    expect(out[0]).toMatchObject({ type: "usage", payload: { costUsd: 0, inputTokens: 120, outputTokens: 34, numTurns: 1, contextTokens: 96_000, contextWindow: 258_400 } });
  });

  it("draws no meter when the build reports no window, or no last request", () => {
    // Absent is a real answer. A `contextTokens` against a window of 0, or a 0 against a real
    // window, would each draw a ring that claims something nobody measured.
    const m = createCodexMapper();
    const noWindow = m.map("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 1, outputTokens: 1 }, last: { inputTokens: 96_000 } } });
    expect(noWindow[0]!.payload).not.toHaveProperty("contextTokens");
    expect(noWindow[0]!.payload).not.toHaveProperty("contextWindow");
    const noLast = m.map("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 1, outputTokens: 1 }, modelContextWindow: 258_400 } });
    expect(noLast[0]!.payload).not.toHaveProperty("contextTokens");
  });

  it("maps thread status changes", () => {
    const m = createCodexMapper();
    expect(m.map("thread/status/changed", { status: { type: "active", activeFlags: [] } })[0]).toMatchObject({ type: "status", payload: { status: "running" } });
    expect(m.map("thread/status/changed", { status: { type: "idle" } })[0]).toMatchObject({ type: "status", payload: { status: "idle" } });
  });

  it("marks the idle of an interrupted turn, and only that one", () => {
    const m = createCodexMapper();
    const idle = (out: SessionEvent[]) => out.filter((e) => e.type === "status");
    expect(idle(m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } })))
      .toEqual([expect.objectContaining({ payload: { status: "idle", interrupted: true } })]);
    expect(idle(m.map("turn/completed", { turn: { id: "t2", status: "completed", items: [] } })))
      .toEqual([expect.objectContaining({ payload: { status: "idle" } })]);
  });

  it("leaves a turn's settle to its turn/completed, which Codex sends just after the thread goes idle", () => {
    // A plain idle here would settle the turn before turn/completed could say it was interrupted.
    const m = createCodexMapper();
    m.map("turn/started", { turn: { id: "t1" } });
    expect(m.map("thread/status/changed", { status: { type: "idle" } })).toEqual([]);
    expect(m.map("turn/completed", { turn: { id: "t1", status: "interrupted", items: [] } }).at(-1))
      .toMatchObject({ type: "status", payload: { status: "idle", interrupted: true } });
    expect(m.map("thread/status/changed", { status: { type: "idle" } })[0]).toMatchObject({ type: "status", payload: { status: "idle" } });
  });

  it("maps the error notification", () => {
    const m = createCodexMapper();
    const out = m.map("error", { error: { message: "rate limited" }, willRetry: true });
    expect(out[0]).toMatchObject({ type: "error", payload: { message: "rate limited (retrying)" } });
  });

  it("maps mcpToolCall to tool_call then tool_result, using server.tool as the name", () => {
    const m = createCodexMapper();
    const start = m.map("item/started", { item: { type: "mcpToolCall", id: "mcp1", server: "figma", tool: "get_file", arguments: { fileId: "abc" } } });
    expect(start[0]).toMatchObject({ type: "tool_call", payload: { toolUseId: "mcp1", name: "figma.get_file", input: { fileId: "abc" }, parentToolUseId: null } });
    const done = m.map("item/completed", { item: { type: "mcpToolCall", id: "mcp1", status: "completed", result: "ok" } });
    expect(done[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "mcp1", content: "ok", isError: false } });
  });

  it("surfaces the mcpToolCall error field as the result content when the call fails", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "mcpToolCall", id: "mcp2", server: "notion", tool: "search", arguments: {} } });
    const done = m.map("item/completed", { item: { type: "mcpToolCall", id: "mcp2", status: "failed", error: "401 unauthorized" } });
    expect(done[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "mcp2", content: "401 unauthorized", isError: true } });
  });

  it("reads the message out of an mcpToolCall error object, the shape 0.154 sends", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "mcpToolCall", id: "mcp3", server: "realm", tool: "realm-agent__agent_peers", arguments: {} } });
    const done = m.map("item/completed", { item: { type: "mcpToolCall", id: "mcp3", status: "failed", result: null, error: { message: "user rejected MCP tool call" } } });
    expect(done[0]).toMatchObject({ type: "tool_result", payload: { toolUseId: "mcp3", content: "user rejected MCP tool call", isError: true } });
  });

  it("appends the exit code to a nonzero-exit command's output", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "commandExecution", id: "c3", command: "false", cwd: "/tmp" } });
    const done = m.map("item/completed", { item: { type: "commandExecution", id: "c3", status: "failed", aggregatedOutput: "boom", exitCode: 1 } });
    expect((done[0] as { payload: { content: string } }).payload.content).toBe("boom\n[exit 1]");
  });

  it("closeOpenTools force-closes items awaiting item/completed and clears them", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "commandExecution", id: "c4", command: "sleep 5", cwd: "/tmp" } });
    m.map("item/started", { item: { type: "fileChange", id: "p2", status: "inProgress", changes: [] } });
    const closed = m.closeOpenTools("process exited");
    expect(closed).toHaveLength(2);
    expect(closed).toContainEqual({ type: "tool_result", ts: expect.any(Number), payload: { toolUseId: "c4", content: "process exited", isError: true } });
    expect(closed).toContainEqual({ type: "tool_result", ts: expect.any(Number), payload: { toolUseId: "p2", content: "process exited", isError: true } });
    // calling it again finds nothing left open
    expect(m.closeOpenTools("again")).toEqual([]);
  });

  it("returns no event for item/commandExecution/outputDelta (streamed stdout, coalesced by item/completed)", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: { type: "commandExecution", id: "c12", command: "echo hi", cwd: "/tmp" } });
    expect(m.map("item/commandExecution/outputDelta", { itemId: "c12", delta: "hi\n" })).toEqual([]);
  });

  it("maps a systemError thread status to the error status", () => {
    const m = createCodexMapper();
    expect(m.map("thread/status/changed", { status: { type: "systemError" } })[0]).toMatchObject({ type: "status", payload: { status: "error" } });
  });

  it("drops advisory and firehose notifications", () => {
    const m = createCodexMapper();
    // `account/rateLimits/updated` left this list once the adapter started reading it — see
    // "plan limits, as Codex reports them" below.
    for (const method of ["warning", "configWarning", "deprecationNotice", "mcpServer/startupStatus/updated", "rawResponse/completed", "serverRequest/resolved", "thread/started"]) {
      expect(m.map(method, {})).toEqual([]);
    }
  });
});

/**
 * The account's plan quota, as Codex actually sends it.
 *
 * `CAPTURED` is the payload verbatim off a live `codex app-server` (codex-cli 0.154.0) — pinning the
 * real bytes rather than a hand-written approximation is the whole point: the previous pass at this
 * feature read the shape out of the protocol doc, where `primary` was recorded as `null`, and got it
 * wrong. The three fields worth failing over are the epoch UNIT, the position-not-duration naming,
 * and `planType: "unknown"` being a non-answer rather than a tier.
 */
const CAPTURED = {
  rateLimits: {
    limitId: "codex",
    limitName: null,
    normalModelSlug: null,
    primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1789120863 },
    secondary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1789583947 },
    credits: { hasCredits: true, unlimited: false, balance: null },
    individualLimit: null,
    spendControlReached: null,
    planType: "unknown",
    rateLimitReachedType: null,
  },
};

describe("plan limits, as Codex reports them", () => {
  const read = (over: Record<string, unknown> = {}) =>
    createCodexMapper().map("account/rateLimits/updated", { rateLimits: { ...CAPTURED.rateLimits, ...over } })[0]!.payload as {
      subscriptionType: string | null; windows: { id: string; label: string; utilization: number | null; resetsAt: number | null }[];
      alert: string; alertWindow: string | null; detail: string | null;
    };

  it("maps the captured payload to both windows, labelled by their duration", () => {
    const p = read();
    expect(p.windows.map((w) => [w.id, w.label])).toEqual([["primary", "5-hour"], ["secondary", "Weekly"]]);
  });

  /* The trap. Codex sends epoch SECONDS; Claude's stream sends milliseconds. Unconverted, a reset
   * three hours out renders as January 1970 — a wrong answer that looks like a formatting bug rather
   * than a unit bug, which is why it earns an assertion on the exact captured value. */
  it("converts resetsAt from epoch seconds to milliseconds", () => {
    expect(read().windows[0]!.resetsAt).toBe(1789120863 * 1000);
    expect(read().windows[1]!.resetsAt).toBe(1789583947 * 1000);
  });

  it("carries usedPercent through as the utilization, including a real zero", () => {
    // Zero is a measurement here, not a missing value — the account genuinely had used nothing.
    expect(read().windows.map((w) => w.utilization)).toEqual([0, 0]);
    expect(read({ primary: { usedPercent: 88, windowDurationMins: 300, resetsAt: 1 } }).windows[0]!.utilization).toBe(88);
  });

  it("treats planType 'unknown' as no answer rather than as a tier", () => {
    // Measured live on a ChatGPT account. "Codex Unknown" on the card would be worse than silence.
    expect(read().subscriptionType).toBeNull();
    expect(read({ planType: "pro" }).subscriptionType).toBe("pro");
  });

  it("reports no alert while the account is inside its limits", () => {
    expect(read().alert).toBe("none");
    expect(read().alertWindow).toBeNull();
  });

  /* Codex's only status field reports a limit ALREADY hit — there is no approaching signal on this
   * wire, so `approaching` must never appear for Codex however full a window is. */
  it("goes straight to exceeded when Codex names a limit it has reached, and never to approaching", () => {
    const p = read({ rateLimitReachedType: "secondary", secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1 } });
    expect(p.alert).toBe("exceeded");
    expect(p.alertWindow).toBe("secondary");
    expect(p.detail).toBe("secondary");
    expect(read({ primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: 1 } }).alert).toBe("none");
  });

  it("drops a window slot Codex sent empty rather than inventing a zero for it", () => {
    // `primary: null` is what the protocol doc's earlier capture recorded, so it is a shape that
    // really does occur — and a window with no percentage must not become a 0% bar.
    const p = read({ primary: null });
    expect(p.windows.map((w) => w.id)).toEqual(["secondary"]);
  });

  it("ignores a snapshot for a model-specific allowance, so it cannot overwrite the account's bars", () => {
    // Same `primary`/`secondary` keys, different quota. Folded in by id, a Spark bucket at 3% would
    // have replaced a weekly window at 86% — "plenty left" on the account that was nearly out.
    const out = createCodexMapper().map("account/rateLimits/updated", { rateLimits: { ...CAPTURED.rateLimits, limitId: "codex_bengalfox", primary: { usedPercent: 3, windowDurationMins: 300, resetsAt: 1 } } });
    expect(out).toEqual([]);
    expect(read({ limitId: null }).windows).toHaveLength(2);
  });

  it("labels a window with no stated duration by the plan's shape: one monthly allowance on Free", () => {
    const strip = { usedPercent: 40, resetsAt: 1 };
    expect(read({ planType: "free", primary: strip, secondary: null }).windows[0]!.label).toBe("30-day");
    expect(read({ planType: "plus", primary: strip, secondary: strip }).windows.map((w) => w.label)).toEqual(["5-hour", "Weekly"]);
  });
});

describe("token usage, as Codex reports it", () => {
  it("carries the cache split beside the inclusive input count", () => {
    // Captured shape (docs/dev/codex-app-server-protocol.md): `inputTokens` 120 includes its own 20
    // cached. Without the split, an estimate prices all 120 at the uncached rate.
    const out = createCodexMapper().map("thread/tokenUsage/updated", {
      tokenUsage: { total: { totalTokens: 154, inputTokens: 120, cachedInputTokens: 20, cacheWriteInputTokens: 0, outputTokens: 34 } },
    });
    expect(out[0]).toMatchObject({ type: "usage", payload: { inputTokens: 120, cacheReadTokens: 20, cacheWriteTokens: 0 } });
  });
});

describe("Codex's built-in web search", () => {
  // Shapes recorded from codex 0.177.3 (`WebSearchItem` carries no `status` at all).
  const started = { type: "webSearch", id: "ws_1", query: "", action: null, results: null };
  const hit = { type: "text_result", domain: "smumustangs.com", ref_id: "turn9search0", title: "SMU Athletics to Launch Lacrosse", url: "https://smumustangs.com/news/lacrosse", snippet: "DALLAS (SMU) – SMU Athletics announced", thumbnail_url: "https://images.openai.com/x" };

  it("settles a finished search as a success, named again with its query, its hits as text", () => {
    const m = createCodexMapper();
    expect(m.map("item/started", { item: started })).toEqual([expect.objectContaining({ type: "tool_call", payload: { toolUseId: "ws_1", name: "WebSearch", input: {}, parentToolUseId: null } })]);
    const done = m.map("item/completed", { item: { ...started, query: "SMU lacrosse", action: { type: "search", query: "SMU lacrosse", queries: null }, results: [hit] } });
    expect(types(done)).toEqual(["tool_call", "tool_result"]);
    expect(done[0]).toMatchObject({ payload: { toolUseId: "ws_1", name: "WebSearch", input: { query: "SMU lacrosse" } } });
    // THE regression: `status !== "completed"` on an item that has no status marked every search failed,
    // and the default output dumped the item's JSON into the card.
    expect(done[1]).toMatchObject({ payload: { toolUseId: "ws_1", isError: false, content: "SMU Athletics to Launch Lacrosse\nhttps://smumustangs.com/news/lacrosse\nDALLAS (SMU) – SMU Athletics announced" } });
  });

  it("names an opened page by its address", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: started });
    const done = m.map("item/completed", { item: { ...started, query: "https://example.com/job", action: { type: "openPage", url: "https://example.com/job" }, results: [] } });
    expect(done[0]).toMatchObject({ payload: { name: "WebSearch", input: { url: "https://example.com/job" } } });
    expect(done[1]).toMatchObject({ payload: { isError: false, content: "No results" } });
  });

  it("still closes a search the turn cut short as interrupted", () => {
    const m = createCodexMapper();
    m.map("item/started", { item: started });
    const end = m.map("turn/completed", { turn: { status: "interrupted" } });
    expect(end).toContainEqual(expect.objectContaining({ type: "tool_result", payload: expect.objectContaining({ toolUseId: "ws_1", isError: true }) }));
  });
});

describe("a file change's approval title", () => {
  it("names the one file it touches by what happens to it, and counts several", () => {
    const change = (path: string, type: string) => ({ path, kind: { type }, diff: "" });
    expect(fileChangeTitle([change("/repo/src/a.ts", "update")])).toBe("Edit a.ts");
    expect(fileChangeTitle([change("/repo/new.md", "add")])).toBe("Create new.md");
    expect(fileChangeTitle([change("/repo/old.md", "delete")])).toBe("Delete old.md");
    expect(fileChangeTitle([change("/repo/a.ts", "update"), change("/repo/b.ts", "add")])).toBe("Change 2 files");
    expect(fileChangeTitle(undefined)).toBeNull();
    expect(fileChangeTitle([])).toBeNull();
  });

  it("names both ends of a move, and counts a move as two files among several", () => {
    const move = (path: string, to: string | null) => ({ path, kind: { type: "update", move_path: to }, diff: "" });
    expect(fileChangeTitle([move("/repo/src/a.ts", "/repo/lib/b.ts")])).toBe("Move a.ts to b.ts");
    expect(fileChangeTitle([move("/repo/src/a.ts", null)])).toBe("Edit a.ts");
    expect(fileChangeTitle([move("/repo/a.ts", "/repo/b.ts"), move("/repo/c.ts", null)])).toBe("Change 3 files");
  });
});
