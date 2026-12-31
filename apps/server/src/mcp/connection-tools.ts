import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { AskCardSchema, McpServerNameSchema, McpTransportSchema, type McpServer } from "@realm/contracts";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import { previewArgs, previewUrl, previewValue } from "../import/mcp-servers";
import type { RpcServer } from "../rpc/server";
import { RpcError } from "../store/rows";
import type { WorkspaceToolGroup } from "../workspace/agent-tools";
import { askCard, refuseUnlessPersonTurn, requirePersonTurnAndCard, type AgentWriteCardDeps, type AgentWriteGateDeps } from "./agent-gate";
import type { ProviderCallContext } from "./gateway";
import { REDACTED } from "./redact";
import type { McpService } from "./service";
import { clip, err, ok, parseArgs } from "./tool-result";

/**
 * `connection_list`, `connection_tools`, `connection_test`, `connection_set_enabled` and
 * `connection_add`: the caller's space's MCP servers, as its Connections page shows and changes them.
 * A connection another space defined reads exactly like one that does not exist.
 *
 * Nothing here says a secret. A connection is told by its name, transport, state and the NAMES of its
 * keys; never a key's value, its address or its command line, since vendors put keys in both.
 *
 * Switching and adding take a turn the person started and their card unless the session is on Full
 * access. Adding never takes a key in its arguments, which the session's own record keeps: the agent
 * names the keys it needs, and the person types their values into Realm's own masked card, which hands
 * them to the connection and never back to the agent.
 */
export type ConnectionToolsDeps = AgentWriteGateDeps & AgentWriteCardDeps & {
  mcp: Pick<McpService, "list" | "add" | "setEnabled" | "test">;
  broker: Pick<BrowserPermissionBroker, "gate" | "ask">;
  /** Tell this space's sessions their tool list changed (`McpGateway.notifyPolicyChanged`). */
  policyChanged(spaceId: string): void;
  rpc: Pick<RpcServer, "broadcast">;
};

const CONNECTION_ARG = { connection: { type: "string", description: "the connection's name or id, as connection_list shows it" } };

const ConnectionArgs = z.object({ connection: z.string().min(1) }).strict();
const ToolsArgs = z.object({ connection: z.string().min(1).optional() }).strict();
const SetEnabledArgs = z.object({ connection: z.string().min(1), enabled: z.boolean() }).strict();
const KeyName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,199}$/, "a key's name is letters, digits, _ and -");
const AddArgs = z.object({
  name: McpServerNameSchema,
  transport: McpTransportSchema,
  command: z.string().trim().min(1).max(1000).optional(),
  args: z.array(z.string().max(2000)).max(100).optional(),
  url: z.string().url().max(2000).optional(),
  keys: z.array(KeyName).min(1).max(16).optional(),
}).strict();

const TOOLS: Tool[] = [
  {
    name: "connection_list",
    description: "This space's connections (the user's MCP servers): each one's name, id, transport, whether it is on here, whether it is connected or signed in, and the names of the keys it holds. Never a key's value, address or command line. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "connection_tools",
    description: "The tools a connection offered when it last connected, by name and description, and which this space has switched off. Without `connection`, every connection on in this space. Read-only.",
    inputSchema: { type: "object", properties: { connection: { type: "string", description: "one connection's name or id; default every one on in this space" } }, additionalProperties: false },
  },
  {
    name: "connection_test",
    description: "Reach a connection now, as the Connections page's Test does: start its command or call its address with its stored keys, and say whether it answered. Only a connection on in this space. Changes nothing.",
    inputSchema: { type: "object", properties: CONNECTION_ARG, required: ["connection"], additionalProperties: false },
  },
  {
    name: "connection_set_enabled",
    description: "Turn a connection on or off in this space, as its switch on the Connections page does; its tools appear or go for this space's sessions. Only in a turn the user started; the user sees a card first unless you are on Full access.",
    inputSchema: {
      type: "object",
      properties: { ...CONNECTION_ARG, enabled: { type: "boolean", description: "true to turn it on here, false to turn it off" } },
      required: ["connection", "enabled"],
      additionalProperties: false,
    },
  },
  {
    name: "connection_add",
    description: "Add an MCP server to this space's connections, on in this space. stdio takes `command` and `args`; http and sse take `url`. Never put a key in any argument: name the environment variables (stdio) or headers (http, sse) it needs in `keys`, and Realm asks the user to type their values on its own masked card, which never shows them to you. An argument or address that looks like it holds a key is refused. Only in a turn the user started; the user sees a card first unless you are on Full access. A server that signs in with OAuth is signed in to by the user on the Connections page.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "what to call it: letters, digits, _ and -; its tools arrive as <name>__<tool>" },
        transport: { type: "string", enum: ["stdio", "http", "sse"] },
        command: { type: "string", description: "stdio: the program to run, such as npx" },
        args: { type: "array", items: { type: "string" }, description: "stdio: its arguments, without any key" },
        url: { type: "string", description: "http or sse: the server's address, without any key in it" },
        keys: { type: "array", items: { type: "string" }, description: "the names of the environment variables or headers the user fills in, such as GITHUB_TOKEN or Authorization" },
      },
      required: ["name", "transport"],
      additionalProperties: false,
    },
  },
];

