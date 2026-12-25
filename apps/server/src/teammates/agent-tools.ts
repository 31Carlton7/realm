import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { EFFORT_LEVELS, TEAMMATE_COLORS, TEAMMATE_PERMISSION_MODES, TEAMMATE_SHAPES, TEAM_BOARD_TOOL, TEAM_BOARD_UPDATE_TOOL, TEAM_LIST_TOOL, TEAM_MESSAGE_TOOL, TEAM_SET_ACCESS_TOOL, TEAMMATE_ARCHIVE_TOOL, TEAMMATE_CREATE_TOOL, TEAMMATE_GET_TOOL, TEAMMATE_REORDER_TOOL, TEAMMATE_RUN_CLOCK_TOOL, TEAMMATE_SET_LEAD_TOOL, TEAMMATE_SESSIONS_TOOL, TEAMMATE_UPDATE_TOOL, TEAMMATES_PROVIDER_NAME, SPACE_TEAMS_TOOL } from "@realm/contracts";
import type { ProviderCallContext, RealmToolProvider } from "../mcp/gateway";
import { err } from "../mcp/tool-result";
import type { TeamBoard } from "./board";
import type { TeammatesStore } from "./store";
import type { TeamManageTools } from "./manage";
import { SPACE_ARG, SPACE_TEAMS, type CrossSpaceTeamTools } from "./cross-space";
import type { TeammatesService } from "./service";

/** The Add a teammate sheet's fields, as `teammate_create` and `teammate_update` take them. */
const TEAMMATE_FIELDS = {
  name: { type: "string", description: "its name, as the Team list shows it" },
  brief: { type: "string", description: "what it does, in the person's words: its chat starts with it" },
  handle: { type: "string", description: "how it is addressed, e.g. \"design-engineer\"; from the name when a new one leaves it out" },
  icon: { type: "object", properties: { shape: { type: "string", enum: [...TEAMMATE_SHAPES] }, color: { type: "string", enum: [...TEAMMATE_COLORS] } }, required: ["shape", "color"], additionalProperties: false },
  agentKind: { type: "string", description: "its engine: \"claude\", \"codex\", \"acp:gemini\"…; Claude when left out" },
  model: { type: ["string", "null"], description: "a model id its engine has, or null for the engine's default" },
  effort: { type: ["string", "null"], enum: [...EFFORT_LEVELS, null], description: "reasoning effort, or null for the default" },
  permissionMode: { type: "string", enum: [...TEAMMATE_PERMISSION_MODES], description: "its access, never more than yours: \"default\" (Ask each time), \"acceptEdits\", \"bypassPermissions\" (Full access), \"plan\" or \"ask\"" },
  folder: { type: ["string", "null"], description: "where it works: an absolute folder or one under ~/; null for the space's own" },
  lead: { type: "boolean", description: "make it the space's Lead" },
  group: { type: ["string", "null"], description: "the Team list section it sits in, or null for the top" },
  schedule: {
    type: ["object", "null"], description: "its clock: a cron, what it says when it fires, and whether it is on; null removes it",
    properties: { cron: { type: "string" }, prompt: { type: "string" }, enabled: { type: "boolean" } }, additionalProperties: false,
  },
};

