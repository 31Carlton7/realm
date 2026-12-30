import { sessionEvent, type SessionEvent } from "@realm/contracts";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { backgroundTaskFrom } from "./background-task";
import type { SaveToolImage } from "../types";

type Block = { type: string; [k: string]: unknown };

/**
 * Claude's plan, which arrives as an ordinary `ExitPlanMode` tool call.
 *
 * The markdown is `input.plan` — verified against real SDK transcripts on disk, whose tool_use input
 * is `{plan, planFilePath}`; the generated `ExitPlanModeInput` types only the deprecated
 * `allowedPrompts` and leaves the rest to its index signature, so the schema cannot be read for it.
 * Null when there is no plan string, and the call then maps as the plain tool call it is: a plan card
 * with no plan in it would be worse than the generic one.
 *
 * The `canUseTool` permission this same call raises is deliberately untouched. Approving it is how
 * the session leaves Plan, so it stays on the permission channel and keeps its decision.
 */
function exitPlanText(name: string, input: Record<string, unknown>): string | null {
  if (name !== "ExitPlanMode") return null;
  const plan = input["plan"];
  return typeof plan === "string" && plan.trim() ? plan : null;
}

/**
 * Pure, stateful mapper from SDK messages to normalized SessionEvents.
 * - Streaming deltas share a message id with the final `assistant` message: `message_start` sets the id and
 *   `message_stop` retires it, keyed by `parent_tool_use_id` so concurrent subagent streams don't clobber the
 *   top-level one. Retiring on an interim `assistant` notification instead (one can arrive per completed content
 *   block — e.g. after `thinking`, before the trailing `text` block even starts) would drop the id mid-stream and
 *   splinter every remaining delta onto its own id.
 * - v1 drops assistant text/thinking/delta events from subagents (`parent_tool_use_id != null`); their output reaches
 *   the transcript via the Task tool's `tool_result`. Subagent `tool_call`/`tool_result` events are kept (with
 *   `parentToolUseId`) so the UI can nest them.
 * - `assistant_text` is de-duplicated per (messageId, text) because the SDK can re-emit the same assistant message;
 *   the dedupe set is cleared on `result`.
 */
/** The three states the SDK documents. Anything else is a build newer than this one, and an
 *  unrecognised string is safer left unstated than coerced into `off`. */
const FAST_STATES = new Set(["off", "cooldown", "on"]);

/**
 * Where the provider's own CHAIN stood at the end of one turn — the two uuids a truncating resume
 * needs, reported together because they are only meaningful together.
 *
 * - `promptUuid` — the chain entry for the message that STARTED the turn. `Options.resumeDropsTurn`
 *   declares it when a resume means to discard this turn.
 * - `endUuid` — the turn's LAST chain entry, which is what `Options.resumeSessionAt` wants of the turn
 *   being KEPT. Deliberately not "the last assistant message": the SDK's own guidance is to fork at the
 *   kept turn's last entry whatever it is, because an end-turn tool session finishes on a tool_result
 *   carrier (then a `structured_output` attachment), and an interrupted turn finishes on the completed
 *   tool_result in its tail — forking at the last assistant uuid in either case leaves kept-turn payload
 *   in the discarded range, which the CLI's validator deliberately refuses.
 *
 * Either may be null: a turn whose prompt the CLI never echoed, or one that produced no chain entry at
 * all, leaves the cursor incomplete, and an incomplete cursor is stored as no cursor.
 */
export type ChainCursor = { promptUuid: string | null; endUuid: string | null };

/** Claude Code's own account of a file edit (`structuredPatch` on an Edit or Write's result) as a
 *  unified diff. The call's input holds only the two fragments; this knows which lines they are. */
function editPatch(result: unknown): string | null {
  const { filePath, structuredPatch } = (result ?? {}) as { filePath?: unknown; structuredPatch?: unknown };
  if (typeof filePath !== "string" || !Array.isArray(structuredPatch) || structuredPatch.length === 0) return null;
  const hunks = structuredPatch as { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[];
  return [`--- ${filePath}`, `+++ ${filePath}`,
    ...hunks.flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines])].join("\n");
}

/** How far before its arrival an assistant message's own `timestamp` is still taken as when its tools began. */
const TOOL_START_WINDOW_MS = 1_000;

