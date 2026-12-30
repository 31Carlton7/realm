import { describe, expect, it } from "vitest";
import { sessionEvent } from "@realm/contracts";
import { blockKey, emptyTranscript, reduceAll, reduceTranscript } from "./transcript-model";

describe("a plan the agent proposed", () => {
  const plan = (planId: string, payload: { text?: string; steps?: { text: string; status: "pending" | "in_progress" | "completed" }[] }, ts: number) =>
    sessionEvent("plan", { planId, ...payload }, ts);

  it("carries prose and checklist independently — neither is derived from the other", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, plan("p1", { text: "# Do it" }, 10));
    expect(t.blocks.at(-1)).toEqual({ kind: "plan", planId: "p1", text: "# Do it", ts: 10 });
    // A checklist-only plan must not grow an empty `text`: Claude sends no steps and Codex's
    // turn/plan/updated sends no prose, and inventing the missing half is the whole failure mode.
    t = reduceTranscript(t, plan("p2", { steps: [{ text: "Read the spec", status: "completed" }] }, 20));
    expect(t.blocks.at(-1)).toEqual({ kind: "plan", planId: "p2", steps: [{ text: "Read the spec", status: "completed" }], ts: 20 });
    expect(t.blocks.at(-1)).not.toHaveProperty("text");
  });

  it("replaces a revised plan in place instead of stacking a second card", () => {
    // The mutant: `blocks.push(block)` unconditionally. Codex re-sends the whole plan on every
    // turn/plan/updated and ACP's plan is explicitly "not incremental", so an agent that revises
    // three times would leave four cards saying almost the same thing.
    let t = emptyTranscript();
    t = reduceTranscript(t, plan("p1", { steps: [{ text: "A", status: "pending" }] }, 10));
    t = reduceTranscript(t, sessionEvent("assistant_text", { messageId: "m1", text: "working" }, 15));
    t = reduceTranscript(t, plan("p1", { steps: [{ text: "A", status: "completed" }, { text: "B", status: "in_progress" }] }, 30));
    expect(t.blocks.filter((b) => b.kind === "plan")).toHaveLength(1);
    expect(t.blocks[0]).toMatchObject({ kind: "plan", steps: [{ text: "A", status: "completed" }, { text: "B", status: "in_progress" }] });
    // In its original place, and dated from when it first appeared: the card the reader has been
    // watching must not jump ahead of the message that was written after it.
    expect(t.blocks.map((b) => b.kind)).toEqual(["plan", "assistant"]);
    expect(t.blocks[0]).toMatchObject({ ts: 10 });
  });

  it("keeps a different plan id as its own card", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, plan("p1", { text: "first" }, 10));
    t = reduceTranscript(t, plan("p2", { text: "second" }, 20));
    expect(t.blocks.filter((b) => b.kind === "plan")).toHaveLength(2);
  });

  it("keys the block on its plan id, so a revision never replays the entrance animation", () => {
    // The mutant: letting plan fall through to the positional `${kind}:${i}` key. A plan whose index
    // shifts (an interjected message landing before it) would then remount and animate in again.
    const block = { kind: "plan" as const, planId: "p1", text: "x", ts: 1 };
    expect(blockKey(block, 3)).toBe("plan:p1");
    expect(blockKey(block, 7)).toBe("plan:p1");
  });

});

describe("an ACP call's own account of itself", () => {
  it("carries the kind and the files it named onto the block, and nothing for a call that stated neither", () => {
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "c1", name: "Editing orgs.ts", input: {}, parentToolUseId: null, kind: "edit", paths: ["/w/orgs.ts"] }),
      sessionEvent("tool_call", { toolUseId: "c2", name: "Edit", input: { file_path: "/w/a.ts" }, parentToolUseId: null }),
    ]);
    expect(t.blocks[0]).toMatchObject({ toolKind: "edit", paths: ["/w/orgs.ts"] });
    expect(t.blocks[1]).not.toHaveProperty("toolKind");
    expect(t.blocks[1]).not.toHaveProperty("paths");
  });
});

describe("a call named again", () => {
  it("is the same card, in its place and from its start, with the fuller input", () => {
    // Codex's image tool: drawn from the moment it starts with only its prompt, then named again with
    // the picture's path when it lands. THE MUTANT: pushing a second block for the same call.
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "ig_1", name: "image_generation", input: { prompt: "a logo" }, parentToolUseId: null }, 10),
      sessionEvent("assistant_text", { messageId: "m1", text: "Still drawing." }, 20),
      sessionEvent("tool_call", { toolUseId: "ig_1", name: "image_generation", input: { path: "/g/ig_1.png", prompt: "a logo" }, parentToolUseId: null }, 30),
      sessionEvent("tool_result", { toolUseId: "ig_1", content: "Saved /g/ig_1.png", isError: false }, 30),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["tool", "assistant"]);
    expect(t.blocks[0]).toMatchObject({ toolUseId: "ig_1", input: { path: "/g/ig_1.png", prompt: "a logo" }, result: { content: "Saved /g/ig_1.png" }, ts: 10 });
  });
});

