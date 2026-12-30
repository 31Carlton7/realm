import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { AGENT_META, askCardFromAskUserQuestion, goalTurnLine, loggableAnswers, newId, normalizeAnswers, sessionEvent, type AgentKind, type AgentModel, type AskAnswers, type AskCard, type SessionEvent, type SessionEventPayload } from "@realm/contracts";
import { AsyncQueue } from "../event-queue";
import type { AgentAdapter, AgentHandle, PermissionDecision, ProbeResult, StartOptions, UserMessage } from "../types";
import { gatewayClient } from "./gateway-call";

export type FakeStep =
  /** `paceMs` streams the text a word at a time, this far apart — the way a real agent's deltas
   *  arrive. Without it the whole message lands in one burst, which is all a test needs and too
   *  fast for anything that animates arrival (the prose's fade) to be seen doing it. */
  | { kind: "text"; text: string; paceMs?: number }
  /** A thought, whole, as every real agent's mapper hands one over: `thinking` has no streaming form.
   *  `holdMs` waits that long before the next step, so a check sees the thought before what follows. */
  | { kind: "thinking"; text: string; holdMs?: number }
  /** Say back the message exactly as the adapter was handed it, with the files attached to it — what
   *  a scripted turn whose text matched a trigger needs to show what reached the engine. */
  | { kind: "echo" }
  /** `apply` makes a `Write` or an `Edit` really happen, in the session's working directory: what lets
   *  a scripted turn leave a checkout that checkpoints, diffs and the turn's edit summary can measure.
   *  A failed edit (the text to replace is not there) settles the call as an error, as a real one would.
   *  `asksInFullAccess` makes a `needsPermission` call ask in every mode, as Claude Code does about a
   *  Bash command its parser cannot vouch for. `holdMs` keeps the call running that long before its
   *  result, the way a test suite or a `gh pr checks --watch` does; a stop ends it as interrupted.
   *  `isError` settles the call as a failure with `result` as its text, as a command that exits non-zero does.
   *  `patch` is the diff an edit's result reports, as Claude Code's does.
   *  `toolKind` and `title` make the call and its request look like an ACP agent's: the call states
   *  its kind, and the request carries a title of its own rather than "Allow <name>?". `reason` is the
   *  request's reason, and `writeRoot` its folder to write to, as Codex's approvals carry them. */
  | { kind: "tool"; name: string; input: Record<string, unknown>; needsPermission?: boolean; asksInFullAccess?: boolean; result: string; apply?: boolean; holdMs?: number; isError?: boolean; patch?: string; toolKind?: string; title?: string; reason?: string; writeRoot?: string }
  /** A plan, in either shape the `plan` event carries. Re-using a `planId` revises that plan in
   *  place, which is what the real agents do and the one plan behaviour a script must be able to
   *  reproduce. */
  | { kind: "plan"; planId: string; text?: string; steps?: { text: string; status: "pending" | "in_progress" | "completed" }[] }
  | { kind: "throw"; message: string }
  /** The turn fails as a real agent's does: the error, then the session settles in `error`, with
   *  nothing after it. A `throw` settles idle, so without this no scripted session could stand in
   *  Needs you as a failure. */
  | { kind: "fail"; message: string }
  /** One of Realm's own tools, called for REAL through the gateway this session was handed — the way
   *  an agent's CLI calls it — and recorded as the call and its result. `tool` is the gateway's name
   *  for it (`realm-agent__agent_start`); the transcript shows it under Claude's prefix. The one step
   *  that reaches past the script: what answers it is the production path. */
  | { kind: "call"; tool: string; input: Record<string, unknown>;
      /** Merge the JSON object the user's message ends with over `input` — how a live check hands the
       *  agent an id it only learns at run time ("S6 read {"browserId": "01…"}"). */
      argsFromMessage?: boolean }
  /** Read this session's tool list from the gateway, as the agent would see it right now, and say it
   *  as the turn's text: the names, how many `tools/list_changed` the session has been sent, and —
   *  given `expect` — which of those names are missing. What lets a live check see what an agent
   *  could call, rather than what the server meant it to. */
  | { kind: "list"; expect?: string[] }
  /** A turn that does nothing: one line of text, no tool call. What a goal's stalled continuations
   *  look like (2026-10-07: "nothing has changed"). */
  | { kind: "idle"; text?: string }
  /** A plan-quota reading, as `SDKRateLimitEvent` produces one on the real Claude wire. The scripted
   *  adapter is the only kind that can drive the limits path end to end in a test. */
  | { kind: "rateLimit"; payload: SessionEventPayload<"rate_limit"> }
  /** A usage report mid-turn, with what this stretch cost — how a live check drives a team role's run
   *  to its dollar cap. A turn that scripted one does not add the fixed end-of-turn report. */
  | { kind: "usage"; costUsd: number }
  /** One of the harness's OWN sub-agents run in the background, the way Claude's `Agent` tool with
   *  `run_in_background` looks on the wire: a launch that returns at once and is marked running, then
   *  a stop `runMs` later — after the turn has ended, if it ends first. With `after`, the stop starts a
   *  turn of its own running those steps, the way Claude wakes its agent with the task's notification. */
  | { kind: "background"; description: string; prompt?: string; runMs: number; after?: FakeStep[] };
