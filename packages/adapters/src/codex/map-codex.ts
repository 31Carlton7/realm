import { sessionEvent, windowLabelForMinutes, type SessionEvent, type SessionEventPayload } from "@realm/contracts";
import { basename } from "node:path";
import { obj, str, type Bag } from "../bag";

const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** Item types Realm renders as a tool card, and the tool name it shows. */
function toolNameFor(item: Bag): string | null {
  switch (str(item.type)) {
    case "commandExecution": return "exec_command";
    case "fileChange": return "apply_patch";
    case "mcpToolCall": return `${str(item.server) || "mcp"}.${str(item.tool) || "tool"}`;
    // Claude's name, so the card, its summary and its icon are the ones a Claude search already has.
    case "webSearch": return "WebSearch";
    case "dynamicToolCall": case "collabAgentToolCall": return str(item.type);
    default: return null;
  }
}

const FILE_CHANGE_VERBS: Record<string, string> = { add: "Create", delete: "Delete" };

/** A file-change approval's title from the files it touches: "Edit a.ts", "Create b.md", "Move a.ts to
 *  b.ts", "Change 3 files". A move writes one file and removes another, so it counts as two. */
export function fileChangeTitle(changes: unknown): string | null {
  const list = Array.isArray(changes) ? changes.map(obj) : [];
  const moves = list.filter((change) => str(obj(change.kind).move_path)).length;
  if (list.length > 1) return `Change ${list.length + moves} files`;
  const path = str(list[0]?.path);
  if (!path) return null;
  const kind = obj(list[0]!.kind);
  const to = str(kind.move_path);
  if (to) return `Move ${basename(path)} to ${basename(to)}`;
  return `${FILE_CHANGE_VERBS[str(kind.type)] ?? "Edit"} ${basename(path)}`;
}

function toolInputFor(item: Bag): Record<string, unknown> {
  switch (str(item.type)) {
    case "commandExecution": return { command: str(item.command), cwd: str(item.cwd) };
    case "fileChange": return { changes: item.changes ?? [] };
    case "mcpToolCall": return obj(item.arguments);
    case "webSearch": return webSearchInput(item);
    default: { const { id: _id, type: _type, ...rest } = item; return rest; }
  }
}

function toolOutputFor(item: Bag): string {
  switch (str(item.type)) {
    case "commandExecution": {
      const out = str(item.aggregatedOutput);
      const code = item.exitCode;
      return typeof code === "number" && code !== 0 ? `${out}\n[exit ${code}]`.trim() : out;
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? (item.changes as Bag[]) : [];
      return changes.map((c) => `${str(obj(c.kind).type) || "change"} ${str(c.path)}\n${str(c.diff)}`.trimEnd()).join("\n\n");
    }
    case "mcpToolCall": {
      // 0.154 sends `error` as `{message}` (captured live: `{message: "user rejected MCP tool call"}`);
      // a bare string is what earlier builds sent.
      const err = str(item.error) || str(obj(item.error).message);
      if (err) return err;
      return typeof item.result === "string" ? item.result : JSON.stringify(item.result ?? null);
    }
    case "webSearch": return webSearchOutput(item);
    default: return JSON.stringify(item);
  }
}

/** What a `webSearch` item looked for, as Claude's WebSearch/WebFetch input names it: the query, or
 *  the page it opened or searched in. Codex starts the item with an empty query and no action and
 *  fills both in on completion, which is why the call is named again then. */
function webSearchInput(item: Bag): Record<string, unknown> {
  const action = obj(item.action);
  const url = str(action.url);
  const pattern = str(action.pattern);
  const queries = Array.isArray(action.queries) ? (action.queries as unknown[]).map(str).filter(Boolean) : [];
  const query = str(action.query) || str(item.query) || queries[0] || "";
  if (url) return { url, ...(pattern ? { prompt: `Find "${pattern}"` } : {}) };
  return query ? { query } : {};
}

/** The results as text — title, address and snippet per hit — rather than the item's JSON. */
function webSearchOutput(item: Bag): string {
  const results = Array.isArray(item.results) ? (item.results as unknown[]).map(obj) : [];
  const hits = results
    .map((r) => [str(r.title), str(r.url), str(r.snippet)].filter(Boolean).join("\n"))
    .filter(Boolean);
  return hits.length ? hits.join("\n\n") : "No results";
}