describe("a tool call a sub-agent made", () => {
  it("carries `parentToolUseId` onto the block, and leaves it absent for a call the agent made itself", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("tool_call", { toolUseId: "t1", name: "Task", input: {}, parentToolUseId: null }));
    // Absence is the ordinary case, and the adapters that report no hierarchy send null forever.
    expect(t.blocks.at(-1)).not.toHaveProperty("parentToolUseId");
    t = reduceTranscript(t, sessionEvent("tool_call", { toolUseId: "t2", name: "Read", input: {}, parentToolUseId: "t1" }));
    // Kills the reducer dropping the field: the pane then has nothing to nest by and renders the
    // sub-agent's calls flat among the agent's own, which is what it did before.
    expect(t.blocks.at(-1)).toMatchObject({ kind: "tool", toolUseId: "t2", parentToolUseId: "t1" });
  });
});

describe("transcript model", () => {
  it("keeps an agent's reason on its pending request", () => {
    const t = reduceTranscript(emptyTranscript(), sessionEvent("permission_request", { requestId: "r1", toolName: "exec_command",
      input: { command: "ls", cwd: "/w" }, title: "ls", reason: "List the files", suggestions: [] }));
    expect(t.pendingPermissions[0]).toMatchObject({ title: "ls", reason: "List the files" });
  });

  it("keeps the folder a file change's Allow can write to on its pending request", () => {
    const t = reduceTranscript(emptyTranscript(), sessionEvent("permission_request", { requestId: "r1", toolName: "apply_patch",
      input: { itemId: "i1", grantRoot: "/repo" }, title: "Edit a.ts", writeRoot: "/repo", suggestions: [] }));
    expect(t.pendingPermissions[0]).toMatchObject({ writeRoot: "/repo" });
  });

  it("builds blocks: user, assistant (deltas then final), tool with result, permission pending→resolved", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("user_message", { text: "hi", attachments: [] }));
    t = reduceTranscript(t, sessionEvent("assistant_delta", { messageId: "m1", delta: "He" }));
    t = reduceTranscript(t, sessionEvent("assistant_delta", { messageId: "m1", delta: "llo" }));
    expect(t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "Hello", streaming: true });
    // A message keeps its stored seq: a hit picked from All sessions is drawn back to it by that.
    t = reduceTranscript(t, sessionEvent("assistant_text", { messageId: "m1", text: "Hello" }), false, 7);
    expect(t.blocks.at(-1)).toMatchObject({ kind: "assistant", text: "Hello", streaming: false, seq: 7 });
    expect(t.blocks).toHaveLength(2);
    t = reduceTranscript(t, sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: { command: "ls" }, parentToolUseId: null }));
    t = reduceTranscript(t, sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }));
    expect(t.pendingPermissions.map((p) => p.requestId)).toEqual(["r1"]);
    const same = reduceTranscript(t, sessionEvent("permission_response", { requestId: "other", decision: "allow" }));
    expect(same).toBe(t);
    t = reduceTranscript(t, sessionEvent("permission_response", { requestId: "r1", decision: "allow" }));
    expect(t.pendingPermissions).toEqual([]);
    t = reduceTranscript(t, sessionEvent("tool_result", { toolUseId: "t1", content: "a b", isError: false }));
    const tool = t.blocks.find((b) => b.kind === "tool")!;
    expect(tool.kind === "tool" && tool.result?.content).toBe("a b");
    t = reduceTranscript(t, sessionEvent("usage", { costUsd: 0.5, inputTokens: 1, outputTokens: 2, numTurns: 1 }));
    expect(t.usage.costUsd).toBe(0.5);
    t = reduceTranscript(t, sessionEvent("init", { providerSessionId: "p", model: "m", tools: ["Bash"], cwd: "/x" }));
    expect(t.init).toEqual({ providerSessionId: "p", model: "m", tools: ["Bash"] });
    // No `running` ever opened a clock here, so the settle closes the turn from the outside (see
    // "still closes a turn that failed before its agent ever reported running") — once.
    t = reduceTranscript(t, sessionEvent("status", { status: "idle" }));
    expect(t.blocks.at(-1)).toMatchObject({ kind: "run", derived: true });
    const settled = t;
    expect(reduceTranscript(t, sessionEvent("status", { status: "idle" }))).toBe(settled);
  });
  it("keeps Claude's answers about Ultra across a plain handshake of the same model, and drops them on another", () => {
    const init = (model: string, ultra: { ultracodeAvailable?: boolean; ultracodeApplied?: boolean } = {}) =>
      sessionEvent("init", { providerSessionId: "p", model, tools: [], cwd: "/x", ...ultra });
    let t = reduceAll([init("claude-opus-5-5"), init("claude-opus-5-5", { ultracodeAvailable: true, ultracodeApplied: true })]);
    expect(t.init).toMatchObject({ ultracodeAvailable: true, ultracodeApplied: true });
    t = reduceTranscript(t, init("claude-opus-5-5"));
    expect(t.init).toMatchObject({ ultracodeAvailable: true, ultracodeApplied: true });
    // A newer answer replaces the older, a "no" included.
    t = reduceTranscript(t, init("claude-opus-5-5", { ultracodeAvailable: false, ultracodeApplied: false }));
    expect(t.init).toMatchObject({ ultracodeAvailable: false, ultracodeApplied: false });
    t = reduceAll([init("claude-opus-5-5", { ultracodeAvailable: true, ultracodeApplied: true }), init("claude-haiku-4-5")], t);
    expect(t.init).toEqual({ providerSessionId: "p", model: "claude-haiku-4-5", tools: [] });
  });
  it("tracks concurrent permission requests and resolves them in either order", () => {
    const req = (id: string) => sessionEvent("permission_request", { requestId: id, toolName: "Bash", input: { command: id }, title: `Run ${id}?`, suggestions: [] });
    const res = (id: string) => sessionEvent("permission_response", { requestId: id, decision: "allow" });
    let t = reduceAll([req("r1"), req("r2")]);
    expect(t.pendingPermissions.map((p) => p.requestId)).toEqual(["r1", "r2"]);
    const a = reduceAll([res("r2"), res("r1")], t);
    expect(a.pendingPermissions).toEqual([]);
    const b = reduceTranscript(t, res("r1"));
    expect(b.pendingPermissions.map((p) => p.requestId)).toEqual(["r2"]);
    t = reduceTranscript(b, req("r2")); // duplicate request id replaces, doesn't double
    expect(t.pendingPermissions.map((p) => p.requestId)).toEqual(["r2"]);
  });
  it("assistant_delta after final text starts a new block", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("assistant_text", { messageId: "m1", text: "A" }));
    t = reduceTranscript(t, sessionEvent("assistant_delta", { messageId: "m2", delta: "B" }));
    expect(t.blocks.filter((b) => b.kind === "assistant")).toHaveLength(2);
  });
  describe("an Agent call's result opened by the CLI's tools-used line", () => {
    const TAG = "  <tools-used-before-summary>Bash, Read</tools-used-before-summary>\n  \n  ";
    const resultOf = (name: string, content: string) => {
      const t = reduceAll([
        sessionEvent("tool_call", { toolUseId: "a1", name, input: { description: "look" }, parentToolUseId: null }),
        sessionEvent("tool_result", { toolUseId: "a1", content, isError: false }),
      ]);
      const b = t.blocks.find((x) => x.kind === "tool");
      return b?.kind === "tool" ? b.result?.content : undefined;
    };
    it("drops the line at the very start", () => {
      expect(resultOf("Agent", `${TAG}Added the column.`)).toBe("Added the column.");
      expect(resultOf("Task", `${TAG}Added the column.`)).toBe("Added the column.");
    });
    it("keeps the same line when the report mentions it further down or in a fence", () => {
      const mid = "It prints\n```\n<tools-used-before-summary>Bash</tools-used-before-summary>\n```";
      expect(resultOf("Agent", mid)).toBe(mid);
      expect(resultOf("Agent", `${TAG}${mid}`)).toBe(mid);
    });
    it("leaves another tool's output alone, and a result that is only the line becomes empty", () => {
      expect(resultOf("Bash", `${TAG}x`)).toBe(`${TAG}x`);
      expect(resultOf("Agent", TAG.trimEnd())).toBe("");
    });
  });
  it("assistant_text without prior deltas appends; thinking and error blocks; tool_result for unknown tool is ignored", () => {
    const t = reduceAll([
      sessionEvent("thinking", { messageId: "m1", text: "hmm" }),
      sessionEvent("assistant_text", { messageId: "m1", text: "A" }),
      sessionEvent("tool_result", { toolUseId: "nope", content: "x", isError: true }),
      sessionEvent("error", { message: "bad" }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["thinking", "assistant", "error"]);
  });
  it("does not mutate the input transcript", () => {
    const a = emptyTranscript();
    const b = reduceTranscript(a, sessionEvent("user_message", { text: "x", attachments: [] }));
    expect(a.blocks).toHaveLength(0); expect(b.blocks).toHaveLength(1);
  });
});