/**
 * When a tool call began. The CLI starts the tool as soon as it has sent the call, and Realm only gets
 * the event once its own event loop is free, so the arrival can come well after a file the tool saved
 * (#1307). The CLI's `timestamp` on the message is when the block finished, before the tool ran: it is
 * the start when it is a valid time no later than the arrival and less than TOOL_START_WINDOW_MS before
 * it. A clock on another host that runs behind can only stretch the call's span, which makes a tie (a
 * picture on no card) rather than a wrong owner.
 */
function toolStart(timestamp: string | undefined, now = Date.now()): number {
  const sent = timestamp === undefined ? NaN : Date.parse(timestamp);
  return sent <= now && now - sent < TOOL_START_WINDOW_MS ? sent : now;
}

/** Whether a top-level `user` frame is the turn's PROMPT rather than a tool-result carrier.
 *
 *  A tool_result carrier is a user-role chain entry too, and confusing one for the prompt would declare
 *  the wrong turn to `resumeDropsTurn` — a mis-declaration the CLI answers with a refusal, so the cost
 *  of getting this wrong is a permanently unusable cursor rather than a silent bad fork. `shouldQuery:
 *  false` appends are excluded for the same reason they are called out in the SDK's fork-point
 *  guidance: they persist as bare user entries and start no turn. */
function isPromptEntry(msg: { message?: unknown; isSynthetic?: boolean; shouldQuery?: boolean }): boolean {
  if (msg.isSynthetic === true || msg.shouldQuery === false) return false;
  const content = (msg.message as { content?: unknown } | undefined)?.content;
  if (typeof content === "string") return true;
  if (!Array.isArray(content)) return false;
  return !content.some((b) => (b as Block)?.type === "tool_result");
}

/**
 * `resumed` says this session asked the SDK to continue an earlier conversation, so the `init` event
 * can report what came of it. The claim is deliberately narrow — the SDK forks to a NEW session id on
 * resume rather than continuing the old one, so "the request was accepted" is the strongest thing
 * that is true, and it is what `resumeOutcome: "continued"` means here.
 */
