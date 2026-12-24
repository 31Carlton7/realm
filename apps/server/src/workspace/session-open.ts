import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AGENT_META, AgentKindSchema, findLeafOfItem, parseStoredView, viewSettingKey, type AgentKind, type ExecutionSandboxPrefs, type Project, type Session, type Space } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok, parseArgs } from "../mcp/tool-result";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import type { ModelResolution } from "../delegation/models";
import type { RpcServer } from "../rpc/server";
import type { ItemsStore } from "../store/items";
import type { SendMessage } from "../sessions/service";
import type { WorkspaceToolGroup } from "./agent-tools";
import { askCard, refuseUnlessPersonTurn } from "../mcp/agent-gate";
import { NO_FORMAT_CHARS, PLAIN_LINE, PLAIN_LINE_MESSAGE, sandboxLoosens } from "./write-scope";

/**
 * `session_open`: a new session the USER will work in, put on screen beside the agent that asked.
 *
 * ## Not delegation
 *
 * `agent_run` / `agent_start` hand a task to a sub-agent: the child has no pane, is listed under its
 * lead, and its result comes back to the caller as a report. `session_open` is none of that. It opens
 * an ordinary session — a pane of its own in the layout, the same row in the sidebar any session has —
 * and the caller hears nothing back from it. What happens there is between the user and that agent,
 * which is why it is gated like an action of the caller's own, and why it takes the caller's place
 * in the delegation rules rather than a child's: a delegated agent may not open one at all.
 *
 * ## The mode it starts in
 *
 * The lower of two: what a session the user opens gets (their default for new sessions), and the
 * caller's own mode. Never more than either — one approved card must not turn an agent that asks
 * before each action into a session that asks before none.
 *
 * ## Where it opens
 *
 * Beside the caller, in its space, project and checkout, unless the call names another: `spaceId` (a
 * space of the caller's profile, never another profile's), `projectId` (a project of that space), and
 * `agent` (which agent runs it). A session opened in another space has no pane beside the caller to
 * go in, so it lands in that space's sidebar, and its card is shown always, Full access included: the
 * person is not looking at the space it lands in. Naming any of the three is done only in a turn the
 * person started (`agent-gate.ts`), and never into a space whose sandbox gives its agents more reach
 * than the caller's (`sandboxLoosens`).
 */
export type SessionOpenDeps = {
  sessions: {
    get(id: string): Session;
    create(input: { spaceId: string; agentKind: AgentKind; projectId: string | null; environmentId?: string; model: string | null; effort: string | null; permissionMode: string; title: string; dispatchedBy: { sessionId: string; kind: "session_open" } }): { session: Session; itemId: string };
    send(id: string, msg: SendMessage): Promise<void>;
    personStartedTurn(sessionId: string): boolean;
  };
  /** Who started the caller's turn, in words, for the refusal that names it. */
  turnOrigin(sessionId: string): string;
  /** Each space's sandbox, which a session opened elsewhere must not loosen. */
  sandbox: { prefsFor(spaceId: string): { prefs: ExecutionSandboxPrefs } };
  items: Pick<ItemsStore, "findByRefId">;
  spaces: { get(id: string): Space | null };
  projects: { get(id: string): Project | null };
  settings: { get(key: string): unknown };
  broker: Pick<BrowserPermissionBroker, "gate">;
  rpc: Pick<RpcServer, "broadcast">;
  /** The user's default mode for a new session of this kind — `sessions.create`'s own resolution. */
  defaultMode(kind: AgentKind): string;
  /** A model named the way a person would — the delegation tools' resolver — among `agentKind`'s
   *  models when one is named. */
  placeModel(caller: Session, model: string | undefined, agentKind?: AgentKind): Promise<ModelResolution>;
  /** A delegated child: it reports to its lead, and opening sessions the user must look after is not its call. */
  delegated: { isChild(sessionId: string): boolean };
  /** Which turn the caller is in — the seq of the message that started it. A new turn, a new count. */
  turnOf(sessionId: string): number | null;
};

/** How many sessions one turn of one caller may open, in every mode. Full access skips the card, not
 *  the count: each session is an agent the user now has to look after, and a loop that opens them
 *  should stop at a handful rather than fill the window. */
export const SESSION_OPEN_PER_TURN = 4;

const PROMPT_MAX = 20_000;
const SessionOpenArgs = z.object({
  // Quoted in the card's title, so no character that reorders or hides what the card shows.
  prompt: z.string().trim().min(1).max(PROMPT_MAX).regex(NO_FORMAT_CHARS, "no invisible formatting characters (bidi controls, zero-width or tag characters)").optional(),
  beside: z.enum(["right", "below"]).default("right"),
  model: z.string().trim().min(1).max(120).regex(PLAIN_LINE, PLAIN_LINE_MESSAGE).optional(),
  agent: AgentKindSchema.optional(),
  spaceId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
}).strict();

/** More restrictive = lower; an unknown mode counts as `default`, so the cap errs toward asking. */
const MODE_RANK: Record<string, number> = { plan: 0, ask: 0, default: 1, acceptEdits: 2, bypassPermissions: 3 };
const rank = (mode: string): number => MODE_RANK[mode] ?? 1;
export const capMode = (userDefault: string, caller: string): string => (rank(caller) < rank(userDefault) ? caller : userDefault);