describe("how long the run worked", () => {
  const status = (s: "idle" | "running" | "waiting_permission" | "error" | "ended", ts: number) => sessionEvent("status", { status: s }, ts);
  const runBlocks = (t: ReturnType<typeof emptyTranscript>) => t.blocks.filter((b) => b.kind === "run");

  it("banks a run block when the run settles, spanning running→idle", () => {
    const t = reduceAll([status("running", 1_000), status("idle", 13_500)]);
    expect(runBlocks(t)).toEqual([{ kind: "run", ms: 12_500, startedAt: 1_000, ts: 13_500 }]);
    expect(t.run).toBeNull();
  });

  it("subtracts the time the run sat on a permission prompt", () => {
    // Wall clock says 100s. The user was away for 90 of them with an Allow button on screen, and
    // "Cooked for 1m 40s" would be crediting the agent with the user's coffee break.
    const t = reduceAll([
      status("running", 0), status("waiting_permission", 5_000), status("running", 95_000), status("idle", 100_000),
    ]);
    expect(runBlocks(t)).toMatchObject([{ ms: 10_000 }]);
  });

  it("does not restart the clock when a second `running` lands inside an open run", () => {
    // The adapter re-announces `running` when the last pending permission clears, and again when the
    // user queues another message mid-run. Either one restarting the span would report only the tail.
    const t = reduceAll([status("running", 0), status("running", 30_000), status("idle", 40_000)]);
    expect(runBlocks(t)).toMatchObject([{ ms: 40_000, startedAt: 0 }]);
  });

  it("reports nothing for a status that closes no run", () => {
    // An adapter says `idle` when it boots and `ended` after the idle that closed the last turn.
    // Both would otherwise bank a run dated from the epoch.
    const boot = reduceAll([status("idle", 500), status("ended", 900)]);
    expect(boot.blocks).toEqual([]);
    const after = reduceAll([status("running", 0), status("idle", 1_000), status("ended", 2_000)]);
    expect(runBlocks(after)).toHaveLength(1);
  });

  it("settles on error and on ended, not only on idle", () => {
    expect(runBlocks(reduceAll([status("running", 0), status("error", 3_000)]))).toMatchObject([{ ms: 3_000 }]);
    expect(runBlocks(reduceAll([status("running", 0), status("ended", 3_000)]))).toMatchObject([{ ms: 3_000 }]);
  });

  it("counts a run the crash left open only from its own start, once the log terminates it", () => {
    // markStaleOnBoot backdates a synthetic idle to the last event the log has. Without it the next
    // turn's settle would report a span reaching back across however long the app was shut down.
    const t = reduceAll([status("running", 1_000), status("idle", 2_000), status("running", 9_000_000), status("idle", 9_004_000)]);
    expect(runBlocks(t)).toMatchObject([{ ms: 1_000 }, { ms: 4_000 }]);
  });

  it("marks a run that ended on a failure as failed, whichever way the harness settled it", () => {
    // Claude settles a failed turn with `status: error`; the scripted agent says `error` and then
    // `idle`. Both are a turn that did not finish, and "Simmered for 4s" under either would say it did.
    expect(runBlocks(reduceAll([status("running", 0), status("error", 3_000)]))).toEqual([
      { kind: "run", ms: 3_000, startedAt: 0, ts: 3_000, failed: true }]);
    const t = reduceAll([status("running", 0), sessionEvent("error", { message: "boom" }, 2_000), status("idle", 2_100)]);
    expect(runBlocks(t)).toEqual([{ kind: "run", ms: 2_100, startedAt: 0, ts: 2_100, failed: true }]);
    // An ordinary settle is not a failure.
    expect(runBlocks(reduceAll([status("running", 0), status("idle", 3_000)]))[0]).not.toHaveProperty("failed");
  });

  it("calls a turn the user stopped stopped, even when the harness reported the abort as an error", () => {
    const t = reduceAll([status("running", 0), sessionEvent("error", { message: "aborted" }, 900),
      sessionEvent("status", { status: "idle", interrupted: true }, 1_000)]);
    expect(runBlocks(t)).toEqual([{ kind: "run", ms: 1_000, startedAt: 0, ts: 1_000, stopped: true }]);
  });

  it("still closes a turn that failed before its agent ever reported running", () => {
    // A CLI that will not start says so and settles without a `running` ever opening a clock. The
    // turn still has two real moments — the message and the failure — and they are what it says.
    const t = reduceAll([
      sessionEvent("user_message", { text: "go", attachments: [] }, 1_000),
      status("idle", 1_100),
      sessionEvent("error", { message: "claude: command not found" }, 1_500),
      status("error", 1_600),
      status("ended", 60_000),
    ]);
    expect(runBlocks(t)).toEqual([{ kind: "run", ms: 500, startedAt: 1_000, ts: 1_500, derived: true, failed: true }]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["user", "error", "run"]);
  });

  it("closes an unsettled turn when the next message arrives, at the last thing it produced", () => {
    const t = reduceAll([
      sessionEvent("user_message", { text: "go", attachments: [] }, 1_000),
      sessionEvent("error", { message: "session ended" }, 2_000),
      sessionEvent("user_message", { text: "again", attachments: [] }, 9_000),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["user", "error", "run", "user"]);
    expect(runBlocks(t)).toEqual([{ kind: "run", ms: 1_000, startedAt: 1_000, ts: 2_000, derived: true, failed: true }]);
  });

  it("invents no line for a turn that produced nothing, or that already has one", () => {
    // The boot `idle` lands after the message that started the adapter, with nothing said yet.
    const quiet = reduceAll([sessionEvent("user_message", { text: "go", attachments: [] }, 1_000), status("idle", 1_100),
      sessionEvent("user_message", { text: "again", attachments: [] }, 2_000)]);
    expect(runBlocks(quiet)).toEqual([]);
    const settled = reduceAll([sessionEvent("user_message", { text: "go", attachments: [] }, 1_000), status("running", 1_100),
      sessionEvent("assistant_text", { messageId: "m", text: "done" }, 1_500), status("idle", 1_600), status("ended", 5_000),
      sessionEvent("user_message", { text: "again", attachments: [] }, 9_000)]);
    expect(runBlocks(settled)).toHaveLength(1);
  });
});

describe("feedback", () => {
  const rate = (messageId: string, rating: "up" | "down" | null) => sessionEvent("feedback", { messageId, rating });

  it("lets the reader change their mind, and take the verdict back entirely", () => {
    // Three states, not two: absent is "not judged", which a boolean could not tell from "down".
    const up = reduceAll([rate("m1", "up")]);
    expect(up.feedback).toEqual({ m1: "up" });
    const down = reduceAll([rate("m1", "up"), rate("m1", "down")]);
    expect(down.feedback).toEqual({ m1: "down" });
    const withdrawn = reduceAll([rate("m1", "up"), rate("m1", null)]);
    expect(withdrawn.feedback).toEqual({});
  });

  it("never touches the blocks — a verdict is about a message, not a thing in the scrollback", () => {
    const before = reduceAll([sessionEvent("assistant_text", { messageId: "m1", text: "hello" })]);
    const after = reduceTranscript(before, rate("m1", "up"));
    expect(after.blocks).toBe(before.blocks);
  });
});

describe("what the window is carrying", () => {
  const usage = (over: Record<string, unknown> = {}) =>
    sessionEvent("usage", { costUsd: 1, inputTokens: 10, outputTokens: 2, numTurns: 1, ...over });

  it("keeps the last measurement when the next turn's usage states none", () => {
    // The adapter pushes the result's four numbers straight away and restates them a beat later with
    // the measurement (claude-adapter.ts `reportContextUsage`). Replacing wholesale would blank the
    // ring in that gap — a meter flickering off and on after every single turn. Occupancy does not
    // reset between turns, so the last measurement is still the last true thing known about it.
    let t = emptyTranscript();
    t = reduceTranscript(t, usage({ contextTokens: 40_000, contextWindow: 200_000 }));
    t = reduceTranscript(t, usage({ costUsd: 2, numTurns: 2 }));
    expect(t.usage).toMatchObject({ costUsd: 2, numTurns: 2, contextTokens: 40_000, contextWindow: 200_000 });
  });

  it("takes a new measurement over the old one, downward included", () => {
    // The mutant: keeping the higher of the two, or carrying unconditionally. A window that has been
    // trimmed must be allowed to report as trimmed.
    let t = emptyTranscript();
    t = reduceTranscript(t, usage({ contextTokens: 190_000, contextWindow: 200_000 }));
    t = reduceTranscript(t, usage({ contextTokens: 31_000, contextWindow: 200_000 }));
    expect(t.usage.contextTokens).toBe(31_000);
  });

  it("carries nothing at all when nothing was ever measured", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, usage());
    expect(t.usage).not.toHaveProperty("contextTokens");
    expect(t.usage).not.toHaveProperty("contextWindow");
  });
});