export function createSdkMapper(opts: { resumed?: boolean; saveToolImage?: SaveToolImage } = {}) {
  const streamMsgIds = new Map<string | null, string>(); // parent_tool_use_id -> current streaming message id
  const emittedText = new Set<string>();
  /**
   * The chain cursor, in three slots rather than two.
   *
   * `running` accumulates while a turn is in flight; `settled` is frozen from it by the `result` that
   * ends the turn and is what `chain()` reports. The freeze is what makes the reading safe to take
   * after the turn: the consumer asks on the SETTLE, which is emitted after `result` is mapped, and a
   * pair of live slots would by then already be empty or (worse) filling with the next turn.
   *
   * `running.promptUuid` keeps the FIRST prompt of the turn. A second one is a message the session
   * absorbed mid-turn, and that is exactly the case `resumeDropsTurn` exists to refuse — so naming the
   * first is both the truthful answer and the one that makes the guard fire instead of silently
   * dropping somebody's queued message.
   */
  let running: ChainCursor = { promptUuid: null, endUuid: null };
  let settled: ChainCursor = { promptUuid: null, endUuid: null };
  /** Every top-level chain entry, and nothing else. `system`/`stream_event`/control frames carry uuids
   *  too, and none of them is an entry in the conversation's chain — a fork point naming one would be a
   *  position the resume cannot find. Subagent frames (`parent_tool_use_id` set) are excluded as well:
   *  they belong to a sidechain, and a turn's last MAIN-chain entry always follows them. */
  const trackChainEntry = (msg: SDKMessage) => {
    if (msg.type !== "assistant" && msg.type !== "user") return;
    const m = msg as { parent_tool_use_id?: string | null; uuid?: string };
    if (m.parent_tool_use_id != null || typeof m.uuid !== "string" || m.uuid === "") return;
    running.endUuid = m.uuid;
    if (msg.type === "user" && running.promptUuid === null && isPromptEntry(msg as never)) running.promptUuid = m.uuid;
  };
  return {
    /** Where the last SETTLED turn left the provider's chain. Both nulls until a turn has completed. */
    chain(): ChainCursor { return { ...settled }; },
    map(msg: SDKMessage): SessionEvent[] {
      trackChainEntry(msg);
      const out: SessionEvent[] = [];
      switch (msg.type) {
        case "system": {
          if (msg.subtype === "init") {
            out.push(sessionEvent("init", {
              providerSessionId: msg.session_id, model: msg.model, tools: msg.tools, cwd: msg.cwd,
              ...(opts.resumed ? { resumeRequested: true, resumeOutcome: "continued" as const } : {}),
            }));
            break;
          }
          // The harness dropped the conversation and kept a summary. Nothing else on the wire says
          // it happened: the transcript keeps every message the model can no longer see, and the
          // context meter simply falls between one turn and the next with no account of why.
          if (msg.subtype === "compact_boundary") {
            const m = (msg as { compact_metadata?: { trigger?: unknown; pre_tokens?: unknown; post_tokens?: unknown } }).compact_metadata;
            const post = typeof m?.post_tokens === "number" ? m.post_tokens : undefined;
            out.push(sessionEvent("compacted", {
              trigger: m?.trigger === "manual" ? "manual" : "auto",
              preTokens: typeof m?.pre_tokens === "number" ? m.pre_tokens : 0,
              ...(post === undefined ? {} : { postTokens: post }),
            }));
            break;
          }
          // The harness's task protocol — how a BACKGROUND sub-agent says it started and stopped.
          // Nothing else on the wire says it: its launching call returns immediately and then the
          // agent works for minutes in silence. See background-task.ts for the whole shape.
          const task = backgroundTaskFrom(msg);
          if (task) out.push(sessionEvent("background_task", task));
          break;
        }
        case "stream_event": {
          const parent = msg.parent_tool_use_id;
          const ev = msg.event as { type: string; index?: number; content_block?: Block; delta?: Block };
          // A message's content can hold several blocks (thinking, then text); the SDK reports each as
          // it completes via an interim `assistant` notification well before `message_stop` — completion
          // of the id's owning stream, not completion of any one block, is what should retire the id.
          if (ev.type === "message_start") streamMsgIds.set(parent, msg.uuid);
          else if (ev.type === "message_stop") streamMsgIds.delete(parent);
          if (parent !== null) break;
          if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
            out.push(sessionEvent("assistant_delta", { messageId: streamMsgIds.get(parent) ?? msg.uuid, delta: String(ev.delta.text) }));
          }
          break;
        }
        case "assistant": {
          const parent = msg.parent_tool_use_id;
          const m = msg.message as unknown as { id: string; content: Block[] };
          const messageId = streamMsgIds.get(parent) ?? m.id;
          const startedAt = toolStart(msg.timestamp);
          for (const b of m.content) {
            if (b.type === "tool_use") {
              const toolUseId = String(b.id), name = String(b.name), input = (b.input as Record<string, unknown>) ?? {};
              const plan = exitPlanText(name, input);
              out.push(plan
                ? sessionEvent("plan", { planId: toolUseId, text: plan })
                : sessionEvent("tool_call", { toolUseId, name, input, parentToolUseId: parent }, startedAt));
            } else if (parent !== null) {
              continue; // subagent prose dropped in v1 (see header comment)
            } else if (b.type === "text") {
              const key = messageId + ":" + String(b.text);
              if (!emittedText.has(key)) { emittedText.add(key); out.push(sessionEvent("assistant_text", { messageId, text: String(b.text) })); }
            } else if (b.type === "thinking" && String(b.thinking ?? "")) {
              out.push(sessionEvent("thinking", { messageId, text: String(b.thinking) }));
            }
          }
          break;
        }
        case "user": {
          const m = msg.message as { content: string | Block[] };
          if (Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result") {
            const c = b.content as string | Block[] | undefined;
            const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x.type === "text" ? String(x.text) : `[${x.type}]`)).join("\n") : "";
            const patch = editPatch((msg as { tool_use_result?: unknown }).tool_use_result);
            const toolUseId = String(b.tool_use_id);
            const images = Array.isArray(c) && opts.saveToolImage ? savedImages(c, toolUseId, opts.saveToolImage) : [];
            out.push(sessionEvent("tool_result", { toolUseId, content: text, isError: Boolean(b.is_error), ...(patch && !b.is_error ? { patch } : {}),
              ...(images.length ? { images } : {}) }));
          }
          break;
        }
        case "result": {
          const r = msg as { subtype: string; is_error: boolean; num_turns: number; total_cost_usd: number; usage?: { input_tokens: number; output_tokens: number }; modelUsage?: Record<string, unknown>; result?: string; errors?: string[]; fast_mode_state?: string; fast_mode_disabled_reason?: string };
          // No context figure here, deliberately. `input_tokens + cache_read + cache_creation` off
          // this result reads like the size of the prompt just sent, and it is not: the SDK's
          // per-turn `usage` sums every REQUEST the turn made, so a turn with thirty tool calls
          // counts its cached prompt thirty times. It reached 1.19M against a 1M window on a session
          // nowhere near full. The occupancy comes from `getContextUsage` instead — see
          // `reportContextUsage` in claude-adapter.ts — which is the harness's own measurement of
          // what is actually resident.
          // What fast mode DID, as against what the session asked for. Carried only when the result
          // said — the field is optional in the SDK's own type, and an absent state means "this build
          // does not report it", which is a different thing from `off`.
          const fast = FAST_STATES.has(String(r.fast_mode_state)) ? (r.fast_mode_state as "off" | "cooldown" | "on") : undefined;
          const reason = fast !== undefined && fast !== "on" && typeof r.fast_mode_disabled_reason === "string"
            ? r.fast_mode_disabled_reason : undefined;
          // Tokens from `modelUsage`, not `usage`. The SDK says it outright: `usage` is "MAIN AGENT LOOP
          // ONLY — excludes Task subagent … and is per-turn in streaming-input sessions", while
          // `modelUsage` covers every model the query called, sub-agents and compaction included, as
          // running totals with the cache counted apart. A session whose sub-agents did two thirds of
          // the work was reporting a third of its tokens, and none of its cache. `cumulativeTokens`
          // tells the usage page which reading this event carries; a result without `modelUsage`
          // falls back to the per-turn figures and says nothing.
          const tokens = modelUsageTotals(r.modelUsage) ?? { inputTokens: r.usage?.input_tokens ?? 0, outputTokens: r.usage?.output_tokens ?? 0 };
          out.push(sessionEvent("usage", { costUsd: r.total_cost_usd, ...tokens, numTurns: r.num_turns,
            ...(fast === undefined ? {} : { fastMode: fast }),
            ...(reason === undefined ? {} : { fastModeReason: reason }) }));
          if (r.subtype !== "success" || r.is_error) out.push(sessionEvent("error", { message: r.errors?.join("\n") || r.result || r.subtype }));
          emittedText.clear();
          streamMsgIds.clear();
          // The turn is over: freeze its chain cursor and start the next one empty. Frozen rather than
          // simply left standing, because the next turn begins writing into `running` the moment its
          // prompt is echoed, and the consumer reads on the SETTLE that follows this message.
          settled = running;
          running = { promptUuid: null, endUuid: null };
          break;
        }
        default: break; // other SDK notices ignored in v1
      }
      return out;
    },
  };
}