const TOOL: Tool = {
  name: "session_open",
  description:
    "Open a new agent session the user will work in, as its own pane beside yours in this space — for when the user asks for a second session next to this one (\"open a session beside me that…\"), or work should continue where they can talk to it directly. Give `prompt` to send it a first message (it reads as sent by you), `beside` to put it to the right (default) or below, `model` to name another model the way a person would, and `agent` to run it on another agent (\"codex\", \"claude\"). To open it somewhere else, give `spaceId` (another space of this profile, from space_list; it lands in that space's sidebar, not beside you) and/or `projectId` (a project of that space, from project_list). It is NOT delegation: you get no report back and cannot wait for it — use agent_run or agent_start when you want a result returned to you. Starts in your working directory unless you name a space or project, in no more permissive a mode than yours. At most ${SESSION_OPEN_PER_TURN} per turn; a delegated agent may not open one. Asks the user for permission unless you are in Full access, and always when it opens in another space.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "the new session's first message; omit to open it empty for the user to type in" },
      beside: { type: "string", enum: ["right", "below"], description: "where the pane goes relative to yours (default right)" },
      model: { type: "string", description: "which model, named as a person would (\"Opus\", \"GPT-6\"); default: yours" },
      agent: { type: "string", description: "which agent runs it (\"claude\", \"codex\", \"acp:cursor\"…); default: yours, or the one `model` names" },
      spaceId: { type: "string", description: "another space of this profile to open it in, from space_list; default yours" },
      projectId: { type: "string", description: "a project of that space to work in, from project_list; default your own checkout (in your space) or the space's folder" },
    },
    additionalProperties: false,
  },
};

export function createSessionOpenTools(d: SessionOpenDeps): WorkspaceToolGroup {
  /** Per caller: the turn it is counting, and how many sessions that turn has opened. */
  const opened = new Map<string, { turn: number | null; count: number }>();
  return { tools: [TOOL], handlers: { session_open: (ctx, raw) => open(d, ctx, raw, opened) } };
}

async function open(d: SessionOpenDeps, ctx: ProviderCallContext, raw: unknown, opened: Map<string, { turn: number | null; count: number }>): Promise<CallToolResult> {
  const args = parseArgs(SessionOpenArgs, raw); if ("error" in args) return args.error;
  const { prompt, beside, model, agent } = args.value;
  if (d.delegated.isChild(ctx.sessionId))
    return err("refused: a delegated agent may not open sessions — report back to the session that delegated to you, and it can open one.");
  const turn = d.turnOf(ctx.sessionId);
  const tally = opened.get(ctx.sessionId);
  const used = tally && tally.turn === turn ? tally.count : 0;
  if (used >= SESSION_OPEN_PER_TURN)
    return err(`refused: this turn has already opened ${SESSION_OPEN_PER_TURN} sessions, the most one turn may open. Ask the user whether they want more, or open the next one in a later turn.`);
  const caller = d.sessions.get(ctx.sessionId);
  const place = where(d, caller, args.value.spaceId, args.value.projectId);
  if ("error" in place) return err(place.error);
  const { space, project, own, elsewhere } = place;
  if (args.value.spaceId !== undefined || args.value.projectId !== undefined || agent !== undefined) {
    const notTheirs = refuseUnlessPersonTurn(d, ctx.sessionId, { rule: "A session is opened in another space, project or agent", where: "this chat", nothing: "Nothing was opened." });
    if (notTheirs) return notTheirs;
  }
  if (elsewhere) {
    const mine = d.spaces.get(caller.spaceId)!;
    const looser = sandboxLoosens(d.sandbox, mine, space);
    if (looser) return err(`${looser} Nothing was opened.`);
  }
  // Counted now, before anything is awaited, so calls made at once cannot all see room for one more.
  // A call that then opens nothing gives its place back.
  opened.set(ctx.sessionId, { turn, count: used + 1 });
  const giveBack = () => { const t = opened.get(ctx.sessionId); if (t && t.turn === turn) opened.set(ctx.sessionId, { turn, count: Math.max(0, t.count - 1) }); };
  const result = await openIn(d, ctx, caller, { prompt, beside, model, agent, space, project, own, elsewhere });
  if (result.isError && !result.opened) giveBack();
  return result.answer;
}

