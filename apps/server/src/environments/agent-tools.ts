import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Environment, WorktreeStatus } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { err, ok, parseArgs } from "../mcp/tool-result";
import { askCard, refuseUnlessPersonTurn, type AgentWriteCardDeps, type AgentWriteGateDeps } from "../mcp/agent-gate";
import type { RpcServer } from "../rpc/server";
import { RpcError } from "../store/rows";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import type { EnvironmentService } from "./service";

/**
 * `environment_list`, `worktree_create`, `worktree_status` and `worktree_remove`: the checkouts of the
 * caller's space, as the workspace selector's "New worktree…" and "Remove worktree" reach them. Only
 * the caller's own space; another space's environment reads exactly like one that does not exist.
 *
 * Everything goes through `EnvironmentService`, so removal keeps its rules: only a worktree Realm made,
 * never the primary checkout or a linked folder, never while a session still works there, and a dirty
 * tree or unpushed commits only with an acknowledgement of exactly what git reports. Here that
 * acknowledgement is `force`, and the counts it carries are the ones the card showed, so a tree that
 * moved while the card was up is refused. Removing asks for a turn the person started and shows a card
 * unless the session is on Full access; a removal that throws work away shows it even then.
 */
export type EnvironmentToolsDeps = AgentWriteGateDeps & AgentWriteCardDeps & {
  environments: Pick<EnvironmentService, "list" | "blocker" | "createWorktree" | "worktreeStatus" | "removeWorktree">;
  rpc: Pick<RpcServer, "broadcast">;
};

const CreateArgs = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  from: z.string().min(1).optional(),
  base: z.string().trim().min(1).max(250).optional(),
}).strict();
const StatusArgs = z.object({ environmentId: z.string().min(1) }).strict();
const RemoveArgs = z.object({ environmentId: z.string().min(1), force: z.boolean().optional(), deleteBranch: z.boolean().optional() }).strict();

const ENV_ARG = { environmentId: { type: "string", description: "the checkout's id, as environment_list shows it" } };