/**
 * `on` is matched as a substring of the message. `turn` narrows an entry to one turn of a goal: the
 * continuation must also say `goalTurnLine(turn)` ("This is turn 3."), so a live check can script
 * "turn 3 closes the goal" or "turns 2 to 4 do nothing" against one objective. The first entry that
 * matches wins, so an entry with a `turn` goes before one for the same `on` without.
 */
export type FakeScript = { on: string; turn?: number; emit: FakeStep[] }[];

/** A scripted `AskUserQuestion` is asked the way Claude's is, by the agent that is really asking. */
const FAKE_ASKER = { kind: "agent", name: AGENT_META.fake.label, agent: "fake" } as const;

/** Scripted adapter for tests and UI development. Messages matching `on` replay the scripted steps; others echo. */
export class FakeAdapter implements AgentAdapter {
  readonly kind = "fake" as const;
  /** `resume` makes this fake report a resume outcome when it is handed one — the scripted adapter
   *  holds no conversation of its own (`AGENT_SESSION_RESUME.fake` is `none`), so it says nothing
   *  about resuming unless a test asks it to stand in for an agent that does. */
  constructor(private cfg: { script: FakeScript; delayMs?: number; resume?: "continued" | "declined" | "unsupported" } = { script: [] }) {}

  async probe(): Promise<ProbeResult> { return { kind: this.kind, available: true, version: "fake", loggedIn: true, reason: null }; }