describe("a conversation the harness summarised and dropped", () => {
  it("banks the seam and drops the meter to what the window now holds", () => {
    // Without the seam the transcript still shows every message the agent can no longer see, and the
    // meter would keep reporting the pre-compaction figure until the NEXT turn measured again —
    // which on a long turn is minutes of a number known to be wrong.
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("usage", { costUsd: 1, inputTokens: 1, outputTokens: 1, numTurns: 4, contextTokens: 186_000, contextWindow: 200_000 }));
    t = reduceTranscript(t, sessionEvent("compacted", { trigger: "auto", preTokens: 186_000, postTokens: 34_000 }, 500));
    expect(t.blocks.at(-1)).toEqual({ kind: "compacted", preTokens: 186_000, postTokens: 34_000, ts: 500 });
    expect(t.usage.contextTokens).toBe(34_000);
    // The window did not change — only what is in it.
    expect(t.usage.contextWindow).toBe(200_000);
  });

  it("leaves the meter alone when the harness did not say what is left", () => {
    // The mutant: `postTokens ?? 0`, which would empty the ring on a build that simply does not
    // report the after-figure.
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("usage", { costUsd: 1, inputTokens: 1, outputTokens: 1, numTurns: 4, contextTokens: 186_000 }));
    t = reduceTranscript(t, sessionEvent("compacted", { trigger: "auto", preTokens: 186_000 }, 500));
    expect(t.usage.contextTokens).toBe(186_000);
    expect(t.blocks.at(-1)).not.toHaveProperty("postTokens");
  });
});