async function openIn(d: SessionOpenDeps, ctx: ProviderCallContext, caller: Session,
  o: { prompt: string | undefined; beside: "right" | "below"; model: string | undefined; agent: AgentKind | undefined; space: Space; project: Project | null; own: boolean; elsewhere: boolean }):
  Promise<{ answer: CallToolResult; isError: boolean; opened: boolean }> {
  const { prompt, beside, model, agent, space, project, own, elsewhere } = o;
  const no = (answer: CallToolResult) => ({ answer, isError: true, opened: false });

  const placed = await d.placeModel(caller, model, agent);
  if (!placed.ok) return no(err(placed.message));
  const { kind, model: modelId, label } = placed.choice;
  if (agent && kind !== agent) return no(err(`refused: "${model}" runs on ${AGENT_META[kind].label}, not ${AGENT_META[agent].label}. Name one of ${AGENT_META[agent].label}'s models, or leave agent out.`));
  const edge = beside === "below" ? "bottom" : "right";

  const on = `${AGENT_META[kind].label} · ${label}`;
  const at = elsewhere ? `in the space "${space.name}"${project ? `, project ${project.name}` : ""}` : project && !own ? `${beside === "below" ? "below" : "beside"} this one, in the project ${project.name}` : `${beside === "below" ? "below" : "beside"} this one`;
  const title = prompt ? `Open a ${on} session ${at}: "${clip(prompt.replace(/\s+/g, " "), 100)}"` : `Open an empty ${on} session ${at}`;
  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "session_open", title,
    input: { ...(prompt ? { prompt } : {}), ...(model ? { model } : {}), ...(agent ? { agent } : {}), ...(elsewhere ? { space: space.name } : {}), ...(project ? { project: project.name } : {}), beside },
    always: elsewhere,
  });
  if (denied) return no(denied);
  // The mode as it is once the person has answered: lowered while the card was open, it is the lower.
  const permissionMode = capMode(d.defaultMode(kind), d.sessions.get(ctx.sessionId).permissionMode);

  let created;
  try {
    created = d.sessions.create({
      spaceId: space.id, agentKind: kind, projectId: own ? caller.projectId : project?.id ?? null, ...(own ? { environmentId: caller.environmentId } : {}), model: modelId, effort: null,
      permissionMode, title: prompt ? firstLine(prompt) : "", dispatchedBy: { sessionId: ctx.sessionId, kind: "session_open" },
    });
  } catch (e) {
    return no(err(`could not open the session: ${e instanceof Error ? e.message : String(e)}`));
  }
  const { session, itemId } = created;
  // Only a session in the caller's space has a pane of the caller's to open beside; one elsewhere is a
  // row in that space's sidebar, which `create` has already told the window about.
  if (!elsewhere) d.rpc.broadcast("session.openRequested", { spaceId: space.id, sessionId: session.id, itemId, openedBy: ctx.sessionId, edge });

  if (prompt) {
    try {
      await d.sessions.send(session.id, { text: prompt, attachments: [], from: { sessionId: caller.id, title: caller.title } });
    } catch (e) {
      return { answer: err(`opened session ${session.id}, but its first message did not go: ${e instanceof Error ? e.message : String(e)}. The user can type it there.`), isError: true, opened: true };
    }
  }
  const landed = elsewhere ? `in the space "${space.name}" (spaceId ${space.id}), in its sidebar — the user opens it there` : callerOnScreen(d, ctx, caller) ? `in a pane ${beside === "below" ? "below" : "beside"} yours` : "in the sidebar — your session is not on screen, so its pane waits there for the user";
  const mode = permissionMode === caller.permissionMode ? "" : ` It starts in ${permissionMode} mode, the user's default for a new session.`;
  return { answer: ok(`Opened session ${session.id} (${on}) ${landed}.${prompt ? " It has your prompt and is working on it." : " It is empty, waiting for the user."}${mode} It will not report back to you; session_read reads its transcript.`), isError: false, opened: true };
}

/**
 * Where the new session goes. `own` is the caller's own place (its space, and its project and checkout
 * unless another project is named), so it starts where the caller works. Another space must be of the
 * caller's profile, and a project must be of the space it opens in.
 */
function where(d: SessionOpenDeps, caller: Session, spaceId: string | undefined, projectId: string | undefined):
  { space: Space; project: Project | null; own: boolean; elsewhere: boolean } | { error: string } {
  const mine = d.spaces.get(caller.spaceId);
  if (!mine) return { error: "this session's space is gone." };
  let space = mine;
  if (spaceId !== undefined && spaceId !== mine.id) {
    const other = d.spaces.get(spaceId);
    if (!other || other.profileId !== mine.profileId) return { error: `there is no space ${spaceId} in this profile; space_list lists the ones there are. Nothing was opened.` };
    space = other;
  }
  const elsewhere = space.id !== mine.id;
  if (projectId === undefined) return { space, project: null, own: !elsewhere, elsewhere };
  const project = d.projects.get(projectId);
  if (!project || project.spaceId !== space.id) return { error: `there is no project ${projectId} in "${space.name}"; project_list lists that space's projects. Nothing was opened.` };
  return { space, project, own: !elsewhere && project.id === caller.projectId, elsewhere };
}

/** The first line of the prompt, collapsed — the session's title until the title generator names it. */
function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return clip(line.replace(/\s+/g, " ").trim(), 40);
}

/** Whether the caller's pane is in the window's saved layout — where "beside you" has a meaning. */
function callerOnScreen(d: SessionOpenDeps, ctx: ProviderCallContext, caller: Session): boolean {
  const space = d.spaces.get(ctx.spaceId);
  const item = d.items.findByRefId(caller.id);
  if (!space || !item) return false;
  const view = parseStoredView(d.settings.get(viewSettingKey(space.profileId)));
  return !!view && !!findLeafOfItem(view.layout, item.id);
}