  /** `ultracode` makes the session answer as Claude Code does about Ultra: whether the model in force
   *  can run it, and whether it is applied, restated with the handshake whenever either could move. */
  start(opts: StartOptions, ultracode?: (model: string | null) => boolean): AgentHandle {
    const q = new AsyncQueue<SessionEvent>();
    const pending = new Map<string, (d: PermissionDecision) => void>();
    const asks = new Map<string, AskCard>();
    const delay = this.cfg.delayMs ?? 0;
    const sleep = () => new Promise((r) => setTimeout(r, delay));
    let disposed = false;
    let interrupted = false;
    // Full access runs a scripted permission without a card, as the real agents do; a question is not
    // a permission and is asked in every mode.
    let mode = opts.permissionMode ?? "default";

    const resumeOutcome = opts.resume ? this.cfg.resume : undefined;
    // Made on first use, and once: the gateway keeps one MCP session per Realm session.
    const entry = opts.mcpServers.find((m) => m.transport === "http" || m.transport === "sse");
    const gateway = entry && entry.transport !== "stdio" ? gatewayClient({ url: entry.url, headers: entry.headers }) : null;
    const init = {
      // A continued resume keeps the id it was handed, as a real adapter does; anything else is a
      // fresh conversation with a fresh id.
      providerSessionId: resumeOutcome === "continued" && opts.resume ? opts.resume : `fake-${newId()}`,
      model: opts.model ?? "fake", tools: ["Bash", "Read"], cwd: opts.cwd,
    };
    let model = opts.model ?? null;
    let ultraAsked = opts.effort === "ultra";
    const ultra = () => {
      const available = ultracode?.(model);
      return available === undefined ? {} : { ultracodeAvailable: available, ultracodeApplied: available && ultraAsked };
    };
    q.push(sessionEvent("init", { ...init, ...(resumeOutcome ? { resumeRequested: true, resumeOutcome } : {}), ...ultra() }));
    q.push(sessionEvent("status", { status: "idle" }));

    const resolvePermission = (requestId: string, decision: PermissionDecision, answers?: AskAnswers) => {
      const res = pending.get(requestId); if (!res) return;
      pending.delete(requestId);
      const ask = asks.get(requestId); asks.delete(requestId);
      const given = ask && answers ? normalizeAnswers(ask, answers) : undefined;
      q.push(sessionEvent("permission_response", { requestId, decision, ...(ask && given ? { answers: loggableAnswers(ask, given) } : {}) }));
      res(decision);
    };
    const denyAllPending = () => { for (const id of [...pending.keys()]) resolvePermission(id, "deny"); };
    /** One whole message at once, the way an unpaced `text` step says it. */
    const sayAll = (text: string) => {
      const id = newId();
      for (const ch of text) q.push(sessionEvent("assistant_delta", { messageId: id, delta: ch }));
      q.push(sessionEvent("assistant_text", { messageId: id, text }));
    };

    const run = async (msg: UserMessage, steps?: FakeStep[]) => {
      interrupted = false;
      let reported = false;
      q.push(sessionEvent("status", { status: "running" }));
      const step = this.cfg.script.find((s) => msg.text.includes(s.on) && (s.turn === undefined || msg.text.includes(goalTurnLine(s.turn))));
      // The echo names the skills the message handed over, so a live check can see what reached the agent.
      const handed = msg.skills?.length ? `\n(skills: ${msg.skills.map((k) => k.id).join(", ")})` : "";
      for (const st of steps ?? step?.emit ?? [{ kind: "text", text: `echo: ${msg.text}${handed}` } as FakeStep]) {
        if (disposed) return;
        if (interrupted) break; // like the real adapter: interrupt stops the turn; the turn's natural end still emits usage + idle
        await sleep();
        // A dispose during the sleep has already denied what was pending; a card raised after it waits
        // for good. A stop during it ends the turn before the step runs: it is where a stop sent just
        // after a turn's message lands.
        if (disposed) return;
        if (interrupted) break;
        if (st.kind === "throw") throw new Error(st.message);
        if (st.kind === "fail") {
          q.push(sessionEvent("error", { message: st.message }));
          q.push(sessionEvent("status", { status: "error" }));
          return;
        }
        if (st.kind === "rateLimit") { q.push(sessionEvent("rate_limit", st.payload)); continue; }
        if (st.kind === "usage") { reported = true; q.push(sessionEvent("usage", { costUsd: st.costUsd, inputTokens: 10, outputTokens: 10, numTurns: 1 })); continue; }
        if (st.kind === "echo") { sayAll([`echo: ${msg.text}`, ...msg.attachments.map((a) => `attached: ${a.path} (${a.mime})`)].join("\n")); continue; }
        if (st.kind === "idle") { sayAll(st.text ?? "Nothing has changed since the last turn."); continue; }
        if (st.kind === "list") {
          const seen = gateway ? await gateway.list().catch((e: unknown) => ({ error: (e as Error).message ?? String(e) })) : { error: "no Realm gateway was handed to this session" };
          if (disposed) return;
          if ("error" in seen) { sayAll(`tools/list failed: ${seen.error}`); continue; }
          const missing = (st.expect ?? []).filter((name) => !seen.names.includes(name));
          sayAll([`tools/list: ${seen.names.join(", ")}`, `list_changed: ${seen.listChanged}`, ...(st.expect ? [`missing: ${missing.length ? missing.join(", ") : "none"}`] : [])].join("\n"));
          continue;
        }
        if (st.kind === "background") {
          const toolUseId = newId();
          q.push(sessionEvent("tool_call", { toolUseId, name: "Agent", parentToolUseId: null,
            input: { description: st.description, prompt: st.prompt ?? st.description, subagent_type: "general-purpose", run_in_background: true } }));
          q.push(sessionEvent("tool_result", { toolUseId, content: "Async agent launched successfully.", isError: false }));
          q.push(sessionEvent("background_task", { toolUseId, status: "running" }));
          const after = st.after;
          setTimeout(() => {
            if (disposed) return;
            q.push(sessionEvent("background_task", { toolUseId, status: "stopped" }));
            if (after) enqueue({ text: `<task-notification>${st.description} completed</task-notification>`, attachments: [] }, after);
          }, st.runMs);
          continue;
        }
        if (st.kind === "plan") { q.push(sessionEvent("plan", { planId: st.planId, ...(st.text ? { text: st.text } : {}), ...(st.steps ? { steps: st.steps } : {}) })); continue; }
        if (st.kind === "call") {
          const toolUseId = newId();
          const input = st.argsFromMessage ? { ...st.input, ...argsIn(msg.text) } : st.input;
          q.push(sessionEvent("tool_call", { toolUseId, name: `mcp__realm__${st.tool}`, input, parentToolUseId: null }));
          const answer = gateway
            ? await gateway.call(st.tool, input).catch((e: unknown) => ({ text: (e as Error).message ?? String(e), isError: true }))
            : { text: "no Realm gateway was handed to this session", isError: true };
          if (disposed) return;
          // What kept the call alive is said under its answer, so a live check can see it on the
          // transcript. Real agents keep this to themselves; the scripted one is there to be looked at.
          const notices = "notices" in answer && answer.notices ? `\n\n(${answer.notices} progress notice${answer.notices === 1 ? "" : "s"} came before this answer)` : "";
          q.push(sessionEvent("tool_result", { toolUseId, content: answer.text + notices, isError: answer.isError }));
          continue;
        }
        if (st.kind === "thinking") {
          q.push(sessionEvent("thinking", { messageId: newId(), text: st.text }));
          if (st.holdMs) await new Promise((r) => setTimeout(r, st.holdMs));
          continue;
        }
        if (st.kind === "text") {
          const id = newId();
          if (st.paceMs === undefined) {
            for (const ch of st.text) q.push(sessionEvent("assistant_delta", { messageId: id, delta: ch }));
            q.push(sessionEvent("assistant_text", { messageId: id, text: st.text }));
          } else {
            // A stop mid-sentence ends the message where it got to, as a real one does — the final
            // text is what was said, never the rest of the script.
            let said = "";
            for (const word of st.text.match(/\S+\s*|\s+/g) ?? []) {
              if (disposed || interrupted) break;
              said += word;
              q.push(sessionEvent("assistant_delta", { messageId: id, delta: word }));
              await new Promise((r) => setTimeout(r, st.paceMs));
            }
            if (disposed) return;
            q.push(sessionEvent("assistant_text", { messageId: id, text: said }));
          }
        } else {
          const toolUseId = newId();
          q.push(sessionEvent("tool_call", { toolUseId, name: st.name, input: st.input, parentToolUseId: null, ...(st.toolKind ? { kind: st.toolKind } : {}) }));
          // Refused without a card, as Claude's adapter refuses a plan a delegation is waiting on.
          if (st.name === "ExitPlanMode" && opts.handsBackPlan?.()) {
            q.push(sessionEvent("tool_result", { toolUseId, content: "Your plan has been handed back as your report.", isError: true }));
            continue;
          }
          if (st.needsPermission && (st.asksInFullAccess || !(mode === "bypassPermissions" && st.name !== "AskUserQuestion"))) {
            const requestId = newId();
            const ask = st.name === "AskUserQuestion" ? askCardFromAskUserQuestion(st.input, FAKE_ASKER) : null;
            if (ask) asks.set(requestId, ask);
            q.push(sessionEvent("status", { status: "waiting_permission" }));
            q.push(sessionEvent("permission_request", { requestId, toolName: st.name, input: st.input, title: st.title ?? `Allow ${st.name}?`, suggestions: [], toolUseId, ...(ask ? { ask } : {}), ...(st.reason ? { reason: st.reason } : {}), ...(st.writeRoot ? { writeRoot: st.writeRoot } : {}) }));
            const decision = await new Promise<PermissionDecision>((res) => pending.set(requestId, res));
            if (disposed) return;
            if (interrupted) break;
            q.push(sessionEvent("status", { status: "running" }));
            if (decision === "deny") { q.push(sessionEvent("tool_result", { toolUseId, content: "User denied", isError: true })); q.push(sessionEvent("assistant_text", { messageId: newId(), text: "Okay, I won't run that." })); continue; }
          }
          if (st.holdMs !== undefined) {
            const until = Date.now() + st.holdMs;
            while (!disposed && !interrupted && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
            if (disposed) return;
            if (interrupted) { q.push(sessionEvent("tool_result", { toolUseId, content: "Interrupted by user", isError: true })); break; }
          }
          const failed = st.apply ? applyEdit(opts.cwd, st.name, st.input) : null;
          q.push(sessionEvent("tool_result", { toolUseId, content: failed ?? st.result, isError: failed !== null || st.isError === true, ...(st.patch ? { patch: st.patch } : {}) }));
        }
      }
      if (!reported) q.push(sessionEvent("usage", { costUsd: 0.001, inputTokens: 10, outputTokens: 10, numTurns: 1 }));
      // Carries `interrupted` as the real adapters do (claude-adapter's result branch): the settle is
      // what tells "you stopped this" apart from "this finished".
      q.push(sessionEvent("status", { status: "idle", ...(interrupted ? { interrupted: true } : {}) }));
    };

    let chain = Promise.resolve();
    const enqueue = (m: UserMessage, steps?: FakeStep[]) => {
      chain = chain.then(() => run(m, steps)).catch((e: unknown) => {
        q.push(sessionEvent("error", { message: (e as Error).message ?? String(e) }));
        q.push(sessionEvent("status", { status: "idle" }));
      });
    };
    return {
      events: q,
      send: async (m) => {
        if (disposed) { q.push(sessionEvent("error", { message: "session ended" })); return; }
        enqueue(m);
      },
      respondPermission: resolvePermission,
      interrupt: async () => { interrupted = true; denyAllPending(); },
      setOptions: async (o) => {
        // Said for live checks, which have no other way to see what reached the engine.
        opts.onLog?.(`setOptions ${JSON.stringify(o)}`);
        if (o.permissionMode !== undefined) mode = o.permissionMode;
        if (o.model !== undefined) model = o.model;
        if (o.effort !== undefined) ultraAsked = o.effort === "ultra";
        if (ultracode && (o.model !== undefined || o.effort !== undefined)) q.push(sessionEvent("init", { ...init, ...ultra() }));
      },
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        gateway?.close();
        denyAllPending();
        await chain;
        q.push(sessionEvent("status", { status: "ended" }));
        q.close();
      },
    };
  }
}