describe("a session that changed agents mid-turn", () => {
  const retrying = (attempt: number) => sessionEvent("retrying", { reason: "transient", attempt, waitMs: 1000 });

  it("banks the seam where it happened, so a reader can see whose voice is whose", () => {
    // The whole point of persisting a handoff: everything above is one agent and everything below is
    // another, and without the line a reader is left comparing two voices and guessing.
    const t = reduceAll([
      sessionEvent("assistant_text", { messageId: "m1", text: "from Claude" }),
      sessionEvent("handoff", { from: "claude", to: "codex", reason: "usage_limit", note: "Claude hit its usage limit. Continuing on Codex.", attempt: 0 }),
      sessionEvent("assistant_text", { messageId: "m2", text: "from Codex" }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["assistant", "handoff", "assistant"]);
    expect(t.blocks[1]).toMatchObject({ kind: "handoff", from: "claude", to: "codex", attempt: 0 });
  });

  it("replaces the retry line rather than stacking it", () => {
    // Attempt 2 says what attempt 1 said, one number later. A transcript that keeps every one of
    // them is a transcript reporting the wait instead of the work.
    const t = reduceAll([retrying(1), retrying(2), retrying(3)]);
    expect(t.blocks).toHaveLength(1);
    expect(t.blocks[0]).toMatchObject({ kind: "retrying", attempt: 3 });
  });

  it("draws the recovery INSTEAD of the failure it recovered from", () => {
    // "Claude hit its usage limit" as a red alert, directly above "Claude hit its usage limit,
    // continuing on Codex", tells the reader twice — and the first telling says the turn failed
    // when it did not. Both events are still persisted; only one of them is drawn.
    const t = reduceAll([
      sessionEvent("error", { message: "Claude AI usage limit reached|123" }),
      sessionEvent("handoff", { from: "claude", to: "codex", reason: "usage_limit", note: "n", attempt: 0 }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["handoff"]);
  });

  it("keeps the failure when the ladder runs out — that one IS final", () => {
    // The other direction, and the reason the rule is symmetric rather than one-way: after the last
    // retry fails there is no recovery to supersede it, and swallowing it would leave a transcript
    // whose last word was "Retrying…" for a turn that stopped.
    const t = reduceAll([retrying(3), sessionEvent("error", { message: "socket hang up" })]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["error"]);
  });

  it("never reaches back past the turn it is in", () => {
    // Trailing only. An error from an earlier turn is that turn's history, and a later turn's
    // recovery must not erase it.
    const t = reduceAll([
      sessionEvent("error", { message: "an old, unrelated failure" }),
      sessionEvent("assistant_text", { messageId: "m1", text: "then we carried on" }),
      sessionEvent("error", { message: "usage limit reached" }),
      sessionEvent("handoff", { from: "claude", to: "codex", reason: "usage_limit", note: "n", attempt: 0 }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["error", "assistant", "handoff"]);
    expect(t.blocks[0]).toMatchObject({ message: "an old, unrelated failure" });
  });

  it("clears the pending retry when the handoff lands", () => {
    // The waiting is over — it just did not end the way the line above it was predicting. Leaving
    // "Retrying…" above "Continuing on Codex" would show two contradictory promises at once.
    const t = reduceAll([
      retrying(1),
      sessionEvent("handoff", { from: "claude", to: "codex", reason: "usage_limit", note: "n", attempt: 1 }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["handoff"]);
  });

});

describe("a background sub-agent's start and stop", () => {
  const tool = (id: string, name: string) => sessionEvent("tool_call", { toolUseId: id, name, input: {}, parentToolUseId: null });

  it("marks the launching call running, then stopped", () => {
    const t = reduceAll([
      tool("t1", "Agent"),
      sessionEvent("background_task", { toolUseId: "t1", status: "running" }),
    ]);
    expect(t.blocks.find((b) => b.kind === "tool" && b.toolUseId === "t1")).toMatchObject({ background: "running" });
    const done = reduceAll([
      tool("t1", "Agent"),
      sessionEvent("background_task", { toolUseId: "t1", status: "running" }),
      sessionEvent("background_task", { toolUseId: "t1", status: "stopped", summary: "done" }),
    ]);
    expect(done.blocks.find((b) => b.kind === "tool" && b.toolUseId === "t1")).toMatchObject({ background: "stopped" });
  });

  it("ignores a stop for a call that was never running — the sub-agent's own shell command", () => {
    /* The harness notifies about EVERY task it finishes, including the `sleep` a background agent
       ran inside itself, and that notification names the Bash call's real tool_use_id. Marking that
       block would be recording an agent's end on a call that never had an agent behind it. */
    const t = reduceAll([
      tool("b1", "Bash"),
      sessionEvent("background_task", { toolUseId: "b1", status: "stopped", summary: "Sleep for 12 seconds" }),
    ]);
    expect(t.blocks.find((b) => b.kind === "tool" && b.toolUseId === "b1")).not.toHaveProperty("background");
  });

  it("ignores a task naming a call this transcript never saw", () => {
    const t = reduceAll([tool("t1", "Agent"), sessionEvent("background_task", { toolUseId: "nope", status: "running" })]);
    expect(t.blocks).toHaveLength(1);
  });
});

/**
 * The generated prompt hint on the transcript.
 *
 * Two rules, and the second is the one that keeps ⇥ from typing a stale sentence: the hint was
 * written about the turn that had just ended, so the moment the user sends anything it stops being
 * about the last turn and has to go.
 */
describe("the prompt hint", () => {
  const hint = (text: string, throughSeq: number) => sessionEvent("prompt_hint", { text, throughSeq });

  it("takes the newest hint, and never an older one arriving late", () => {
    // Same forward-only rule the summary has: on a slow machine a hint generated for an earlier turn
    // can land after a newer one, and the newer answer is the one about the transcript on screen.
    const t = reduceAll([hint("newer", 9), hint("older", 4)]);
    expect(t.promptHint).toEqual({ text: "newer", throughSeq: 9 });
  });

  it("is dropped the moment the user sends anything", () => {
    const t = reduceAll([
      sessionEvent("user_message", { text: "go", attachments: [] }),
      sessionEvent("assistant_text", { messageId: "m1", text: "done" }),
      hint("Write tests for it.", 2),
      sessionEvent("user_message", { text: "actually do this", attachments: [] }),
    ]);
    /* The mutant: keeping it here. The prompter would offer "Write tests for it." under a transcript
       whose last line is a different request, and ⇥ would send it. */
    expect(t.promptHint).toBeNull();
  });

  it("drops the written summary with it, so the end line never describes an earlier session", () => {
    const t = reduceAll([
      sessionEvent("user_message", { text: "go", attachments: [] }),
      sessionEvent("assistant_text", { messageId: "m1", text: "done" }),
      sessionEvent("summary", { text: "You asked it to go and it went.", throughSeq: 2 }),
      sessionEvent("user_message", { text: "now the other thing", attachments: [] }),
    ]);
    expect(t.summary).toBeNull();
  });
});

describe("a question put to the user", () => {
  const codex = { kind: "agent" as const, name: "Codex", agent: "codex" as const };
  const ask = { asker: codex, mode: "question" as const, questions: [{ id: "base", prompt: "Which branch?", kind: "choice" as const, options: [{ value: "main", label: "main" }] }] };
  const request = (over: Record<string, unknown> = {}, ts = 20) =>
    sessionEvent("permission_request", { requestId: "q1", toolName: "item/tool/requestUserInput", input: {}, title: "Which branch?", suggestions: [], ask, ...over }, ts);
  const answer = (answers?: Record<string, string>) => sessionEvent("permission_response", { requestId: "q1", decision: answers ? "allow" : "deny", ...(answers ? { answers } : {}) }, 30);

  it("keeps its place in the log and takes its answer when the answer arrives", () => {
    // THE MUTANT: leave `permission_response` as it was, clearing the pending card and nothing else.
    // The answer is persisted and never drawn — the gap this block exists to close.
    let t = reduceAll([sessionEvent("assistant_text", { messageId: "m1", text: "Let me ask." }, 10), request()]);
    expect(t.blocks.at(-1)).toMatchObject({ kind: "question", requestId: "q1", card: { asker: codex } });
    expect(t.blocks.at(-1)).not.toHaveProperty("decision");
    t = reduceTranscript(t, answer({ base: "main" }));
    expect(t.blocks.at(-1)).toMatchObject({ kind: "question", decision: "allow", answers: { base: "main" } });
    expect(t.pendingPermissions).toEqual([]);
    expect(blockKey(t.blocks.at(-1)!, 0)).toBe("question:q1");
  });

  it("takes the place of the call that asked it, whichever of the two arrives first", () => {
    const input = { questions: [{ id: "base", prompt: "Which branch?", kind: "choice", options: [{ label: "main" }] }] };
    const call = sessionEvent("tool_call", { toolUseId: "t1", name: "mcp__realm__realm-ui__ui_ask", input, parentToolUseId: null }, 15);
    const asked = request({ toolName: "ui_ask", input });
    for (const events of [[call, asked], [asked, call]]) {
      const t = reduceAll([...events, answer({ base: "main" }), sessionEvent("tool_result", { toolUseId: "t1", content: "The user answered", isError: false })]);
      expect(t.blocks.map((b) => b.kind)).toEqual(["question"]);
      expect(t.blocks[0]).toMatchObject({ toolUseId: "t1", answers: { base: "main" } });
    }
  });

  it("takes the place of a ui_choose_folder call too", () => {
    const input = { prompt: "Which folder should this space work in?" };
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "t1", name: "mcp__realm__realm-ui__ui_choose_folder", input, parentToolUseId: null }, 15),
      request({ toolName: "ui_choose_folder", input, ask: { asker: codex, mode: "question", questions: [{ id: "folder", prompt: input.prompt, kind: "folder" }] } }),
      answer({ folder: "/Users/me/app" }),
      sessionEvent("tool_result", { toolUseId: "t1", content: "The user chose /Users/me/app", isError: false }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["question"]);
    expect(t.blocks[0]).toMatchObject({ toolUseId: "t1", answers: { folder: "/Users/me/app" } });
  });

  it("leaves a different call's row alone, and makes no question of a permission", () => {
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: { command: "ls" }, parentToolUseId: null }),
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }),
    ]);
    expect(t.blocks.map((b) => b.kind)).toEqual(["tool"]);
  });

  it("records a skip, and a request Realm declined itself, as answered without answers", () => {
    expect(reduceAll([request(), answer()]).blocks.at(-1)).toMatchObject({ kind: "question", decision: "deny" });
    const refused = reduceAll([request({ ask: { ...ask, mode: "form", refused: "It asked for a password." } }), answer()]);
    expect(refused.blocks.at(-1)).toMatchObject({ kind: "question", card: { refused: "It asked for a password." }, decision: "deny" });
  });
});