export function createConnectionTools(d: ConnectionToolsDeps): WorkspaceToolGroup {
  return {
    tools: TOOLS,
    handlers: {
      connection_list: async (ctx) => list(d, ctx),
      connection_tools: async (ctx, raw) => tools(d, ctx, raw),
      connection_test: async (ctx, raw) => test(d, ctx, raw),
      connection_set_enabled: async (ctx, raw) => setEnabled(d, ctx, raw),
      connection_add: async (ctx, raw) => add(d, ctx, raw),
    },
  };
}

/** The connection a name or id means, among this space's only. */
function connectionIn(d: ConnectionToolsDeps, ctx: ProviderCallContext, ref: string, nothing: string): { server: McpServer } | { error: CallToolResult } {
  const server = d.mcp.list(ctx.spaceId).servers.find((s) => s.id === ref || s.name === ref);
  if (!server) return { error: err(`no connection ${ref} in this space; connection_list shows each one's name and id.${nothing ? ` ${nothing}` : ""}`) };
  return { server };
}

function state(s: McpServer): string {
  if (s.oauthStatus === "reconnect_needed") return "needs the user to sign in again on the Connections page";
  if (s.authKind === "oauth" && s.oauthStatus === "unconfigured") return "not signed in; the user signs in on the Connections page";
  if (s.status === "connected") return `connected, ${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`;
  if (s.status === "error" || s.status === "circuit_open") return "failing to connect";
  return "connects on first use";
}

function describeConnection(s: McpServer): string {
  const keys = [...s.envKeys, ...s.headerKeys];
  return `- ${s.name} — id ${s.id}, ${s.transport}, ${s.enabled ? `on in this space, ${state(s)}` : "off in this space"}${keys.length ? `, keys set: ${keys.join(", ")}` : ""}`;
}

function list(d: ConnectionToolsDeps, ctx: ProviderCallContext): CallToolResult {
  const servers = d.mcp.list(ctx.spaceId).servers;
  if (servers.length === 0) return ok("This space has no connections. connection_add adds one, or the user adds it on the Connections page.");
  return ok([`Connections in this space (${servers.length}):`, ...servers.map(describeConnection)].join("\n"));
}

function toolsOf(s: McpServer): string[] {
  if (s.tools.length === 0) return [`${s.name}: no tools seen yet; it lists them once it connects (connection_test reaches it now).`];
  const off = (name: string) => s.allowedTools !== null && !s.allowedTools.includes(name);
  return [`${s.name} — call each as \`${s.name}__<tool>\`:`, ...s.tools.map((t) => `- ${t.name} — ${clip(t.description.replace(/\s+/g, " ").trim(), 300)}${off(t.name) ? " (switched off in this space)" : ""}`)];
}

function tools(d: ConnectionToolsDeps, ctx: ProviderCallContext, raw: unknown): CallToolResult {
  const args = parseArgs(ToolsArgs, raw ?? {}); if ("error" in args) return args.error;
  if (args.value.connection) {
    const found = connectionIn(d, ctx, args.value.connection, ""); if ("error" in found) return found.error;
    return ok(toolsOf(found.server).join("\n"));
  }
  const on = d.mcp.list(ctx.spaceId).servers.filter((s) => s.enabled);
  if (on.length === 0) return ok("No connection is on in this space.");
  return ok(on.map((s) => toolsOf(s).join("\n")).join("\n\n"));
}

async function test(d: ConnectionToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(ConnectionArgs, raw ?? {}); if ("error" in args) return args.error;
  const found = connectionIn(d, ctx, args.value.connection, ""); if ("error" in found) return found.error;
  const { server } = found;
  if (!server.enabled) return err(`${server.name} is off in this space, so it is not tested here; connection_set_enabled turns it on.`);
  const r = await d.mcp.test(server.id);
  return ok(`${server.name}: ${r.reached ? "answered" : "did not answer"} — ${r.detail}`);
}