/** The pictures among a tool result's blocks, each handed to `save` and kept by the path it answers.
 *  The SDK passes an MCP image block on in the API's shape (`source: { media_type, data }`); the MCP
 *  shape itself (`mimeType`, `data`) is read too, since a result can reach here either way. */
function savedImages(blocks: Block[], toolUseId: string, save: SaveToolImage): { path: string; mime: string }[] {
  const out: { path: string; mime: string }[] = [];
  for (const b of blocks) {
    if (b.type !== "image") continue;
    const source = (b.source ?? b) as { media_type?: unknown; mimeType?: unknown; data?: unknown };
    const mime = String(source.media_type ?? source.mimeType ?? "");
    if (typeof source.data !== "string" || !mime.startsWith("image/")) continue;
    const path = save({ toolUseId, index: out.length, mime, data: source.data });
    if (path) out.push({ path, mime });
  }
  return out;
}

/**
 * The result's `modelUsage`, summed across models, as the `usage` event's token fields — or null when
 * there is nothing to sum, so the caller falls back to the per-turn figures rather than reporting a
 * session that ran as one that used no tokens. Each model's `inputTokens` is uncached input; the two
 * cache counts sit beside it, disjoint, as Anthropic reports them.
 */
export function modelUsageTotals(modelUsage: Record<string, unknown> | undefined) {
  const rows = Object.values(modelUsage ?? {}).filter((v): v is Record<string, unknown> => !!v && typeof v === "object");
  if (rows.length === 0) return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const sum = (k: string) => rows.reduce((a, row) => a + n(row[k]), 0);
  return {
    inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"),
    cacheReadTokens: sum("cacheReadInputTokens"), cacheWriteTokens: sum("cacheCreationInputTokens"),
    cumulativeTokens: true as const,
  };
}
