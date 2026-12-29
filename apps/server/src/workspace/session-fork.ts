import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AGENT_META, SessionForkArgsSchema, SessionMergeBackArgsSchema, type AgentKind, type Session } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok, parseArgs } from "../mcp/tool-result";
import { refuseThroughLink } from "../mcp/agent-gate";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import type { ModelResolution } from "../delegation/models";
import type { ForkService } from "../sessions/fork";
import { capMode } from "./session-open";
import type { WorkspaceToolGroup } from "./agent-tools";

/**
 * `session_fork` and `session_merge_back` (coordination spec §2.4): an agent tries an approach in a
 * fork without touching the original, and brings the result back as a note.
 *
 * A fork is a session the user has to look after, like one `session_open` makes, so it is gated the
 * same way and a delegated agent may not make one. It starts in the lower of the caller's mode and the
 * source's. A merge back only queues a message into the session the fork came from, so it is not gated.
 */
export type SessionForkDeps = {
  sessions: { get(id: string): Session | null; madeThroughLink(id: string): boolean };
  forks: Pick<ForkService, "forkNow" | "mergeBack">;
  broker: Pick<BrowserPermissionBroker, "gate">;
  /** The user's default mode for a new session of this kind. */
  defaultMode(kind: AgentKind): string;
  /** A model named the way a person would — the delegation tools' resolver. */
  placeModel(caller: Session, model: string | undefined): Promise<ModelResolution>;
  delegated: { isChild(sessionId: string): boolean };
};

const TOOLS: Tool[] = [
  {
    name: "session_fork",
    description:
      "Fork a session in this space: a new session with a new worktree at the session's current files and its conversation carried as text. Use it to try an approach without touching the original. Returns the fork's id. `sessionId` defaults to yours; `prompt` is the fork's first message (omit it and nothing runs until someone writes to it); `model` names another model the way a person would, and the conversation is carried to it as text. The fork starts in no more permissive a mode than yours. Asks the user for permission unless you are in Full access. When the fork is done, it calls session_merge_back.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "the session to fork, from sessions_list; default: yours" },
        title: { type: "string", description: "the fork's title, up to 40 characters; default \"Fork: <title>\"" },
        prompt: { type: "string", description: "the fork's first message; omit to leave it waiting" },
        model: { type: "string", description: "which model, named as a person would (\"Opus\", \"GPT-6\"); default: the session's" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_merge_back",
    description:
      "Bring a fork's result back to the session it came from, as a short note it will read on its next turn. Code is not merged: name the branch so the original can pull it. `summary` is the finding, the decision and the branch name, not the transcript. `sessionId` defaults to yours, the fork; the session it was forked from may also bring a fork's result back.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "the fork or side chat; default: yours" },
        summary: { type: "string", description: "what to bring back: the finding, the decision, the branch name" },
      },
      required: ["summary"],
      additionalProperties: false,
    },
  },
];

export function createSessionForkTools(d: SessionForkDeps): WorkspaceToolGroup {
  return {
    tools: TOOLS,
    handlers: {
      session_fork: (ctx, raw) => fork(d, ctx, raw),
      session_merge_back: (ctx, raw) => mergeBack(d, ctx, raw),
    },
  };
}

/** The session named, when it is in the caller's space. */
function inSpace(d: SessionForkDeps, ctx: ProviderCallContext, id: string): Session | null {
  const s = d.sessions.get(id);
  return s && s.spaceId === ctx.spaceId ? s : null;
}

async function fork(d: SessionForkDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(SessionForkArgsSchema, raw); if ("error" in args) return args.error;
  const { title, prompt, model } = args.value;
  if (d.delegated.isChild(ctx.sessionId))
    return err("refused: a delegated agent may not fork sessions — report back to the session that delegated to you, and it can fork one.");
  const linked = refuseThroughLink(d.sessions, ctx.sessionId, { what: "a fork made from here", nothing: "Nothing was forked." }); if (linked) return linked;
  const caller = d.sessions.get(ctx.sessionId);
  if (!caller) return err("this session's row is gone; there is nothing to fork from.");
  const source = inSpace(d, ctx, args.value.sessionId ?? caller.id);
  if (!source) return err(`refused: there is no session ${args.value.sessionId} in this space. sessions_list names the ones there are.`);

  let kind = source.agentKind, modelId: string | null | undefined, label = source.model ?? "its model";
  if (model) {
    const placed = await d.placeModel(caller, model);
    if (!placed.ok) return err(placed.message);
    ({ kind, model: modelId, label } = placed.choice);
  }
  const permissionMode = capMode(kind === source.agentKind ? source.permissionMode : d.defaultMode(kind), caller.permissionMode);

  const on = `${AGENT_META[kind].label} · ${label}`;
  const what = source.id === caller.id ? "this session" : `"${source.title}"`;
  const card = prompt ? `Fork ${what} onto ${on}: "${clip(prompt.replace(/\s+/g, " "), 100)}"` : `Fork ${what} onto ${on}`;
  const gate = await d.broker.gate(ctx.sessionId, "session_fork", card, { ...args.value });
  if (!gate.allowed) return err(gate.reason);

  const made = await d.forks.forkNow(source.id, {
    title, prompt, permissionMode,
    sender: { from: { sessionId: caller.id, title: caller.title } },
    ...(kind === source.agentKind ? {} : { agentKind: kind }),
    ...(modelId === undefined ? {} : { model: modelId }),
  });
  const across = kind === source.agentKind ? "" : ` It runs on ${AGENT_META[kind].label}, so the conversation went across as text.`;
  return ok(`Forked into session ${made.session.id} ("${made.session.title}"), in a new worktree at ${made.environment.path}` +
    `${made.environment.branch ? ` on branch ${made.environment.branch}` : ""}, in ${permissionMode} mode.${across}` +
    (prompt ? " It has the prompt and is working on it." : " Nothing runs there until someone writes to it.") +
    " session_read reads its transcript; it brings its result back with session_merge_back.");
}

async function mergeBack(d: SessionForkDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(SessionMergeBackArgsSchema, raw); if ("error" in args) return args.error;
  const forkId = args.value.sessionId ?? ctx.sessionId;
  const fork = inSpace(d, ctx, forkId);
  if (!fork) return err(`refused: there is no session ${forkId} in this space.`);
  if (fork.id !== ctx.sessionId && fork.dispatchedBy?.sessionId !== ctx.sessionId)
    return err(`refused: only "${fork.title}" itself, or the session it was forked from, may bring its result back.`);
  try {
    const { sessionId } = await d.forks.mergeBack(fork.id, args.value.summary);
    const source = d.sessions.get(sessionId);
    return ok(`Brought back to "${source?.title ?? sessionId}" (session ${sessionId}). It reads the note on its next turn; if it is busy, the note waits in its queue.`);
  } catch (e) {
    return err(`refused: ${e instanceof Error ? e.message : String(e)}`);
  }
}
