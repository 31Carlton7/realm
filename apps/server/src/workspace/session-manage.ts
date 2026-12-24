import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AGENT_META, AGENT_TAKES_EFFORT, EFFORT_LEVELS, type AgentKind, type ExecutionSandboxPrefs, type Item, type Session, type Space } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { err, ok, parseArgs } from "../mcp/tool-result";
import { askCard, refuseUnlessPersonTurn, type AgentWriteGateDeps, type AgentWriteRule } from "../mcp/agent-gate";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import type { ModelResolution } from "../delegation/models";
import type { RpcServer } from "../rpc/server";
import type { WorkspaceToolGroup } from "./agent-tools";
import { PLAIN_LINE, PLAIN_LINE_MESSAGE, callerSpace, refuseIfDelegated, sandboxLoosens, sessionInProfile, spaceInProfile, type WriteScopeDeps } from "./write-scope";

/**
 * `session_move`, `session_update` and `session_set_model`: what the sidebar's "Move to space…",
 * Rename and Archive, and the prompter's model, level and fast-mode chips do, asked for in chat.
 *
 * Each goes through the path the window's own control takes (`SessionService.moveToSpace`,
 * `items.update`, `SessionService.setOptions`), so a change an agent makes is one the person could
 * have made, with the same broadcasts and the same side effects.
 *
 * ## The gate
 *
 * In order: a delegated child is refused (it reports to its lead and rearranges nothing); the turn
 * must be one the person started (`agent-gate.ts`), so a teammate's message, a schedule or another
 * session cannot move or rename the person's work; then a card. Anything that reaches a session in
 * another space shows its card always, Full access included, since the person may not be looking at
 * that space. A move always shows one: it changes which space's tools and transcripts a session
 * shares, and which space's memory it starts with.
 * Raising a session's reasoning level always shows one too: every turn after it costs more.
 *
 * ## What stays the person's
 *
 * `session_set_model` never takes a permission mode. A mode is what an agent may do without asking,
 * and an agent that could set it could widen its own reach on one approval of what looked like a
 * model change (`cli-methods.ts` keeps `sessions.setOptions` off the CLI token for the same reason).
 * A teammate's sessions belong to the teammate and change through the `realm-team` tools. A session
 * that is working is not moved: its agent is mid-turn in the old space. Nor is one carried into a
 * space whose sandbox gives its agents more reach (`sandboxLoosens`).
 *
 * ## After the card
 *
 * A card can wait for minutes, and what it asked about can change while it does: the session starts a
 * turn, moves, switches agent. So each tool reads its target again once the card is answered, and
 * refuses when what the person approved is no longer what would happen.
 */
export type SessionManageDeps = AgentWriteGateDeps & WriteScopeDeps & {
  service: {
    moveToSpace(id: string, spaceId: string): Session;
    setOptions(id: string, o: { model?: string | null; effort?: string | null; fastMode?: boolean }): Promise<Session>;
  };
  items: { findByRefId(refId: string): Item | null };
  /** `items.update`, the window's own path (`rpc/item-update.ts`). */
  updateItem(p: { id: string; title?: string; archived?: boolean }): Item;
  /** A model named the way a person would, among one agent's models (`AgentRunService.placeModel`). */
  placeModel(session: Session, model: string | undefined, agentKind: AgentKind): Promise<ModelResolution>;
  /** Each space's sandbox, which a move must not loosen. */
  sandbox: { prefsFor(spaceId: string): { prefs: ExecutionSandboxPrefs } };
  broker: Pick<BrowserPermissionBroker, "gate">;
  rpc: Pick<RpcServer, "broadcast">;
};

const SESSION_ID = { sessionId: { type: "string", description: "the session's id, from sessions_list or workspace_state; default your own" } };

const MoveArgs = z.object({ sessionId: z.string().min(1), spaceId: z.string().min(1) }).strict();
const UpdateArgs = z.object({
  sessionId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).regex(PLAIN_LINE, PLAIN_LINE_MESSAGE).optional(),
  archived: z.boolean().optional(),
}).strict().refine((a) => a.title !== undefined || a.archived !== undefined, { message: "give title, archived, or both" });
const SetModelArgs = z.object({
  sessionId: z.string().min(1).optional(),
  model: z.string().trim().min(1).max(120).regex(PLAIN_LINE, PLAIN_LINE_MESSAGE).optional(),
  effort: z.enum([...EFFORT_LEVELS, "default"]).optional(),
  fastMode: z.boolean().optional(),
}).strict().refine((a) => a.model !== undefined || a.effort !== undefined || a.fastMode !== undefined, { message: "give model, effort, fastMode, or any of them" });