const TOOLS: Tool[] = [
  {
    name: TEAM_LIST_TOOL,
    description: [
      "The teammates in this space: each one's handle, what it does, whether it is the Lead, whether it is idle, working or needs the person, the task it is on, its model, and what it cost today. Read-only.",
      "Under each, how it is set up: its id, engine and model id, effort, access, folder, group, clock (cron, next run or paused), and its chat's session id. `archived: true` lists the archived teammates instead.",
      "`query` finds who owns something: a few words, matched against each one's handle, name and brief, best match first. A list of more than eight is one line each, and teammate_get reads one in full.",
      "`space` (an id or name) lists another space's team instead: only the Lead, in its own chat.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "a few words of the work or the name you are looking for, e.g. \"release notes\"" }, archived: { type: "boolean", description: "list the archived teammates instead of the current ones" }, space: SPACE_ARG },
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_GET_TOOL,
    description: "One teammate in full: how it is set up, its whole brief, what its clock says, what it costs today and over 7 and 30 days (its chat, its task sessions, who woke it, the new text its chat took in), and its newest task sessions. Finds archived teammates too. Read-only.",
    inputSchema: {
      type: "object",
      properties: { to: { type: "string", description: "its handle, e.g. \"cto\", or \"lead\"" } },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_SESSIONS_TOOL,
    description: "The task sessions a teammate started, newest first: each one's title, session id, state, when it was last active, and what came of it (a PR, a release, a failure). session_read reads one. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "its handle, e.g. \"cto\", or \"lead\"" },
        limit: { type: "number", description: "how many, newest first (default 20)" },
      },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_CREATE_TOOL,
    description: [
      "Add a teammate to this space when the person asks: its name and brief, and any of its engine, model, effort, access, folder, group, Lead and clock.",
      "Only the space's Lead in its own chat, or one of the person's own sessions, and only in a turn the person started. You cannot give it more access than you have.",
      "The person approves it on a card unless you are on Full access. Answers with its id, handle, folder and chat.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: TEAMMATE_FIELDS,
      required: ["name", "brief"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_UPDATE_TOOL,
    description: [
      "Change a teammate when the person asks: any of its name, handle, brief, icon, engine, model, effort, access, folder, group, Lead and clock. Fields left out keep their value.",
      "The same rules as teammate_create. A change that lowers its model or effort always asks the person on a card, even on Full access, saying from what to what.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "its handle, e.g. \"scout\", or \"lead\"" },
        ...TEAMMATE_FIELDS,
      },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_ARCHIVE_TOOL,
    description: [
      "Archive a teammate when the person asks: it leaves the Team list and the team tools, an archived Lead leaves the space with none, and its clock stops. Its sessions stay. `archived: false` brings it back.",
      "The same rules as teammate_create: the Lead in its own chat or one of the person's sessions, in a turn the person started, on a card unless you are on Full access.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "its handle, e.g. \"scout\"; archived teammates are found too" },
        archived: { type: "boolean", description: "false brings an archived teammate back; true when left out" },
      },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_SET_LEAD_TOOL,
    description: [
      "Make a teammate the space's Lead when the person asks, or leave the space with none (`to: null`).",
      "Only the Lead in its own chat or one of the person's sessions, in a turn the person started: a teammate cannot make itself the Lead. On a card unless you are on Full access.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { to: { type: ["string", "null"], description: "its handle, e.g. \"cto\", or null for no Lead" } },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_REORDER_TOOL,
    description: [
      "Set the Team list's order and sections when the person asks: every teammate on it, top to bottom, each with the section it sits in (none for the top).",
      "The Lead in its own chat or one of the person's sessions, in a turn the person started. No card: it only moves rows.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        order: {
          type: "array", description: "every teammate on the Team list, top to bottom",
          items: {
            type: "object",
            properties: { handle: { type: "string" }, group: { type: ["string", "null"], description: "its section, or null for the top" } },
            required: ["handle"], additionalProperties: false,
          },
        },
      },
      required: ["order"],
      additionalProperties: false,
    },
  },
  {
    name: TEAMMATE_RUN_CLOCK_TOOL,
    description: [
      "Fire a teammate's clock now, as Run now on its page does: its clock's prompt becomes a turn in its chat, and its next scheduled run stays where it was.",
      "The Lead in its own chat or one of the person's sessions, in a turn the person started, on a card unless you are on Full access.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { to: { type: "string", description: "its handle, e.g. \"polish\"" } },
      required: ["to"],
      additionalProperties: false,
    },
  },
  {
    name: TEAM_MESSAGE_TOOL,
    description: [
      "Message a teammate: your message becomes a turn in its own chat, marked as from you, after the turn it is on. Use it to ask a teammate something or to hand it work that is its to do.",
      "`to` is its handle (\"cto\" or \"@cto\"), or \"lead\" for the space's Lead. Without `wait` you go on at once, and it answers in its own chat (or messages you back).",
      "With `wait: true` this call holds until it has answered and returns its reply — only when you cannot go on without it. Waiting on yourself, or on a teammate that is waiting on you, is refused.",
      "`kind: \"fyi\"` is for something it should know and need not act on: it wakes nobody, and the teammate reads it at the top of its next turn.",
      "`space` reaches a teammate in another space of this profile: only the Lead, in its own chat, in a turn the person started.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "a teammate's handle, e.g. \"cto\", or \"lead\"" },
        message: { type: "string", description: "what you want, in plain words, with what it needs to know" },
        kind: { type: "string", enum: ["ask", "fyi"], description: "\"ask\" (the default) wakes it for a turn; \"fyi\" waits for its next one, and cannot be used with wait" },
        wait: { type: "boolean", description: "hold until it answers, and return the answer" },
        space: { ...SPACE_ARG, description: `${SPACE_ARG.description}; only in a turn the person started, on a card unless you are on Full access` },
      },
      required: ["to", "message"],
      additionalProperties: false,
    },
  },
  {
    name: TEAM_BOARD_TOOL,
    description: [
      "Where this space's work stands, a line a row: each open pull request a teammate's session opened, and other work put on the board. Each line has its row number, state, owner, who acts next, the last verdict with the commit it was given at, a note, and how long it has stood so.",
      "Realm keeps the checks, conflicts, drafts and merges up to date by itself. Read it instead of asking a teammate. Read-only.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { filter: { type: "string", enum: ["mine", "next", "all"], description: "\"mine\": what you own; \"next\": what waits for you; \"all\": what merged, closed or was done in the last 7 days too. Every open row when left out" } },
      additionalProperties: false,
    },
  },
  {
    name: TEAM_BOARD_UPDATE_TOOL,
    description: [
      "Change one row of the team board, or add one: a `pr` or a `title` that is not on it yet makes a row, owned by you unless you say otherwise. Fields left out keep their value.",
      "Naming somebody as `next` wakes them with the row, so handing a pull request to review, or back with \"needs fixes\", is this one call and no message.",
      "The owner is woken by itself when checks fail or the branch conflicts, and `next` when every check passes.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        row: { type: "integer", description: "the row's number, as team_board shows it" },
        pr: { type: ["string", "integer"], description: "or its pull request: a number, owner/repo#number or a URL" },
        title: { type: "string", description: "or, for new work without a pull request, what it is" },
        owner: { type: "string", description: "the handle of the teammate whose work it is" },
        next: { type: ["string", "null"], description: "who has to act now: a handle, \"owner\", \"person\" (woken by nothing; it waits for them), or null for nobody. With \"needs fixes\" it is the owner unless you say otherwise" },
        verdict: { type: ["string", "null"], enum: ["ready", "needs fixes", null], description: "your review's outcome, or null to take it back" },
        head: { type: "string", description: "the commit you reviewed, for a verdict; its newest when left out. A later push makes the verdict out of date" },
        note: { type: ["string", "null"], description: "one line the next one needs, or null to clear it" },
        done: { type: "boolean", description: "true takes the row off the open list; false puts it back. A merged or closed pull request leaves by itself" },
      },
      additionalProperties: false,
    },
  },
  {
    name: TEAM_SET_ACCESS_TOOL,
    description: [
      "Set a teammate's access (its permission mode, for its chat and its task sessions) when the person asks you to. Only the space's Lead, in its own chat, can use it, and only in a turn the person started:",
      "a turn started by a teammate's message, a schedule, another session or Realm is refused. You cannot give more access than you have now, yourself included, and the read-only modes are not set here. When other agents' FYIs came with the turn, the person answers a card first.",
      "Each change writes a line in your chat and in the teammate's saying what you changed, with an Undo for the person. A refused call changes nothing and says why.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "a teammate's handle, e.g. \"polish\", or \"lead\" for yourself" },
        mode: { type: "string", enum: ["default", "acceptEdits", "bypassPermissions"], description: "\"default\" (Ask each time), \"acceptEdits\" (Accept edits) or \"bypassPermissions\" (Full access)" },
      },
      required: ["to", "mode"],
      additionalProperties: false,
    },
  },
  SPACE_TEAMS,
];