describe("the media a turn left on disk", () => {
  it("folds files_made in beside the blocks, keyed by its settle, and draws nothing", () => {
    let t = reduceTranscript(emptyTranscript(), sessionEvent("user_message", { text: "make slides", attachments: [] }, 1));
    const before = t.blocks;
    const made = { settledAt: 50, files: [{ path: "/w/decks/v1/01.png", size: 10 }], totalFiles: 1 };
    t = reduceTranscript(t, sessionEvent("files_made", made, 60));
    // THE mutant: rendering it as a stray block in the transcript.
    expect(t.blocks).toBe(before);
    expect(t.made).toEqual({ 50: made });
  });
});

describe("a move under way", () => {
  const moving = (moveId: string, step: "preflight" | "place" | "boot") => sessionEvent("moving", { moveId, step });
  const failed = (moveId: string) => sessionEvent("move_failed", { moveId, step: "commit", reason: "r", note: "n" });
  const place = { machine: null, environmentId: "01J00000000000000000000000", cwd: "/r", branch: null };
  const moved = (moveId: string) => sessionEvent("moved", { moveId, from: place, to: { ...place, cwd: "/w" }, conversation: "notes", changedFiles: 0, leftBehind: [], preface: "p", note: "n" });

  it("is one progress row at the newest step, which how the move ended clears", () => {
    const t = reduceAll([moving("m", "preflight"), moving("m", "place")]);
    expect(t.move).toEqual({ moveId: "m", step: "place" });
    expect(t.blocks).toEqual([]);
    expect(reduceAll([moved("m")], t).move).toBeNull();
    expect(reduceAll([moving("m", "boot"), failed("m")]).move).toBeNull();
  });

  it("is not cleared by the end of another move", () => {
    expect(reduceAll([failed("old"), moving("m", "boot"), moved("old")]).move).toEqual({ moveId: "m", step: "boot" });
  });
});