const TOOLS: Tool[] = [
  {
    name: "environment_list",
    description: "This space's checkouts: its primary checkout, any linked project folder, and every worktree Realm made, each with its id, kind, branch and path. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "worktree_create",
    description: "Make a new git worktree of this space on a branch of its own, as the workspace selector's New worktree… does. It starts at the HEAD of `from` (default the space's primary checkout), or at `base` when given. The space's folder must be a git repository with a commit.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "what the work is; names the folder and the realm/… branch" },
        from: { type: "string", description: "the environmentId to branch off, from environment_list; default the primary checkout" },
        base: { type: "string", description: "a branch or commit there to start from; default its HEAD" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "worktree_status",
    description: "What removing a worktree would lose (uncommitted files, and commits no other branch or remote has) and whether it can be removed at all. Read-only.",
    inputSchema: { type: "object", properties: ENV_ARG, required: ["environmentId"], additionalProperties: false },
  },
  {
    name: "worktree_remove",
    description: "Take a worktree Realm made off disk and, unless `deleteBranch` is false, delete its branch. Never the primary checkout, a linked folder, or a worktree a session still works in. Uncommitted files or unpushed commits are refused unless `force` is true. Only in a turn the user started; the user sees a card first unless you are on Full access, and always when `force` throws work away.",
    inputSchema: {
      type: "object",
      properties: {
        ...ENV_ARG,
        force: { type: "boolean", description: "remove it even though worktree_status says work would be lost" },
        deleteBranch: { type: "boolean", description: "false keeps the branch and every commit on it (default true)" },
      },
      required: ["environmentId"],
      additionalProperties: false,
    },
  },
];

export function createEnvironmentTools(d: EnvironmentToolsDeps): WorkspaceToolGroup {
  return {
    tools: TOOLS,
    handlers: {
      environment_list: async (ctx) => list(d, ctx),
      worktree_create: async (ctx, raw) => create(d, ctx, raw),
      worktree_status: async (ctx, raw) => status(d, ctx, raw),
      worktree_remove: async (ctx, raw) => remove(d, ctx, raw),
    },
  };
}

/** The environment an id names, looked up among this space's only. */
function envIn(d: EnvironmentToolsDeps, ctx: ProviderCallContext, id: string, nothing: string): { env: Environment } | { error: CallToolResult } {
  const env = d.environments.list(ctx.spaceId).find((e) => e.id === id);
  if (!env) return { error: err(`no environment ${id} in this space; environment_list shows each one's id.${nothing ? ` ${nothing}` : ""}`) };
  return { env };
}

const describeEnv = (e: Environment): string => `- ${e.kind} — environmentId ${e.id}${e.branch ? `, branch ${e.branch}` : ""}, ${e.path}`;

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;

/** What this removal throws away, in words, or null when it loses nothing. A kept branch keeps its commits. */
function loss(s: Pick<WorktreeStatus, "dirtyFiles" | "unpushedCommits">, deleteBranch: boolean): string | null {
  const parts = [
    ...(s.dirtyFiles > 0 ? [count(s.dirtyFiles, "uncommitted file")] : []),
    ...(deleteBranch && s.unpushedCommits > 0 ? [count(s.unpushedCommits, "unpushed commit")] : []),
  ];
  return parts.length ? parts.join(" and ") : null;
}

function list(d: EnvironmentToolsDeps, ctx: ProviderCallContext): CallToolResult {
  const rows = d.environments.list(ctx.spaceId);
  if (rows.length === 0) return ok("This space has no checkouts yet; its first session makes the primary one.");
  return ok([`Checkouts in this space (${rows.length}):`, ...rows.map(describeEnv)].join("\n"));
}

async function create(d: EnvironmentToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(CreateArgs, raw ?? {}); if ("error" in args) return args.error;
  const { title, from, base } = args.value;
  let env: Environment;
  try {
    env = await d.environments.createWorktree({ spaceId: ctx.spaceId, title: title ?? null, from: from ?? null, base: base ?? null });
  } catch (e) {
    if (e instanceof RpcError) return err(`${e.message}. Nothing was made.`);
    throw e;
  }
  d.rpc.broadcast("environments.changed", { spaceId: ctx.spaceId });
  return ok(`Made the worktree ${env.branch} at ${env.path} (environmentId ${env.id}). It shows in the workspace selector.`);
}

async function status(d: EnvironmentToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(StatusArgs, raw ?? {}); if ("error" in args) return args.error;
  const found = envIn(d, ctx, args.value.environmentId, ""); if ("error" in found) return found.error;
  const { env } = found;
  const s = await d.environments.worktreeStatus(env.id);
  const blocked = d.environments.blocker(env);
  const lines = [describeEnv(env)];
  if (!s.present) lines.push("  its folder is already gone; removing it only tidies git's record");
  lines.push(`  ${loss(s, true) ?? "nothing uncommitted and no unpushed commits"}`);
  lines.push(blocked ? `  not removable: ${blocked.message}` : "  removable with worktree_remove");
  return ok(lines.join("\n"));
}

async function remove(d: EnvironmentToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(RemoveArgs, raw ?? {}); if ("error" in args) return args.error;
  const { environmentId, force = false, deleteBranch = true } = args.value;
  const found = envIn(d, ctx, environmentId, "Nothing was removed."); if ("error" in found) return found.error;
  const { env } = found;
  const blocked = d.environments.blocker(env);
  if (blocked) return err(`refused: ${blocked.message}. Nothing was removed.`);
  const notTheirs = refuseUnlessPersonTurn(d, ctx.sessionId, { rule: "Worktrees are removed", where: "this chat", nothing: "Nothing was removed." });
  if (notTheirs) return notTheirs;

  const s = await d.environments.worktreeStatus(env.id);
  const lost = loss(s, deleteBranch);
  if (lost && !force) return err(`refused: removing it would lose ${lost}. Commit or push them first, pass deleteBranch: false to keep the commits, or pass force: true to throw them away. Nothing was removed.`);
  const name = env.branch ?? env.path;
  const denied = await askCard(d, ctx.sessionId, {
    toolKey: "worktree_remove",
    title: `Remove the worktree ${name} (${env.path})${lost ? `, discarding ${lost}` : ""}`,
    input: { environmentId: env.id, path: env.path, branch: env.branch, deleteBranch, dirtyFiles: s.dirtyFiles, unpushedCommits: s.unpushedCommits },
    always: lost !== null,
  });
  if (denied) return denied;
  try {
    await d.environments.removeWorktree(env.id, lost ? { dirtyFiles: s.dirtyFiles, unpushedCommits: s.unpushedCommits } : null, { deleteBranch });
  } catch (e) {
    if (e instanceof RpcError) return err(`${e.message}. Nothing was removed.`);
    throw e;
  }
  d.rpc.broadcast("environments.changed", { spaceId: ctx.spaceId });
  return ok(`Removed the worktree ${name}${deleteBranch && env.branch ? " and its branch" : ""}.`);
}