/** Whether a finished tool item failed. Most items carry a `status`; `webSearch` has none at all
 *  (`WebSearchItem` is `{id, query, action, results}`), and a search that reaches `item/completed`
 *  has finished — one cut short never completes and is closed as interrupted on `turn/completed`. */
function itemFailed(item: Bag): boolean {
  if (str(item.type) === "webSearch") return false;
  return str(item.status) !== "completed";
}

/** Codex's built-in image tool: the v2 `imageGeneration` ThreadItem, or the `Extension` form its own
 *  rollouts record (`kind: "image_gen.generation"`). Both carry `savedPath`, `revisedPrompt` and
 *  `result` — the picture itself as 1–1.5 MB of base64, which must never reach the session's log. */
const isImageGeneration = (item: Bag): boolean =>
  str(item.type) === "imageGeneration" || (str(item.type) === "Extension" && str(item.kind) === "image_gen.generation");

/** The generation as a call, built field by field so `result` is never carried. Before it finishes
 *  the item has no path, and the call is only what is being drawn; the call at completion names the
 *  same item again with its path, which is what the Library indexes and the transcript then shows. */
function imageGenerationCall(id: string, item: Bag): SessionEvent {
  const path = str(item.savedPath);
  const prompt = str(item.revisedPrompt);
  return sessionEvent("tool_call", { toolUseId: id, name: "image_generation", input: { ...(path ? { path } : {}), ...(prompt ? { prompt } : {}) }, parentToolUseId: null });
}

/** The tool_call and tool_result for a finished generation. */
function imageGenerationEvents(id: string, item: Bag): SessionEvent[] {
  const path = str(item.savedPath);
  const failure = str(item.failure);
  return [
    imageGenerationCall(id, item),
    sessionEvent("tool_result", {
      toolUseId: id,
      content: path ? `Saved ${path}` : failure || "image generation failed",
      isError: str(item.status) !== "completed" || !path,
    }),
  ];
}

/** Realm's plan-step status from Codex's `TurnPlanStepStatus` — `"pending" | "inProgress" |
 *  "completed"` (`codex app-server generate-ts`, codex 0.146.0). Anything else reads as `pending`:
 *  a status Realm does not recognise must never render as work already done. */
const planStatus = (v: unknown): "pending" | "in_progress" | "completed" =>
  v === "completed" ? "completed" : v === "inProgress" ? "in_progress" : "pending";

/** `turn/plan/updated`'s `plan: TurnPlanStep[]`, each `{step, status}`. Steps with no text are
 *  dropped rather than rendered as blank rows; an empty result means there is no plan to show. */
function planSteps(raw: unknown): { text: string; status: "pending" | "in_progress" | "completed" }[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => ({ text: str(obj(e).step), status: planStatus(obj(e).status) })).filter((e) => e.text !== "");
}

/**
 * Pure, stateful mapper from `codex app-server` notifications to Realm SessionEvents.
 *
 * - Codex's `userMessage` item is dropped: SessionService already emits `user_message` on send.
 * - Reasoning is emitted once, on `item/completed`, because Realm's `thinking` event has no delta variant.
 * - Open tool items are force-closed on `turn/completed`; an interrupt never sends their `item/completed`.
 * - Open message/reasoning runs are flushed to their persisted event there too, for the same reason: an
 *   interrupt stops in-flight items dead, and `assistant_delta` is ephemeral.
 * - Advisory notifications return `[]` — the adapter logs them instead of putting them in the transcript.
 */