/** Keys a caller might reach for that `session_set_model` refuses by name rather than as a typo. */
const MODE_KEYS = ["permissionMode", "mode", "sandbox"];

const TOOLS: Tool[] = [
  {
    name: "session_move",
    description:
      "Move a session to another space of this profile, as the sidebar's Move to space… does — for when the user asks to file a session somewhere else (\"move these into Infragrid\"). Give `sessionId` (from sessions_list) and `spaceId` (from space_list). Its transcript, id and checkout go with it; it leaves this space's lists and joins the other's. Refused: a session that is working right now (yours included — ask the user to move this one from the sidebar), a teammate's session, a delegated agent's session, and any space or session of another profile. Only in a turn the user started, and the user is always asked first, Full access included.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "the session to move, from sessions_list" },
        spaceId: { type: "string", description: "the space it goes to, from space_list" },
      },
      required: ["sessionId", "spaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "session_update",
    description:
      "Rename a session, or archive or unarchive it, as the sidebar row's Rename and Archive do. Give `title` for a new name, `archived: true` to put it away (it leaves the lists and is kept; `archived: false` brings it back). Defaults to your own session; give `sessionId` for another one of this profile. Refused: a teammate's session, and any session of another profile. Only in a turn the user started; asks the user first unless you are in Full access, and always for a session in another space.",
    inputSchema: {
      type: "object",
      properties: {
        ...SESSION_ID,
        title: { type: "string", description: "the session's new name, as the sidebar will show it" },
        archived: { type: "boolean", description: "true to archive the session, false to bring it back" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "session_set_model",
    description:
      "Change a session's model, reasoning level or fast mode, as the prompter's chips do; it takes effect from the session's next turn. Give `model` named the way a person would (\"Opus\", \"GPT-6\"), among the models of the agent the session already runs; `effort` as one of low, medium, high, xhigh, max, ultra, or default for the model's own; `fastMode` true or false. Defaults to your own session. It never changes a permission mode: that is the user's alone, so ask them to pick it in the prompter. Refused: another agent's model (switching agent is the user's), a teammate's session (team tools change a teammate), any session of another profile. Only in a turn the user started; asks the user first unless you are in Full access, and always for a session in another space or to raise the reasoning level.",
    inputSchema: {
      type: "object",
      properties: {
        ...SESSION_ID,
        model: { type: "string", description: "the model, named as a person would; \"default\" for the agent's own default" },
        effort: { type: "string", enum: [...EFFORT_LEVELS, "default"], description: "the reasoning level; default for the model's own" },
        fastMode: { type: "boolean", description: "ask for the faster path (true) or not (false)" },
      },
      additionalProperties: false,
    },
  },
];

export function createSessionManageTools(d: SessionManageDeps): WorkspaceToolGroup {
  return {
    tools: TOOLS,
    handlers: {
      session_move: async (ctx, raw) => move(d, ctx, raw),
      session_update: async (ctx, raw) => update(d, ctx, raw),
      session_set_model: async (ctx, raw) => setModel(d, ctx, raw),
    },
  };
}

type Resolved = { mine: Space; caller: Session; target: Session; targetSpace: Space };

/** The common front of all three: a non-child caller, a session of this profile, the person's turn. */
function resolve(d: SessionManageDeps, ctx: ProviderCallContext, sessionId: string | undefined, words: AgentWriteRule): Resolved | { error: CallToolResult } {
  const child = refuseIfDelegated(d, ctx.sessionId, words.nothing); if (child) return { error: child };
  const me = callerSpace(d, ctx); if ("error" in me) return me;
  const found = sessionInProfile(d, me.space, sessionId ?? ctx.sessionId); if ("error" in found) return found;
  const notTheirs = refuseUnlessPersonTurn(d, ctx.sessionId, words); if (notTheirs) return { error: notTheirs };
  return { mine: me.space, caller: me.session, target: found.session, targetSpace: found.space };
}

/** Why a session is not this tool's to change, or null: a teammate's or a delegated agent's. */
function notAgentsToChange(d: SessionManageDeps, s: Session, nothing: string): CallToolResult | null {
  if (s.teammateId !== null) return err(`refused: session ${s.id} belongs to a teammate; the realm-team tools change a teammate, and the user can from its page. ${nothing}`);
  if (d.delegated.isChild(s.id)) return err(`refused: session ${s.id} is a delegated agent's, which stays with the session that started it. ${nothing}`);
  return null;
}

const where = (r: Resolved): string => (r.targetSpace.id === r.mine.id ? "" : ` in the space "${r.targetSpace.name}"`);
/** A session by the name the person sees: its sidebar row's, which a rename changes, else its own. */
const namer = (d: SessionManageDeps) => (s: Session): string => `"${d.items.findByRefId(s.id)?.title || s.title}"`;
const BUSY = new Set(["running", "waiting_permission", "moving"]);

/** The target as it is now, refused when the card's answer no longer describes it. */
function stillSo(d: SessionManageDeps, r: Resolved, nothing: string, also?: (now: Session) => string | null): { now: Session } | { error: CallToolResult } {
  const now = d.sessions.get(r.target.id);
  const space = now ? d.spaces.get(now.spaceId) : null;
  if (!now || !space || space.profileId !== r.mine.profileId || now.spaceId !== r.target.spaceId)
    return { error: err(`session ${r.target.id} moved or went while the card was open, so the change you were asked about no longer applies. ${nothing}`) };
  const why = also?.(now);
  return why ? { error: err(`${why} ${nothing}`) } : { now };
}

async function move(d: SessionManageDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(MoveArgs, raw); if ("error" in args) return args.error;
  const nothing = "Nothing moved.";
  const r = resolve(d, ctx, args.value.sessionId, { rule: "Sessions are moved", where: "this chat", nothing }); if ("error" in r) return r.error;
  const dest = spaceInProfile(d, r.mine, args.value.spaceId); if ("error" in dest) return dest.error;
  const { target, targetSpace: from } = r;
  const named = namer(d);
  const to = dest.space;
  if (from.id === to.id) return ok(`Session ${named(target)} is already in "${to.name}". Nothing moved.`);
  const theirs = notAgentsToChange(d, target, nothing); if (theirs) return theirs;
  const busy = (s: Session) => BUSY.has(s.status)
    ? `refused: session ${named(s)} is working right now${s.id === ctx.sessionId ? " (it is this one)" : ""}, and a session moves only between turns. Ask the user to move it from the sidebar's Move to space…, or try again once it has finished.`
    : null;
  const working = busy(target); if (working) return err(`${working} ${nothing}`);
  const looser = sandboxLoosens(d.sandbox, from, to); if (looser) return err(`${looser} ${nothing}`);

  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "session_move", title: `Move the session ${named(target)} from "${from.name}" to "${to.name}"`,
    input: { sessionId: target.id, session: target.title, from: from.name, to: to.name }, always: true,
  });
  if (denied) return denied;
  const again = stillSo(d, r, nothing, busy); if ("error" in again) return again.error;
  const destNow = spaceInProfile(d, r.mine, to.id); if ("error" in destNow) return destNow.error;
  const looserNow = sandboxLoosens(d.sandbox, from, destNow.space); if (looserNow) return err(`${looserNow} ${nothing}`);
  // The service broadcasts to both spaces and points a live agent's tools at the new space.
  d.service.moveToSpace(target.id, to.id);
  return ok(`Moved ${named(target)} (session ${target.id}) from "${from.name}" to "${to.name}". Its transcript and checkout went with it; session_move with spaceId ${from.id} moves it back.`);
}

async function update(d: SessionManageDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(UpdateArgs, raw); if ("error" in args) return args.error;
  const nothing = "Nothing changed.";
  const r = resolve(d, ctx, args.value.sessionId, { rule: "Sessions are renamed or archived", where: "this chat", nothing }); if ("error" in r) return r.error;
  const { target } = r;
  const theirs = notAgentsToChange(d, target, nothing); if (theirs) return theirs;
  const item = d.items.findByRefId(target.id);
  if (!item || item.kind !== "session") return err(`session ${target.id} has no row in the sidebar to rename or archive. ${nothing}`);
  const { title, archived } = args.value;
  const changes = [
    title !== undefined && title !== item.title ? `rename it "${title}"` : null,
    archived !== undefined && archived !== item.archived ? (archived ? "archive it" : "bring it back from the archive") : null,
  ].filter((c): c is string => c !== null);
  if (changes.length === 0) return ok(`Session "${item.title}" is already like that. ${nothing}`);

  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "session_update", title: `Session "${item.title}"${where(r)}: ${changes.join(" and ")}`,
    input: { sessionId: target.id, ...(title !== undefined ? { title } : {}), ...(archived !== undefined ? { archived } : {}), ...(where(r) ? { space: r.targetSpace.name } : {}) },
    always: r.targetSpace.id !== r.mine.id,
  });
  if (denied) return denied;
  const again = stillSo(d, r, nothing); if ("error" in again) return again.error;
  const after = d.updateItem({ id: item.id, ...(title !== undefined ? { title } : {}), ...(archived !== undefined ? { archived } : {}) });
  const undo = [title !== undefined && title !== item.title ? `title "${item.title}"` : null, archived !== undefined && archived !== item.archived ? `archived: ${item.archived}` : null].filter(Boolean).join(" and ");
  return ok(`Session "${after.title}" (${target.id})${where(r)}: ${changes.join(" and ")} — done. To undo, call session_update with ${undo}.`);
}