/** Full access answered the CLI's question itself (`permission_response.fullAccess`): the call it was
 *  about says so, whichever of the two events lands first. */
describe("a call Full access ran without asking", () => {
  const call = (toolUseId: string, ts: number) => sessionEvent("tool_call", { toolUseId, name: "Bash", input: { command: "x" }, parentToolUseId: null }, ts);
  const allowed = (toolUseId: string | undefined, ts: number) =>
    sessionEvent("permission_response", { requestId: `r-${ts}`, decision: "allow", fullAccess: { toolName: "Bash", title: "Allow Bash?", ...(toolUseId ? { toolUseId } : {}) } }, ts);
  const marked = (t: ReturnType<typeof emptyTranscript>) => t.blocks.flatMap((b) => (b.kind === "tool" && b.ranUnasked ? [b.toolUseId] : []));

  it("marks the call when the Allow lands after it", () => {
    // THE MUTANT: `permission_response` read only for a question's answer and a pending card.
    expect(marked(reduceAll([call("t1", 1), call("t2", 2), allowed("t2", 3)]))).toEqual(["t2"]);
  });

  it("marks the call when the Allow lands before it", () => {
    // The Claude CLI asks before the call's own message reaches the stream.
    expect(marked(reduceAll([allowed("t1", 1), call("t1", 2), call("t2", 3)]))).toEqual(["t1"]);
  });

  it("marks nothing for an Allow somebody clicked, or one that names no call", () => {
    const clicked = sessionEvent("permission_response", { requestId: "r1", decision: "allow" }, 2);
    expect(marked(reduceAll([call("t1", 1), clicked, allowed(undefined, 3)]))).toEqual([]);
  });
});