export function createCodexMapper() {
  /** itemIds of tool items still awaiting item/completed. */
  const openTools = new Set<string>();
  /** Delta text accumulated for message and reasoning items still awaiting item/completed. */
  const openText = new Map<string, string>();
  const openThought = new Map<string, string>();
  /** Delta text accumulated for `plan` items still awaiting item/completed — see flushOpenRuns. */
  const openPlan = new Map<string, string>();
  let numTurns = 0;
  /** Between `turn/started` and `turn/completed`. Codex reports the thread idle just BEFORE the turn
   *  completes, so that idle is left to `turn/completed`, the one that knows whether it was interrupted. */
  let turnOpen = false;
  /** The thread's service tier as Codex last reported it — `undefined` until it has said anything,
   *  which is the honest reading of "not stated" rather than "off". Codex writes the tier a
   *  `turn/start` asked for back onto the thread and announces it before the turn begins, so this is
   *  what the harness DID, not what the session asked for. */
  let serviceTier: string | null | undefined;

  /**
   * Persists whatever a message or reasoning item streamed before it stopped.
   *
   * `assistant_delta` is ephemeral — not in PERSISTED_EVENT_TYPES — and the persisted `assistant_text` only
   * ever comes from `item/completed`, which an interrupt never sends (protocol reference §8). Without this the
   * streamed answer is visible live and gone after a reload.
   */
  const flushOpenRuns = (): SessionEvent[] => {
    const out: SessionEvent[] = [];
    for (const [id, text] of openText) if (text) out.push(sessionEvent("assistant_text", { messageId: id, text }));
    for (const [id, text] of openThought) if (text) out.push(sessionEvent("thinking", { messageId: id, text }));
    // The plan an interrupt cut short. `item/plan/delta` is flagged EXPERIMENTAL and its own doc
    // comment says clients must not assume concatenated deltas match the completed item — but an
    // item that never completes has no completed content to differ from, and the concatenation is
    // the only record there will be. That is why these deltas are never emitted live.
    for (const [id, text] of openPlan) if (text) out.push(sessionEvent("plan", { planId: id, text }));
    openText.clear();
    openThought.clear();
    openPlan.clear();
    return out;
  };

  return {
    map(method: string, rawParams: unknown): SessionEvent[] {
      const p = obj(rawParams);
      const out: SessionEvent[] = [];

      switch (method) {
        case "item/started": {
          const item = obj(p.item);
          const id = str(item.id);
          const type = str(item.type);
          // No Realm event of their own, but the run has to be open before its first delta can be kept.
          if (type === "agentMessage") { openText.set(id, ""); return out; }
          if (type === "reasoning") { openThought.set(id, ""); return out; }
          if (type === "plan") { openPlan.set(id, ""); return out; }
          // Drawn as it starts, so the generating canvas is up for the minute a picture takes; open
          // until it completes, so an interrupt closes it like any other call.
          if (isImageGeneration(item)) { openTools.add(id); out.push(imageGenerationCall(id, item)); return out; }
          const name = toolNameFor(item);
          if (name) { openTools.add(id); out.push(sessionEvent("tool_call", { toolUseId: id, name, input: toolInputFor(item), parentToolUseId: null })); }
          return out; // userMessage starts carry no Realm event
        }

        case "item/completed": {
          const item = obj(p.item);
          const id = str(item.id);
          const type = str(item.type);
          // Clearing the run is what keeps the flush from persisting a normal message a second time.
          if (type === "agentMessage") { openText.delete(id); out.push(sessionEvent("assistant_text", { messageId: id, text: str(item.text) })); return out; }
          // The `plan` ThreadItem is `{id, text}` — prose, not the step list `turn/plan/updated`
          // carries. Both are plans and neither is derived from the other, so each gets its own card.
          if (type === "plan") {
            openPlan.delete(id);
            const text = str(item.text);
            if (text) out.push(sessionEvent("plan", { planId: id, text }));
            return out;
          }
          if (type === "reasoning") {
            openThought.delete(id);
            const summary = Array.isArray(item.summary) ? (item.summary as unknown[]).map(str) : [];
            const content = Array.isArray(item.content) ? (item.content as unknown[]).map(str) : [];
            const text = [...summary, ...content].filter(Boolean).join("\n\n");
            if (text) out.push(sessionEvent("thinking", { messageId: id, text }));
            return out;
          }
          if (isImageGeneration(item)) { openTools.delete(id); return imageGenerationEvents(id, item); }
          if (openTools.has(id)) {
            openTools.delete(id);
            if (type === "webSearch") out.push(sessionEvent("tool_call", { toolUseId: id, name: "WebSearch", input: webSearchInput(item), parentToolUseId: null }));
            out.push(sessionEvent("tool_result", { toolUseId: id, content: toolOutputFor(item), isError: itemFailed(item) }));
          }
          return out;
        }

        case "item/agentMessage/delta": {
          const id = str(p.itemId);
          const delta = str(p.delta);
          openText.set(id, (openText.get(id) ?? "") + delta);
          return [sessionEvent("assistant_delta", { messageId: id, delta })];
        }

        case "item/reasoning/summaryTextDelta":
        case "item/reasoning/textDelta": {
          // Accumulated but never emitted: Realm's `thinking` event has no streaming variant, so these only
          // exist so an interrupted reasoning item still has something to persist.
          const id = str(p.itemId);
          openThought.set(id, (openThought.get(id) ?? "") + str(p.delta));
          return [];
        }

        case "item/plan/delta": {
          // Accumulated, never emitted: see flushOpenRuns for why the completed item is the truth.
          const id = str(p.itemId);
          openPlan.set(id, (openPlan.get(id) ?? "") + str(p.delta));
          return [];
        }

        case "turn/plan/updated": {
          // Keyed on the TURN, not the notification: Codex re-sends the whole plan every time a step
          // moves, so a revision has to replace the card already drawn. `plan:` keeps that id out of
          // the item-id space the prose plans above use.
          const steps = planSteps(p.plan);
          return steps.length ? [sessionEvent("plan", { planId: `plan:${str(p.turnId)}`, steps })] : [];
        }

        case "item/commandExecution/outputDelta":
          // Streamed stdout. Realm has no partial-tool-result event in v1; the full output arrives on item/completed.
          return [];

        case "turn/started":
          numTurns += 1;
          turnOpen = true;
          return [];

        case "turn/completed": {
          const turn = obj(p.turn);
          const status = str(turn.status);
          turnOpen = false;
          // An item still open here never got its own item/completed (an interrupt skips it entirely) — that
          // goes for the turn's message and reasoning runs as much as for its tool calls.
          out.push(...flushOpenRuns());
          for (const id of openTools) out.push(sessionEvent("tool_result", { toolUseId: id, content: status === "interrupted" ? "interrupted" : `turn ended without a result (${status})`, isError: true }));
          openTools.clear();
          if (status === "failed") out.push(sessionEvent("error", { message: str(obj(turn.error).message) || "turn failed" }));
          out.push(sessionEvent("status", { status: "idle", ...(status === "interrupted" ? { interrupted: true } : {}) }));
          return out;
        }

        case "thread/status/changed": {
          const t = str(obj(p.status).type);
          if (t === "active") return [sessionEvent("status", { status: "running" })];
          if (t === "idle") return turnOpen ? [] : [sessionEvent("status", { status: "idle" })];
          if (t === "systemError") return [sessionEvent("status", { status: "error" })];
          return [];
        }

        case "thread/tokenUsage/updated": {
          const usage = obj(p.tokenUsage);
          const total = obj(usage.total);
          // What the window is CARRYING, as against what the thread has SPENT. `last` is the most
          // recent request, so its prompt is every message, tool result and instruction the model
          // still had in front of it — the one figure here that falls when Codex drops history.
          // `total` beside it is thread-cumulative and passes the window on any long thread while
          // saying nothing about how full it is. Codex's `inputTokens` already counts the cached
          // part (the protocol capture's 120 includes its own 20 cached), so nothing is added to it.
          const resident = num(obj(usage.last).inputTokens);
          const window = num(usage.modelContextWindow);
          // The cache split rides along: Codex's `inputTokens` INCLUDES the cached part, and a long
          // thread is nearly all cache, so an estimate that cannot see it prices the whole prompt at
          // the uncached rate — roughly eight times what a 98%-cached session costs.
          return [sessionEvent("usage", { costUsd: 0, inputTokens: num(total.inputTokens), outputTokens: num(total.outputTokens), numTurns,
            cacheReadTokens: num(total.cachedInputTokens), cacheWriteTokens: num(total.cacheWriteInputTokens),
            ...(resident > 0 && window > 0 ? { contextTokens: resident, contextWindow: window } : {}),
            // The fifth fact off the same sample, the way Claude's result carries `fast_mode_state`:
            // present only once Codex has named a tier at all. Codex has no reason codes — a tier it
            // will not serve is refused at `turn/start`, which is already an error in the transcript.
            ...(serviceTier === undefined ? {} : { fastMode: serviceTier === "priority" ? "on" as const : "off" as const }) })];
        }

        /** The account's plan quota, captured live from codex-cli 0.154.0 — `codexRateLimitsReading`. */
        case "account/rateLimits/updated": {
          const reading = codexRateLimitsReading(obj(p.rateLimits));
          return reading ? [sessionEvent("rate_limit", reading)] : [];
        }

        case "thread/settings/updated": {
          const settings = obj(p.threadSettings);
          if ("serviceTier" in settings) serviceTier = str(settings.serviceTier) || null;
          return [];
        }

        case "error": {
          const message = str(obj(p.error).message) || "agent error";
          return [sessionEvent("error", { message: p.willRetry === true ? `${message} (retrying)` : message })];
        }

        default:
          return []; // advisory + firehose notifications; the adapter logs them
      }
    },

    /** Close anything still open — used when the process dies mid-turn or the session is disposed. */
    closeOpenTools(reason: string): SessionEvent[] {
      const out = flushOpenRuns();
      for (const id of openTools) out.push(sessionEvent("tool_result", { toolUseId: id, content: reason, isError: true }));
      openTools.clear();
      return out;
    },
  };
}