async function setEnabled(d: ConnectionToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(SetEnabledArgs, raw ?? {}); if ("error" in args) return args.error;
  const { enabled } = args.value;
  const found = connectionIn(d, ctx, args.value.connection, "Nothing changed."); if ("error" in found) return found.error;
  const { server } = found;
  const word = enabled ? "on" : "off";
  if (server.enabled === enabled) return ok(`${server.name} is already ${word} in this space.`);
  const refused = await requirePersonTurnAndCard(d, ctx.sessionId,
    { rule: "Connections are switched", where: "this chat", nothing: "Nothing changed." },
    { toolKey: "connection_set_enabled", title: `Turn ${word} the connection ${server.name} in this space`, input: { connectionId: server.id, name: server.name, enabled } });
  if (refused) return refused;
  d.mcp.setEnabled(ctx.spaceId, server.id, enabled);
  d.policyChanged(ctx.spaceId);
  d.rpc.broadcast("mcp.changed", {});
  return ok(`Turned ${server.name} ${word} in this space.${enabled ? ` Its tools arrive as \`${server.name}__<tool>\`.` : ""}`);
}

/** Which of the arguments looks like it holds a key, by the import preview's rules, or null. */
function keyIn(a: { command?: string; args?: string[]; url?: string }): string | null {
  if (a.command && previewValue(a.command).includes(REDACTED)) return "command";
  if (a.args && previewArgs(a.args).some((x) => x.includes(REDACTED))) return "args";
  if (a.url && previewUrl(a.url).includes(REDACTED)) return "url";
  return null;
}

async function add(d: ConnectionToolsDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(AddArgs, raw ?? {}); if ("error" in args) return args.error;
  const { name, transport, command, url } = args.value;
  const argv = args.value.args ?? [];
  const keys = [...new Set(args.value.keys ?? [])];
  const nothing = "Nothing was added.";
  if (transport === "stdio" ? !command || url : !url || command || argv.length > 0) {
    return err(`a ${transport} connection takes ${transport === "stdio" ? "`command` (and `args`), not `url`" : "`url`, not `command` or `args`"}. ${nothing}`);
  }
  const holdsKey = keyIn({ command, args: argv, url });
  if (holdsKey) {
    return err(`refused: \`${holdsKey}\` looks like it holds a key, and a key in your arguments stays in this session's record. Name it in \`keys\` instead, or ask the user to add this server on the space's Connections page, where they type it into Realm. ${nothing}`);
  }
  if (d.mcp.list(ctx.spaceId).servers.some((s) => s.name === name)) return err(`a connection named ${name} is already here; connection_list shows it. ${nothing}`);
  const notTheirs = refuseUnlessPersonTurn(d, ctx.sessionId, { rule: "Connections are added", where: "this chat", nothing });
  if (notTheirs) return notTheirs;
  const where = transport === "stdio" ? command! : previewUrl(url!);
  // Always covers this exact command line or address, never another server the agent adds later.
  const denied = await askCard(d, ctx.sessionId, {
    toolKey: `connection_add:${JSON.stringify(transport === "stdio" ? [transport, command, ...argv] : [transport, url])}`,
    toolName: "connection_add",
    title: `Add the connection ${name} (${where}) to this space${keys.length ? `, with ${keys.join(", ")} for you to fill in` : ""}`,
    input: { name, transport, ...(command ? { command, args: argv } : { url }), keys },
  });
  if (denied) return denied;

  let secrets: Record<string, string> = {};
  if (keys.length > 0) {
    const kind = transport === "stdio" ? "environment variable" : "header";
    const card = AskCardSchema.parse({
      asker: { kind: "server", name }, mode: "form",
      message: `Type the keys for ${name}. Realm keeps them with the connection and never shows them to the agent.`,
      questions: keys.map((k) => ({ id: k, prompt: k, detail: `the ${kind} ${name} needs`, kind: "text", secret: true, required: true })),
    });
    const outcome = await d.broker.ask(ctx.sessionId, card, { toolName: "connection_add", title: `Keys for ${name}` });
    if (outcome.outcome !== "answered") return err(`the user did not fill in ${name}'s keys. ${nothing} They can add it on the space's Connections page.`);
    secrets = Object.fromEntries(keys.map((k) => [k, String(outcome.answers[k] ?? "")]));
  }

  let added: McpServer;
  try {
    added = d.mcp.add({ name, transport, ...(transport === "stdio" ? { command, args: argv, env: secrets } : { url, headers: secrets }) }, ctx.spaceId);
  } catch (e) {
    if (e instanceof RpcError) return err(`${e.message}. ${nothing}`);
    throw e;
  }
  d.policyChanged(ctx.spaceId);
  d.rpc.broadcast("mcp.changed", {});
  return ok(`Added the connection ${name} (id ${added.id}), on in this space. Its tools arrive as \`${name}__<tool>\` once it connects; connection_test reaches it now. If it signs in with OAuth, the user signs in on the Connections page.`);
}