/** The JSON object on the message's line with its first `{`, for a `call` step's `argsFromMessage`.
 *  That line alone, because Realm can add notes under a message (an FYI, a sub-agent not collected).
 *  Text that does not parse throws, and the turn reports it as an error: a script that meant to pass
 *  an id and passed nothing should say so, not call the tool without it. */
function argsIn(text: string): Record<string, unknown> {
  const at = text.indexOf("{");
  if (at < 0) return {};
  const value: unknown = JSON.parse(text.slice(at).split("\n", 1)[0]!);
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Make a scripted `Write` or `Edit` real, under `cwd` and nowhere else. The error message, or null. */
function applyEdit(cwd: string, name: string, input: Record<string, unknown>): string | null {
  const named = typeof input["file_path"] === "string" ? input["file_path"] : "";
  const path = isAbsolute(named) ? named : join(cwd, named);
  const rel = relative(cwd, path);
  if (!named || rel.startsWith("..") || isAbsolute(rel)) return `${named || "(no path)"} is outside the working directory`;
  try {
    if (name === "Write" && typeof input["content"] === "string") {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, input["content"]);
      return null;
    }
    const before = input["old_string"], after = input["new_string"];
    if (name === "Edit" && typeof before === "string" && typeof after === "string") {
      const text = readFileSync(path, "utf8");
      if (!text.includes(before)) return `String to replace not found in ${named}`;
      writeFileSync(path, text.replace(before, after));
      return null;
    }
    return `${name} cannot be applied`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * The scripted adapter answering to a real agent's name — for a live check that has to show work
 * handed ACROSS harnesses, where a sub-agent on the real Codex would be a billed turn. It probes as
 * `kind`, reporting `models` as that harness's catalog (null: let the curated list stand, as Claude's
 * does), and every session it starts runs the fake's own script. `ultracode` says which models can
 * run Ultra, for standing in for Claude.
 */
export function fakeStandIn(fake: FakeAdapter, kind: AgentKind, models: AgentModel[] | null, ultracode?: (model: string | null) => boolean): AgentAdapter {
  return {
    kind,
    probe: async () => ({ kind, available: true, version: "fake", loggedIn: true, reason: null, models }),
    start: (opts) => fake.start(opts, ultracode),
  };
}