/**
 * One Codex rate-limit snapshot as a `rate_limit` reading, or null for a snapshot about some other
 * allowance. Shared by the app-server notification and the rollout files Codex writes to disk, which
 * carry the same snapshot — see docs/dev/codex-app-server-protocol.md §3 for the verbatim payload.
 *
 * Three things about the real shape that the code has to respect:
 *
 *  - `resetsAt` is epoch SECONDS here, where Claude's stream reports milliseconds. Multiplied
 *    once, at the edge, so everything above this line holds one unit.
 *  - `primary` / `secondary` are POSITIONS, not durations. The duration lives beside them in
 *    `windowDurationMins` (300 and 10080 as measured), so the label is read off that — which
 *    is what makes Codex's two windows line up with the 5-hour and weekly ones Claude names.
 *  - `planType` was the literal string `"unknown"` on a live ChatGPT account, not a tier. It
 *    is only carried through when it says something, so the card reads "plan not reported"
 *    rather than "Codex Unknown".
 *
 * `rateLimitReachedType` is the only status Codex offers, and it reports a limit ALREADY hit.
 * There is no approaching-the-limit signal on this wire, so `alert` never becomes
 * "approaching" for Codex — see PLAN_LIMIT_REPORTING's `warns: false`.
 */
export function codexRateLimitsReading(limits: Record<string, unknown>): SessionEventPayload<"rate_limit"> | null {
  // A snapshot for a model-specific allowance (`limitId` other than "codex" — a Spark bucket,
  // say) describes a different quota with the SAME `primary`/`secondary` keys. Folded in by
  // id it overwrote the account's own 5-hour and weekly bars with a model nobody was using.
  // Older builds send no `limitId`; their one snapshot is the account's.
  const limitId = str(limits.limitId);
  if (limitId && limitId !== "codex") return null;
  const planType = str(limits.planType);
  const windows = (["primary", "secondary"] as const).flatMap((slot) => {
    const w = obj(limits[slot]);
    if (typeof w.usedPercent !== "number") return [];
    // The duration is beside the window on every build measured. Without it, paid plans have
    // the 5-hour and weekly pair, and Free and Go a single monthly allowance in `primary`.
    const mins = num(w.windowDurationMins)
      || (slot === "secondary" ? 10080 : planType === "free" || planType === "go" ? 43200 : 300);
    return [{
      id: slot,
      label: windowLabelForMinutes(mins),
      utilization: w.usedPercent,
      resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
    }];
  });
  const reached = str(limits.rateLimitReachedType) || null;
  return {
    subscriptionType: planType && planType !== "unknown" ? planType : null,
    organization: null,
    windows,
    alert: reached ? "exceeded" : "none",
    // The slot Codex names, when it names one, so the row it belongs to is the row that tones.
    alertWindow: reached === "primary" || reached === "secondary" ? reached : null,
    unavailable: null,
    detail: reached,
  };
}