/**
 * Whether a reasoning level goes from `before` to `after` known to be lower, or stays. A higher level
 * costs more on every turn after it, so anything else shows its card always, Full access included.
 * The model's own level (`null`, "default") is not known here, so a change to or from it counts as a
 * raise: the card is the safe side of not knowing.
 */
function effortLowered(before: string | null, after: string | null): boolean {
  if (before === after) return true;
  const rank = (e: string | null) => (e === null ? -1 : (EFFORT_LEVELS as readonly string[]).indexOf(e));
  return rank(before) >= 0 && rank(after) >= 0 && rank(after) < rank(before);
}

async function setModel(d: SessionManageDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const nothing = "Nothing changed.";
  const asked = raw && typeof raw === "object" ? MODE_KEYS.filter((k) => Object.hasOwn(raw, k)) : [];
  if (asked.length > 0)
    return err(`refused: session_set_model never changes ${asked.join(" or ")}. What an agent may do without asking is the user's alone to set: ask them to pick it in the session's prompter. ${nothing}`);
  const args = parseArgs(SetModelArgs, raw); if ("error" in args) return args.error;
  const r = resolve(d, ctx, args.value.sessionId, { rule: "A session's model is changed", where: "this chat", nothing }); if ("error" in r) return r.error;
  const { target } = r;
  const named = namer(d);
  const theirs = notAgentsToChange(d, target, nothing); if (theirs) return theirs;
  const kind = target.agentKind;
  const agent = AGENT_META[kind].label;

  const o: { model?: string | null; effort?: string | null; fastMode?: boolean } = {};
  const said: string[] = [];
  const { model, effort, fastMode } = args.value;
  if (model !== undefined) {
    if (model.toLowerCase() === "default") { o.model = null; said.push(`model: ${agent}'s default`); }
    else {
      const placed = await d.placeModel(target, model, kind);
      if (!placed.ok) return err(`${placed.message} ${nothing}`);
      if (placed.choice.kind !== kind)
        return err(`refused: "${model}" runs on ${AGENT_META[placed.choice.kind].label}, and this session runs on ${agent}. Switching a session's agent is the user's: ask them to pick it in the prompter, or open a new session on it with session_open. ${nothing}`);
      o.model = placed.choice.model; said.push(`model: ${placed.choice.label}`);
    }
  }
  if (effort !== undefined) {
    if (!AGENT_TAKES_EFFORT[kind]) return err(`refused: ${agent} takes no reasoning level from Realm. ${nothing}`);
    o.effort = effort === "default" ? null : effort; said.push(`reasoning: ${effort}`);
  }
  if (fastMode !== undefined) { o.fastMode = fastMode; said.push(`fast mode ${fastMode ? "on" : "off"}`); }

  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "session_set_model", title: `Session ${named(target)}${where(r)}: ${said.join(", ")}`,
    input: { sessionId: target.id, ...o, ...(where(r) ? { space: r.targetSpace.name } : {}) },
    always: r.targetSpace.id !== r.mine.id || (o.effort !== undefined && !effortLowered(target.effort, o.effort)),
  });
  if (denied) return denied;
  // A model id is one agent's: written onto a session switched to another meanwhile, it names nothing.
  const again = stillSo(d, r, nothing, (now) => (now.agentKind === kind ? null : `session ${named(now)} was switched to ${AGENT_META[now.agentKind].label} while the card was open.`));
  if ("error" in again) return again.error;
  const before = { model: target.model, effort: target.effort, fastMode: target.fastMode };
  await d.service.setOptions(target.id, o);
  d.rpc.broadcast("items.changed", { spaceId: target.spaceId });
  return ok(`Session ${named(target)}${where(r)} now runs with ${said.join(", ")}, from its next turn. It had model ${before.model ?? "default"}, reasoning ${before.effort ?? "default"}, fast mode ${before.fastMode ? "on" : "off"}.`);
}