/**
 * The `realm-team` provider: `team_list`, `teammate_get`, `teammate_sessions`, `teammate_create`, `teammate_update`,
 * `teammate_archive`, `teammate_set_lead`, `teammate_reorder`, `teammate_run_clock`, `team_message`, `team_board`, `team_board_update`, `team_set_access` and `space_teams`, in every session of a
 * space that has teammates — theirs and the person's own, so "ask @cto" works from anywhere in the
 * space. `team_set_access` refuses every caller but the Lead in a turn the person started.
 */
export function createTeammatesProvider(d: {
  store: Pick<TeammatesStore, "hasAny">;
  teammates: Pick<TeammatesService, "teamList" | "teammateGet" | "teammateSessions" | "teamMessage" | "teamSetAccess">;
  manage: Pick<TeamManageTools, "create" | "update" | "archive" | "setLead" | "reorder" | "runClock">;
  across: Pick<CrossSpaceTeamTools, "teamList" | "teamMessage" | "spaceTeams">;
  board: () => Pick<TeamBoard, "read" | "update">;
  mcp: { providerEnabled(spaceId: string, name: string): boolean };
}): RealmToolProvider {
  return {
    name: TEAMMATES_PROVIDER_NAME,
    listsIn: (spaceId) => d.store.hasAny(spaceId),
    async tools(ctx: ProviderCallContext): Promise<Tool[]> {
      return d.mcp.providerEnabled(ctx.spaceId, TEAMMATES_PROVIDER_NAME) && d.store.hasAny(ctx.spaceId) ? TOOLS : [];
    },
    async call(ctx: ProviderCallContext, tool: string, args: unknown): Promise<CallToolResult> {
      if (!d.mcp.providerEnabled(ctx.spaceId, TEAMMATES_PROVIDER_NAME))
        return err(`the ${TEAMMATES_PROVIDER_NAME} tools are off for this space — mcp.setProviderEnabled turns them back on.`);
      try {
        switch (tool) {
          case TEAM_LIST_TOOL: return await d.across.teamList(ctx, args);
          case TEAMMATE_GET_TOOL: return await d.teammates.teammateGet(ctx, args);
          case TEAMMATE_SESSIONS_TOOL: return await d.teammates.teammateSessions(ctx, args);
          case TEAMMATE_CREATE_TOOL: return await d.manage.create(ctx, args);
          case TEAMMATE_UPDATE_TOOL: return await d.manage.update(ctx, args);
          case TEAMMATE_ARCHIVE_TOOL: return await d.manage.archive(ctx, args);
          case TEAMMATE_SET_LEAD_TOOL: return await d.manage.setLead(ctx, args);
          case TEAMMATE_REORDER_TOOL: return await d.manage.reorder(ctx, args);
          case TEAMMATE_RUN_CLOCK_TOOL: return await d.manage.runClock(ctx, args);
          case TEAM_MESSAGE_TOOL: return await d.across.teamMessage(ctx, args);
          case TEAM_BOARD_TOOL: return d.board().read(ctx, args);
          case TEAM_BOARD_UPDATE_TOOL: return await d.board().update(ctx, args);
          case TEAM_SET_ACCESS_TOOL: return await d.teammates.teamSetAccess(ctx, args);
          case SPACE_TEAMS_TOOL: return d.across.spaceTeams(ctx, args);
          default: return err(`unknown tool "${tool}" — this provider has: ${TOOLS.map((t) => t.name).join(", ")}`);
        }
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    },
  };
}