describe("an ACP agent's permission request", () => {
  const CMD = "ls -la && find . -maxdepth 3";
  it("carries the kind of the call it asks about, and keeps the name and title the agent sent", () => {
    // THE MUTANTS: the kind left off (the card cannot tell a command), or taken from a call with
    // another input.
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("tool_call", { toolUseId: "b", name: CMD, input: {}, parentToolUseId: null, kind: "execute" }));
    t = reduceTranscript(t, sessionEvent("tool_call", { toolUseId: "a", name: CMD, input: { cwd: "/other" }, parentToolUseId: null, kind: "read" }));
    t = reduceTranscript(t, sessionEvent("permission_request", { requestId: "7", toolName: CMD, input: {}, title: CMD, suggestions: [] }));
    expect(t.pendingPermissions).toEqual([{ requestId: "7", toolName: CMD, input: {}, title: CMD, toolKind: "execute" }]);
  });

  it("carries no kind where no open call matches", () => {
    let t = emptyTranscript();
    t = reduceTranscript(t, sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Run ls?", suggestions: [] }));
    expect(t.pendingPermissions[0]).not.toHaveProperty("toolKind");
  });
});

/** A sub-agent's card its lead answered (`permission_response.answeredBy`): the call or the question
 *  it was about says so. */
describe("a card the sub-agent's lead answered", () => {
  const lead = { kind: "lead" as const, sessionId: "01J00000000000000000000LEAD", title: "Theme migration", note: "inside the task" };

  it("marks the call it allowed, with the lead's name and note", () => {
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "u1", name: "Bash", input: { command: "ls" }, parentToolUseId: null }, 1),
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Allow Bash?", suggestions: [] }, 2),
      sessionEvent("permission_response", { requestId: "r1", decision: "allow", answeredBy: lead }, 3),
    ]);
    const call = t.blocks.find((b) => b.kind === "tool");
    expect(call?.kind === "tool" && call.answeredByLead).toEqual({ title: "Theme migration", note: "inside the task", decision: "allow" });
    expect(t.pendingPermissions).toEqual([]);
  });

  it("marks the question it answered", () => {
    const ask = { asker: { kind: "agent" as const, name: "Fake", agent: "fake" as const }, mode: "question" as const, questions: [{ id: "q", prompt: "Which?", kind: "text" as const }] };
    const t = reduceAll([
      sessionEvent("permission_request", { requestId: "r2", toolName: "AskUserQuestion", input: {}, title: "Question", suggestions: [], ask }, 1),
      sessionEvent("permission_response", { requestId: "r2", decision: "allow", answers: { q: "src" }, answeredBy: lead }, 2),
    ]);
    const q = t.blocks.find((b) => b.kind === "question");
    expect(q?.kind === "question" && q.answeredByLead).toEqual({ title: "Theme migration", note: "inside the task", decision: "allow" });
  });

  it("marks nothing the person answered", () => {
    const t = reduceAll([
      sessionEvent("tool_call", { toolUseId: "u1", name: "Bash", input: { command: "ls" }, parentToolUseId: null }, 1),
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "ls" }, title: "Allow Bash?", suggestions: [] }, 2),
      sessionEvent("permission_response", { requestId: "r1", decision: "allow" }, 3),
    ]);
    const call = t.blocks.find((b) => b.kind === "tool");
    expect(call?.kind === "tool" && call.answeredByLead).toBeFalsy();
  });
});
