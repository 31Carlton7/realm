import { afterEach, describe, expect, it, vi } from "vitest"; import { readFileSync } from "node:fs"; import { join, dirname } from "node:path"; import { fileURLToPath } from "node:url";
import { createSdkMapper } from "./map-sdk-message";
const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "fixtures", "turn.json"), "utf8")) as unknown[];
const asst = (content: unknown[], parent: string | null = null, id = "msg_x") => ({ type: "assistant", session_id: "s", parent_tool_use_id: parent, uuid: "u", message: { id, type: "message", role: "assistant", model: "m", content, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } });
describe("map-sdk-message: pictures in a tool result", () => {
  const result = (content: unknown[]) => ({ type: "user", session_id: "s", parent_tool_use_id: null, uuid: "u",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_7", content }] } });
  const shot = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } };

  it("hands each picture to saveToolImage and lists it on the result by the path it was saved at", () => {
    const saved: unknown[] = [];
    const m = createSdkMapper({ saveToolImage: (img) => { saved.push(img); return `/home/tool-images/s/${img.toolUseId}-${img.index}.png`; } });
    const [ev] = m.map(result([{ type: "text", text: "Captured" }, shot, { type: "image", mimeType: "image/jpeg", data: "/9j/" }]) as never);
    expect(saved).toEqual([
      { toolUseId: "toolu_7", index: 0, mime: "image/png", data: "iVBORw0K" },
      { toolUseId: "toolu_7", index: 1, mime: "image/jpeg", data: "/9j/" },
    ]);
    // The text still says where a picture was, for every reader that does not draw one.
    expect(ev).toMatchObject({ type: "tool_result", payload: { content: "Captured\n[image]\n[image]", images: [
      { path: "/home/tool-images/s/toolu_7-0.png", mime: "image/png" }, { path: "/home/tool-images/s/toolu_7-1.png", mime: "image/jpeg" },
    ] } });
  });

  it("leaves `images` off when nothing was saved, so the event is the shape it always was", () => {
    expect(createSdkMapper().map(result([shot]) as never)[0]!.payload).toEqual({ toolUseId: "toolu_7", content: "[image]", isError: false });
    expect(createSdkMapper({ saveToolImage: () => null }).map(result([shot]) as never)[0]!.payload).not.toHaveProperty("images");
    // Not a picture, whatever the block calls itself: nothing is written.
    const saved: unknown[] = [];
    createSdkMapper({ saveToolImage: (img) => { saved.push(img); return "/x"; } }).map(result([{ type: "image", source: { media_type: "text/html", data: "PGgx" } }]) as never);
    expect(saved).toEqual([]);
  });
});

describe("map-sdk-message", () => {
  it("maps a recorded turn to normalized events", () => {
    const m = createSdkMapper(); const out = fixture.flatMap((msg) => m.map(msg as never));
    const types = out.map((e) => e.type);
    expect(types[0]).toBe("init");
    expect(types).toContain("assistant_delta"); expect(types).toContain("assistant_text"); expect(types).toContain("tool_call"); expect(types).toContain("tool_result"); expect(types).toContain("usage");
    const call = out.find((e) => e.type === "tool_call")!; expect(call.type === "tool_call" && call.payload.name).toBe("Read");
    const res = out.find((e) => e.type === "tool_result")!; expect(res.type === "tool_result" && res.payload.toolUseId).toBe("toolu_01");
    const usage = out.find((e) => e.type === "usage")!; expect(usage.type === "usage" && usage.payload.numTurns).toBe(2);
    expect(types).not.toContain("error");
  });
  it("delta and final text share a messageId", () => {
    const m = createSdkMapper(); const out = fixture.flatMap((msg) => m.map(msg as never));
    const delta = out.find((e) => e.type === "assistant_delta")!; const text = out.find((e) => e.type === "assistant_text")!;
    expect(delta.type === "assistant_delta" && text.type === "assistant_text" && delta.payload.messageId === text.payload.messageId).toBe(true);
  });
  it("maps thinking blocks", () => {
    const out = createSdkMapper().map(asst([{ type: "thinking", thinking: "hmm", signature: "x" }, { type: "text", text: "ok" }]) as never);
    expect(out.map((e) => e.type)).toEqual(["thinking", "assistant_text"]);
    expect(out[0]!.type === "thinking" && out[0]!.payload.text).toBe("hmm");
  });
  it("drops subagent assistant/delta output (parent_tool_use_id set) but keeps its tool calls", () => {
    const m = createSdkMapper();
    const sub = m.map(asst([{ type: "text", text: "inner" }, { type: "tool_use", id: "t2", name: "Grep", input: {} }], "toolu_parent") as never);
    expect(sub.map((e) => e.type)).toEqual(["tool_call"]);
    const d = m.map({ type: "stream_event", session_id: "s", parent_tool_use_id: "toolu_parent", uuid: "u", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x" } } } as never);
    expect(d).toEqual([]);
  });
  it("an interim assistant snapshot after the thinking block completes must not retire the streaming id — every text delta for the turn keeps sharing it with the final assistant_text", () => {
    const m = createSdkMapper();
    const push = (msg: unknown) => m.map(msg as never);
    const se = (uuid: string, event: unknown) => ({ type: "stream_event", session_id: "s", parent_tool_use_id: null, uuid, event });
    push(se("u0", { type: "message_start", message: { id: "msg_1", content: [] } }));
    push(se("u1", { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } }));
    push(se("u2", { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }));
    // The SDK reports the thinking block as done via an interim `assistant` snapshot before the
    // trailing text block has even started — this must not retire the id the text deltas need.
    push(asst([{ type: "thinking", thinking: "hmm", signature: "x" }], null, "msg_1"));
    push(se("u3", { type: "content_block_stop", index: 0 }));
    push(se("u4", { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } }));
    const d1 = push(se("u5", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Yes" } }));
    const d2 = push(se("u6", { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: " — it overflows." } }));
    const fin = push(asst([{ type: "thinking", thinking: "hmm", signature: "x" }, { type: "text", text: "Yes — it overflows." }], null, "msg_1"));
    push(se("u7", { type: "message_stop" }));

    const delta1 = d1.find((e) => e.type === "assistant_delta")!;
    const delta2 = d2.find((e) => e.type === "assistant_delta")!;
    const text = fin.find((e) => e.type === "assistant_text")!;
    expect(delta1.type === "assistant_delta" && delta1.payload.messageId).toBe(delta2.type === "assistant_delta" && delta2.payload.messageId);
    expect(delta1.type === "assistant_delta" && delta1.payload.messageId).toBe(text.type === "assistant_text" && text.payload.messageId);
  });
  it("maps ExitPlanMode to a plan carrying the markdown, not to a tool call", () => {
    const out = createSdkMapper().map(asst([{ type: "tool_use", id: "toolu_p", name: "ExitPlanMode", input: { plan: "# Ship it\n\n1. Do the thing", planFilePath: "/tmp/p.md" } }]) as never);
    // The mutant: dropping the ExitPlanMode branch. The plan then reaches the transcript as a generic
    // tool call whose summary clips the whole document to one line.
    expect(out.map((e) => e.type)).toEqual(["plan"]);
    expect(out[0]!.type === "plan" && out[0]!.payload).toEqual({ planId: "toolu_p", text: "# Ship it\n\n1. Do the thing" });
  });
  it("keys the plan on the tool use id, so a re-proposed plan is a second card and a resend is not", () => {
    const m = createSdkMapper();
    const first = m.map(asst([{ type: "tool_use", id: "toolu_a", name: "ExitPlanMode", input: { plan: "v1" } }]) as never);
    const second = m.map(asst([{ type: "tool_use", id: "toolu_b", name: "ExitPlanMode", input: { plan: "v2" } }]) as never);
    expect([first[0]!, second[0]!].map((e) => e.type === "plan" && e.payload.planId)).toEqual(["toolu_a", "toolu_b"]);
  });
  it.each([
    ["no plan field", { planFilePath: "/tmp/p.md" }],
    ["a non-string plan", { plan: { markdown: "nope" } }],
    ["a blank plan", { plan: "   " }],
  ])("falls back to the ordinary tool call when the call carries %s — a plan card with no plan is worse than the generic one", (_name, input) => {
    const out = createSdkMapper().map(asst([{ type: "tool_use", id: "toolu_p", name: "ExitPlanMode", input }]) as never);
    expect(out.map((e) => e.type)).toEqual(["tool_call"]);
  });
  it("leaves every other tool alone — a TodoWrite whose input happens to have a `plan` key is still a tool call", () => {
    const out = createSdkMapper().map(asst([{ type: "tool_use", id: "t9", name: "TodoWrite", input: { plan: "not mine" } }]) as never);
    expect(out.map((e) => e.type)).toEqual(["tool_call"]);
  });
  it("result with is_error emits usage then error, and resets text dedupe", () => {
    const m = createSdkMapper();
    m.map(asst([{ type: "text", text: "same" }], null, "m1") as never);
    const r = m.map({ type: "result", subtype: "error_during_execution", session_id: "s", uuid: "u", is_error: true, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], errors: ["boom"] } as never);
    expect(r.map((e) => e.type)).toEqual(["usage", "error"]);
    expect(m.map(asst([{ type: "text", text: "same" }], null, "m1") as never).map((e) => e.type)).toEqual(["assistant_text"]);
  });

  describe("compact_boundary — the seam nothing else on the wire reports", () => {
    const boundary = (compact_metadata: unknown) => createSdkMapper().map({
      type: "system", subtype: "compact_boundary", session_id: "s", uuid: "u", compact_metadata,
    } as never);

    it("reports the drop with both numbers, so the line has something to compare", () => {
      const out = boundary({ trigger: "auto", pre_tokens: 186_000, post_tokens: 34_000 });
      expect(out.map((e) => e.type)).toEqual(["compacted"]);
      const e = out[0]!;
      expect(e.type === "compacted" && e.payload).toEqual({ trigger: "auto", preTokens: 186_000, postTokens: 34_000 });
    });

    it("keeps a manual compaction distinct from an automatic one", () => {
      // Carried and not rendered today, but the record is the record: a compaction the user asked
      // for and one the harness forced are different events in the session's history.
      const e = boundary({ trigger: "manual", pre_tokens: 100, post_tokens: 10 })[0]!;
      expect(e.type === "compacted" && e.payload.trigger).toBe("manual");
    });

    it("treats an unrecognised trigger as automatic, which is the one the user did not ask for", () => {
      // Fail toward the reading that owes the user an explanation. A future trigger coerced to
      // `manual` would claim they asked for something they did not.
      const e = boundary({ pre_tokens: 100 })[0]!;
      expect(e.type === "compacted" && e.payload.trigger).toBe("auto");
    });

    it("omits the after-figure a build did not report rather than inventing a zero", () => {
      // The mutant: `post_tokens ?? 0`, which would draw "186k → 0" and claim the window was emptied.
      const e = boundary({ trigger: "auto", pre_tokens: 186_000 })[0]!;
      expect(e.type === "compacted" && "postTokens" in e.payload).toBe(false);
      expect(e.type === "compacted" && e.payload.preTokens).toBe(186_000);
    });

  });

  describe("the result's tokens", () => {
    const result = (modelUsage: unknown) => createSdkMapper().map({
      type: "result", subtype: "success", session_id: "s", uuid: "u", is_error: false, num_turns: 4,
      total_cost_usd: 2.5, usage: { input_tokens: 10, output_tokens: 300, cache_read_input_tokens: 9_000 }, modelUsage,
      permission_denials: [], result: "ok",
    } as never).find((e) => e.type === "usage");

    it("counts every model the query used, cache and sub-agents included, as running totals", () => {
      // `usage` is the main loop's turn alone — on a real session it held 3.6M of the 9.4M output
      // tokens, the rest being sub-agents'. `modelUsage` is the SDK's own accounting field.
      const e = result({
        "claude-opus-5-5": { inputTokens: 40, outputTokens: 2_000, cacheReadInputTokens: 900_000, cacheCreationInputTokens: 30_000, costUSD: 2 },
        "claude-haiku-4-5": { inputTokens: 5, outputTokens: 100, cacheReadInputTokens: 10_000, cacheCreationInputTokens: 0, costUSD: 0.5 },
      });
      expect(e?.payload).toMatchObject({ inputTokens: 45, outputTokens: 2_100, cacheReadTokens: 910_000, cacheWriteTokens: 30_000, cumulativeTokens: true, costUsd: 2.5, numTurns: 4 });
    });

    it("falls back to the turn's own usage, unmarked, when there is no modelUsage to read", () => {
      const e = result({});
      expect(e?.payload).toMatchObject({ inputTokens: 10, outputTokens: 300 });
      expect(e?.payload).not.toHaveProperty("cumulativeTokens");
    });
  });

  describe("the result states no context, because it cannot", () => {
    const result = (usage: unknown) => createSdkMapper().map({
      type: "result", subtype: "success", session_id: "s", uuid: "u", is_error: false, num_turns: 3,
      total_cost_usd: 1.5, usage, modelUsage: {}, permission_denials: [], result: "ok",
    } as never).find((e) => e.type === "usage");

    it("never derives one from the result's own usage, however much it looks like the right sum", () => {
      // The mutant is what this code USED to do: `input + cache_read + cache_creation`, which reads
      // exactly like the size of the prompt just sent. It is not. The SDK's per-turn `usage` sums
      // every REQUEST the turn made, so a turn with thirty tool calls counts its cached prompt
      // thirty times — 1.19M against a 1M window, a meter that could only climb and was pinned at
      // 100% on a session nowhere near full. Occupancy comes from `getContextUsage`; see
      // claude-adapter.ts.
      const e = result({ input_tokens: 4_000, output_tokens: 900, cache_read_input_tokens: 1_180_000, cache_creation_input_tokens: 6_000 });
      expect(e?.type === "usage" && "contextTokens" in e.payload).toBe(false);
      expect(e?.type === "usage" && "contextWindow" in e.payload).toBe(false);
      // …and the numbers the result CAN state are untouched.
      expect(e?.type === "usage" && e.payload.inputTokens).toBe(4_000);
      expect(e?.type === "usage" && e.payload.outputTokens).toBe(900);
      expect(e?.type === "usage" && e.payload.costUsd).toBe(1.5);
      expect(e?.type === "usage" && e.payload.numTurns).toBe(3);
    });

    it("reports what fast mode DID, and why it could not, rather than what was asked for", () => {
      const e = createSdkMapper().map({
        type: "result", subtype: "success", session_id: "s", uuid: "u", is_error: false, num_turns: 1,
        total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [],
        fast_mode_state: "off", fast_mode_disabled_reason: "free",
      } as never).find((x) => x.type === "usage");
      expect(e?.type === "usage" && e.payload.fastMode).toBe("off");
      expect(e?.type === "usage" && e.payload.fastModeReason).toBe("free");
    });

    it("carries no reason once it is actually serving", () => {
      const e = createSdkMapper().map({
        type: "result", subtype: "success", session_id: "s", uuid: "u", is_error: false, num_turns: 1,
        total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [],
        fast_mode_state: "on", fast_mode_disabled_reason: "pending",
      } as never).find((x) => x.type === "usage");
      expect(e?.type === "usage" && e.payload.fastMode).toBe("on");
      expect(e?.type === "usage" && "fastModeReason" in e.payload).toBe(false);
    });

    it("leaves the state unstated for a build that does not report it, and for one that reports nonsense", () => {
      // Absent is "this build does not say", which is a different thing from `off` — and coercing an
      // unrecognised string into `off` would report a newer build's new state as a refusal.
      for (const state of [undefined, "turbo"]) {
        const e = createSdkMapper().map({
          type: "result", subtype: "success", session_id: "s", uuid: "u", is_error: false, num_turns: 1,
          total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [],
          ...(state === undefined ? {} : { fast_mode_state: state }),
        } as never).find((x) => x.type === "usage");
        expect(e?.type === "usage" && "fastMode" in e.payload, String(state)).toBe(false);
      }
    });

    it("still reports the turn when the result carried no usage at all", () => {
      const e = result(undefined);
      expect(e?.type === "usage" && e.payload.inputTokens).toBe(0);
      expect(e?.type === "usage" && "contextTokens" in e.payload).toBe(false);
    });
  });

  /**
   * Background sub-agents. The signals are `system` messages, not anything on the assistant or user
   * turns — see `background-task.test.ts`, which drives the whole live capture through this mapper.
   * What is worth pinning HERE is that the system branch still does its original job.
   */
  describe("background sub-agents", () => {

    it("says nothing for a system message it does not recognise", () => {
      expect(createSdkMapper().map({ type: "system", subtype: "hook_started", uuid: "u", session_id: "s" } as never)).toEqual([]);
    });

    it("no longer reads the launch text off a tool result — an ordinary result stays one event", () => {
      // The first attempt at this feature matched "Async agent launched successfully" here. It is
      // prose the harness writes for the model, it never crossed this wire in a live run, and a
      // transcript that merely quotes it must not start a phantom run.
      const userMsg = { type: "user", session_id: "s", parent_tool_use_id: null, uuid: "u",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_9", content: "Async agent launched successfully. agentId: a02" }] } };
      expect(createSdkMapper().map(userMsg as never).map((e) => e.type)).toEqual(["tool_result"]);
    });
  });
  /**
   * The chain cursor — the two uuids a truncating resume needs (`Options.resumeSessionAt` and
   * `Options.resumeDropsTurn`). Everything here is about which frames count as CHAIN entries, because a
   * fork point naming a frame that is not one is a position the resume cannot find.
   */
  describe("chain cursor", () => {
    type Block = Record<string, unknown>;
    /** The shared `asst` helper above pins one uuid for every message; a cursor test has to be able to
     *  tell two chain entries apart, so this one names its own. */
    const assistant = (uuid: string, content: Block[], parent: string | null = null) =>
      ({ type: "assistant", session_id: "s", parent_tool_use_id: parent, uuid, message: { id: "msg_1", type: "message", role: "assistant", model: "m", content, stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } });
    const user = (uuid: string, content: string | Block[], extra: Record<string, unknown> = {}) =>
      ({ type: "user", session_id: "s", parent_tool_use_id: null, uuid, message: { role: "user", content }, ...extra });
    const done = (uuid = "res") =>
      ({ type: "result", subtype: "success", session_id: "s", uuid, is_error: false, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });

    it("reports nothing until a turn has settled", () => {
      const m = createSdkMapper();
      m.map(user("p1", "go") as never);
      m.map(assistant("a1", [{ type: "text", text: "ok" }]) as never);
      // Mid-turn the answer is not merely incomplete, it is about a turn that has not happened.
      expect(m.chain()).toEqual({ promptUuid: null, endUuid: null });
    });

    it("forks at the tool_result carrier when that is the turn's last entry, not at the last assistant uuid", () => {
      /* The named mutant: tracking only `assistant` frames. The SDK's own guidance is to fork at the
         kept turn's LAST entry whatever it is — an end-turn tool session finishes on a tool_result
         carrier with no trailing assistant message, and a fork at the assistant uuid leaves that
         carrier in the discarded range, which the validator deliberately refuses. */
      const m = createSdkMapper();
      m.map(user("p1", "go") as never);
      m.map(assistant("a1", [{ type: "tool_use", id: "t1", name: "Read", input: {} }]) as never);
      m.map(user("r1", [{ type: "tool_result", tool_use_id: "t1", content: "file" }]) as never);
      m.map(done() as never);
      expect(m.chain()).toEqual({ promptUuid: "p1", endUuid: "r1" });
    });

    it("does not mistake a tool_result carrier for the turn's prompt", () => {
      // A tool_result rides on a user-role entry too. Naming one as `dropsTurn` would declare the
      // wrong turn, which the CLI answers with a refusal — a permanently unusable cursor.
      const m = createSdkMapper();
      m.map(user("r1", [{ type: "tool_result", tool_use_id: "t1", content: "x" }]) as never);
      m.map(done() as never);
      expect(m.chain()).toEqual({ promptUuid: null, endUuid: "r1" });
    });

    it("keeps the FIRST prompt of a turn, so a message absorbed mid-turn makes the guard fire", () => {
      /* Not an arbitrary tie-break. A second prompt inside one turn is exactly the case
         `resumeDropsTurn` exists to refuse: declaring the first means the absorbed message falls in the
         discarded range and the CLI says no, which is the outcome that protects it. Declaring the
         second would name a turn the fork point does not sit in front of. */
      const m = createSdkMapper();
      m.map(user("p1", "go") as never);
      m.map(user("p2", "and also this") as never);
      m.map(assistant("a1", [{ type: "text", text: "ok" }]) as never);
      m.map(done() as never);
      expect(m.chain().promptUuid).toBe("p1");
    });

    it("ignores frames that are not chain entries: system, stream events and subagent output", () => {
      const m = createSdkMapper();
      m.map(user("p1", "go") as never);
      m.map({ type: "system", subtype: "init", session_id: "s", model: "m", tools: [], cwd: "/w", uuid: "sys" } as never);
      m.map({ type: "stream_event", session_id: "s", parent_tool_use_id: null, uuid: "stream", event: { type: "message_start", message: { id: "msg_1", content: [] } } } as never);
      m.map(assistant("sub-a", [{ type: "text", text: "inner" }], "toolu_parent") as never);
      m.map({ ...user("sub-r", [{ type: "tool_result", tool_use_id: "t9", content: "x" }]), parent_tool_use_id: "toolu_parent" } as never);
      m.map(assistant("a1", [{ type: "text", text: "ok" }]) as never);
      m.map(done() as never);
      expect(m.chain()).toEqual({ promptUuid: "p1", endUuid: "a1" });
    });

    it("freezes each turn's cursor at its result and starts the next one empty", () => {
      /* The consumer reads on the SETTLE, which the adapter emits after mapping `result`. Without the
         freeze the slots would either be cleared (nulls for a turn that really had a cursor) or still
         live (the next turn's prompt paired with the last turn's end). */
      const m = createSdkMapper();
      m.map(user("p1", "one") as never);
      m.map(assistant("a1", [{ type: "text", text: "a" }]) as never);
      m.map(done("res1") as never);
      const first = m.chain();
      expect(first).toEqual({ promptUuid: "p1", endUuid: "a1" });
      m.map(user("p2", "two") as never);
      expect(m.chain()).toEqual(first); // the next turn's prompt has not overwritten the settled pair
      m.map(assistant("a2", [{ type: "text", text: "b" }]) as never);
      m.map(done("res2") as never);
      expect(m.chain()).toEqual({ promptUuid: "p2", endUuid: "a2" });
    });

    it("skips a transcript-only append as a prompt: it starts no turn", () => {
      // `shouldQuery: false` entries persist as bare user entries and query nothing. Declaring one as
      // the dropped turn would name a turn that does not exist — but it IS a chain entry, so it can
      // still be the fork point.
      const m = createSdkMapper();
      m.map(user("append", "noted", { shouldQuery: false }) as never);
      m.map(done() as never);
      expect(m.chain()).toEqual({ promptUuid: null, endUuid: "append" });
    });
  });
});

describe("an edit's patch", () => {
  const result = (tool_use_result: unknown, is_error = false) => createSdkMapper().map({
    type: "user", uuid: "u1", parent_tool_use_id: null, tool_use_result,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "updated", is_error }] },
  } as never).find((e) => e.type === "tool_result")!.payload;
  const edit = { filePath: "/w/a.ts", structuredPatch: [{ oldStart: 24, oldLines: 2, newStart: 24, newLines: 2, lines: [" keep", "-old", "+new"] }] };

  it("carries the file's own line numbers as a unified diff", () => {
    expect(result(edit)).toMatchObject({ patch: "--- /w/a.ts\n+++ /w/a.ts\n@@ -24,2 +24,2 @@\n keep\n-old\n+new" });
  });

  it("carries none for a failed call, a new file or any other tool's result", () => {
    for (const payload of [result(edit, true), result({ filePath: "/w/a.ts", structuredPatch: [] }), result({ stdout: "x" }), result(undefined)])
      expect(payload).not.toHaveProperty("patch");
  });
});

describe("a tool call's start (#1307)", () => {
  const ARRIVED = 1_700_000_000_000;
  afterEach(() => vi.useRealTimers());
  const startOf = (timestamp?: string) => {
    vi.useFakeTimers({ now: ARRIVED });
    const out = createSdkMapper().map({ ...asst([{ type: "tool_use", id: "t1", name: "Bash", input: { command: "node shoot.mjs" } }]), timestamp } as never);
    return out.find((e) => e.type === "tool_call")!.ts;
  };

  it("is the CLI's own time for the message when the event arrives late, not the arrival", () => {
    expect(startOf(new Date(ARRIVED - 50).toISOString())).toBe(ARRIVED - 50);
    expect(startOf(new Date(ARRIVED - 999).toISOString())).toBe(ARRIVED - 999);
  });

  it("is the arrival when the message has no time, a bad one, one after the arrival or one a second or more before it", () => {
    for (const timestamp of [undefined, "soon", new Date(ARRIVED + 5).toISOString(), new Date(ARRIVED - 1_000).toISOString()])
      expect(startOf(timestamp)).toBe(ARRIVED);
  });
});
