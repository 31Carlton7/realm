import { z } from "zod";
import { AGENT_META } from "./presets";
import { IdSchema } from "./ids";
import { ItemScopeSchema } from "./scoping";
import type { AgentKind } from "./entities";

/**
 * The longest tool name a model API takes: the Claude API's `^[a-zA-Z0-9_-]{1,128}$`. OpenAI's and
 * Gemini's function names stop at 64, and Codex and the Gemini CLI shorten a longer MCP name
 * themselves; the Claude CLI drops a tool whose `mcp__<server>__<tool>` passes 128, without a word.
 */
export const MCP_TOOL_NAME_MAX = 128;

/** The one MCP server every agent is handed: Realm's gateway, which re-exports each server's tools as
 *  `<server>__<tool>`. An engine prefixes those again, so Claude sees `mcp__realm__<server>__<tool>`. */
export const MCP_GATEWAY_SERVER_NAME = "realm";

/** The longest `<server>__<tool>` the gateway lists: what is left of `MCP_TOOL_NAME_MAX` after the
 *  engine's `mcp__realm__`. A longer one is shortened, keeping a hash of the whole (`mcp/gateway.ts`). */
export const MCP_GATEWAY_TOOL_NAME_MAX = MCP_TOOL_NAME_MAX - `mcp__${MCP_GATEWAY_SERVER_NAME}__`.length;

/** How many characters of a hash name a shortened tool. */
export const MCP_TOOL_NAME_HASH_LENGTH = 8;

/** The longest server name: one that still leaves `__` and a shortened tool's hash inside
 *  `MCP_GATEWAY_TOOL_NAME_MAX`, so every tool of every server can be named to every engine. */
export const MCP_SERVER_NAME_MAX = MCP_GATEWAY_TOOL_NAME_MAX - "__".length - MCP_TOOL_NAME_HASH_LENGTH;

/**
 * A server's **name** is the prefix of each of its tools' names on the gateway's wire, so it takes a
 * tool name's characters: letters, digits, `_` and `-`, nothing else — the model APIs' rule — and is
 * as long as still leaves room for a tool (`MCP_SERVER_NAME_MAX`).
 *
 * It is separate from the row's `id` because the user can rename a server, and a rename must not look
 * like a delete-plus-add to the per-space enable sets that point at it.
 */
export const McpServerNameSchema = z.string().min(1).max(MCP_SERVER_NAME_MAX).regex(/^[A-Za-z0-9_][A-Za-z0-9_-]*$/,
  "server name must be letters, digits, underscore or hyphen");

/**
 * How the hub reaches this upstream server. Stored rather than inferred from the URL because a URL
 * alone cannot distinguish `http` from `sse` — both are ordinary HTTP(S) URLs, and the hub needs to pick
 * `StreamableHTTPClientTransport` vs `SSEClientTransport` before it ever makes a request (see
 * `mcp/hub.ts`'s `buildTransport`). Since Plan 9 W3 this is purely an upstream concern: agents never see
 * it, because every agent is handed the gateway's own single `http` entry regardless of what an upstream
 * server speaks.
 */
export const McpTransportSchema = z.enum(["stdio", "http", "sse"]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

/**
 * Where Realm keeps the API keys an MCP server needs, stated plainly because the alternative is a
 * false sense of security.
 *
 * This string is UI copy, not decoration: any surface that takes a secret has to show it. Realm has no
 * Keychain integration and no encryption — the value is in `realm.db` in the clear. That is the same
 * posture as the CLIs Realm drives (`~/.codex/config.toml` and `~/.claude.json` both hold MCP env
 * blocks in plaintext), so it is not *worse* than the status quo; it is simply not a secret store.
 */
export const MCP_SECRET_STORAGE_NOTE =
  "Keys and headers are stored in plain text in Realm's database (~/Realm/realm.db) — not encrypted, not in the Keychain. Anyone who can read that file, or any process running as you, can read them. Realm's CLIs keep their own MCP credentials the same way.";

/** One tool from an upstream server's cached `tools/list` — name and description only. No input
 *  schema: the gateway forwards calls verbatim rather than validating against a cached copy that can
 *  go stale the moment the upstream server changes it.
 *
 *  `view` is the `ui://` resource the tool draws its result in (MCP Apps), and `appOnly` marks a tool
 *  only that view may call, which the agent is never shown. Both absent on every tool that declares
 *  no view, and on every cache written before Realm read them. */
export const McpToolSchema = z.object({ name: z.string(), description: z.string(), view: z.string().optional(), appOnly: z.boolean().optional() });
export type McpTool = z.infer<typeof McpToolSchema>;

/** Where a remote server's OAuth connection stands. `reconnect_needed` is the one state a UI must badge:
 *  it means calls will fail until the user re-authorizes (see the gateway design's refresh-failure path). */
export const McpOauthStatusSchema = z.enum(["unconfigured", "connected", "reconnect_needed"]);
export type McpOauthStatus = z.infer<typeof McpOauthStatusSchema>;

/** How a server's bearer token was obtained: the browser flow, the GitHub CLI's existing sign-in, the
 *  device flow, or a token the user pasted. Says where to go when it stops working. */
export const McpOauthViaSchema = z.enum(["browser", "cli", "device", "token"]);
export type McpOauthVia = z.infer<typeof McpOauthViaSchema>;

/**
 * What the sign-in sheet can offer a server that issues no client on the fly. `provider` is the
 * vendor when Realm knows it (GitHub), matched on the server's host, never its name. `cli.state` is
 * the CLI's own answer, read when asked. `device` is true only while Realm has an app registered for
 * the device flow; otherwise that route is not offered at all. A token and an app of the user's own
 * are always possible, so they need no flag.
 */
export const McpSignInOptionsSchema = z.object({
  provider: z.string().nullable(),
  cli: z.object({ name: z.string(), state: z.enum(["ready", "missing", "signed-out"]) }).nullable(),
  device: z.boolean(),
  /** Where to create a personal access token, and the scopes the server's tools want. */
  token: z.object({ url: z.string(), scopes: z.string() }).nullable(),
});
export type McpSignInOptions = z.infer<typeof McpSignInOptionsSchema>;

/** The hub's live connection state for a server row. `circuit_open` is distinct from `error`: it means
 *  three consecutive failures tripped the breaker, and calls fail fast through a short cool-off, after
 *  which the hub tries the server again by itself — or at once on `mcp.retry` or a row edit. */
export const McpServerStatusSchema = z.enum(["idle", "connected", "error", "circuit_open"]);
export type McpServerStatus = z.infer<typeof McpServerStatusSchema>;

/**
 * One proxied tool call, as `mcp.calls.list` and the `mcp.call` event report it — Realm's own view of
 * the call (Activity), independent of whatever the agent's own transcript recorded for the same call.
 *
 * `resultSummary` is a truncated excerpt, never the full payload — the gateway decides what is safe to
 * keep, not this schema. `argsJson` is the call's arguments as sent upstream, which is why this schema
 * lives beside `McpServer` rather than `session-events.ts`: an MCP tool argument can itself be a secret
 * (an API key passed as a tool parameter, not a header), so a surface rendering this owes the same
 * MCP_SECRET_STORAGE_NOTE honesty as the server editor.
 */
export const McpCallSchema = z.object({
  id: IdSchema,
  sessionId: IdSchema,
  /** Null once the server row that produced this call has been deleted — the log outlives the config. */
  serverId: IdSchema.nullable(),
  serverName: z.string(),
  tool: z.string(),
  argsJson: z.string(),
  resultSummary: z.string(),
  ok: z.boolean(),
  durationMs: z.number().int(),
  ts: z.number().int(),
});
export type McpCall = z.infer<typeof McpCallSchema>;

/**
 * One configured MCP server, as `mcp.list` reports it.
 *
 * **No secret values appear here, ever.** `envKeys` and `headerKeys` name what is set; the values stay
 * in the database and travel only to the agent that was configured to receive them. A settings UI can
 * therefore show "AIRTABLE_API_KEY is set" and offer to replace it, and nothing that is logged,
 * broadcast, or screenshotted can leak the key — including this object. The same holds for OAuth:
 * `oauthStatus` says whether a connection exists, never the token.
 */
export const McpServerSchema = z.object({
  id: IdSchema,
  name: McpServerNameSchema,
  transport: McpTransportSchema,
  /** stdio only; `""` for a remote server. */
  command: z.string(),
  /** stdio only; `[]` for a remote server. */
  args: z.array(z.string()),
  /** http/sse only; `""` for stdio. */
  url: z.string(),
  /** Names of the stdio `env` entries. Values are deliberately absent — see the type doc. */
  envKeys: z.array(z.string()),
  /** Names of the http/sse headers. Values are deliberately absent — see the type doc. */
  headerKeys: z.array(z.string()),
  /** How this server authenticates, derived — never a stored field. Oauth beats secrets beats none: a
   *  server can carry both a leftover header key and a completed OAuth connection, and OAuth is the one
   *  actually used upstream once it exists. */
  authKind: z.enum(["none", "secrets", "oauth"]),
  /** Derived from whether OAuth has ever completed for this row. See `McpOauthStatusSchema`. */
  oauthStatus: McpOauthStatusSchema,
  /** How the token in use was obtained, while there is one. Absent for a server with none. */
  oauthVia: McpOauthViaSchema.optional(),
  /** The hub's live connection state. Always `"idle"` before the hub exists (W1–W2). */
  status: McpServerStatusSchema,
  /** The last successful `tools/list`, cached — `[]` before the hub has ever connected. */
  tools: z.array(McpToolSchema),
  /** This space's per-tool allowlist for this server. `null` = every cached tool is allowed, which is
   *  also the state of a server nobody has ever narrowed. Per the space `mcp.list` was asked for. */
  allowedTools: z.array(z.string()).nullable(),
  /** Whether the space this was listed for is in this server's effective set — for a space-scoped
   *  server, membership in that space's enabled-set (default OFF); for a profile-scoped one, the
   *  absence of a per-space disable override (default ON). One computation serves this flag, the
   *  gateway's tool listing, and call routing alike: `McpService.effectiveServerIds`. */
  enabled: z.boolean(),
  /** Where this server is defined (W2). Space-scoped with `spaceId: null` = a pre-scoping row, listed
   *  in every space under the per-space enabled-set exactly as before the model existed. */
  scope: ItemScopeSchema,
  /** Whether Realm draws the views this server ships (MCP Apps). The server's own switch, on unless
   *  someone turned it off; it is the same in every space, as the server's tools are. */
  showViews: z.boolean().default(true),
  /** stdio only: whether Realm stops this server after Settings ▸ RAM's idle window without a call,
   *  and starts it again on the next. Off by default for a server holding a browser or device session,
   *  which stopping it would lose; on for the rest. Absent for a remote server: no process here. */
  stopWhenIdle: z.boolean().optional(),
  createdAt: z.number().int(),
});
export type McpServer = z.infer<typeof McpServerSchema>;

/** stdio `env` / remote `headers` on the way IN. The only shape any secret value is ever carried by. */
export const McpSecretsSchema = z.record(z.string().min(1), z.string());

/** The other tools whose MCP server configs Connections can import from. */
export const McpImportToolSchema = z.enum(["claude-code", "claude-desktop", "codex", "cursor", "gemini", "antigravity", "vscode", "windsurf"]);
export type McpImportTool = z.infer<typeof McpImportToolSchema>;

export const MCP_IMPORT_TOOL_NAMES: Record<McpImportTool, string> = {
  "claude-code": "Claude Code", "claude-desktop": "Claude Desktop", codex: "Codex", cursor: "Cursor",
  gemini: "Gemini CLI", antigravity: "Antigravity", vscode: "VS Code", windsurf: "Windsurf",
};

/**
 * One server found in another tool's config, as `mcp.import.scan` reports it. Like `McpServerSchema`,
 * no secret VALUE is carried: `envKeys` and `headerKeys` name what the import will copy, and the
 * values are read again from the tool's file when the import is applied.
 */
export const McpImportCandidateSchema = z.object({
  /** What makes two configs the same server: a catalog connector, a URL, or a command line. */
  key: z.string(),
  /** The name it will be added under. */
  name: McpServerNameSchema,
  transport: McpTransportSchema,
  command: z.string(),
  args: z.array(z.string()),
  url: z.string(),
  envKeys: z.array(z.string()),
  headerKeys: z.array(z.string()),
  /** Every config it was found in. `project` is the project folder, or null for the user's own config. */
  sources: z.array(z.object({ tool: McpImportToolSchema, project: z.string().nullable() })),
  /** The catalog connector it maps onto. Such a server is added as that connector and signs in with
   *  OAuth like one; the other tool's tokens and headers are not copied. */
  connectorId: z.string().nullable(),
  /** The Realm server that already is this one, when there is one. */
  existingId: IdSchema.nullable(),
  /** Switched off in any config it was found in, the safe reading when two copies disagree. */
  disabled: z.boolean(),
  /** Can't be added to this space; a note says why. */
  blocked: z.boolean(),
  /** Starts unticked although it is on and new: it comes from a config file in a project, which
   *  arrives with the repository, or something that limited it in the other tool doesn't carry over. */
  askFirst: z.boolean(),
  /** Part of its command line or address is `[redacted]` in this preview, in case it holds a key.
   *  Such a server also starts unticked (`askFirst`). */
  hidden: z.boolean(),
  /** What the import cannot carry over, or why it can't be added, one sentence each. */
  notes: z.array(z.string()),
});
export type McpImportCandidate = z.infer<typeof McpImportCandidateSchema>;

/**
 * Whether an agent takes MCP servers at all.
 *
 * Before Plan 9 W3, this used to be a per-transport table (`AGENT_MCP_TRANSPORTS`): Codex had no SSE,
 * so an SSE server configured in Realm silently vanished for Codex sessions unless something said so out
 * loud. That asymmetry is gone. Since W3 no agent ever sees a third-party server's transport at all — the
 * gateway (`apps/server/src/mcp/gateway.ts`) is the only thing that dials stdio/http/sse upstream, and
 * every agent is handed exactly one `McpServerConfig`: the gateway's own `http` entry
 * (`McpGateway.register`). A transport asymmetry between agents is now the gateway's problem to hide, not
 * something an agent-side table needs to track — so the only question left on this side is whether an
 * agent reads `mcpServers` at all.
 *
 * `fake` is the one holdout: the scripted adapter never reads `mcpServers`, and claiming otherwise would
 * make an offline dev session look like it had tools it does not have.
 */
export const AGENT_HAS_MCP: Record<AgentKind, boolean> = {
  claude: true,
  codex: true,
  "acp:cursor": true,
  "acp:gemini": true,
  // ACP `session/new` takes `mcpServers`, so every agent on the generic adapter reads it. goose's
  // `initialize` additionally advertises `mcpCapabilities {http: true, sse: false}`, which
  // `acpMcpServers` already honours.
  "acp:opencode": true,
  "acp:copilot": true,
  "acp:goose": true,
  "acp:qwen": true,
  "acp:grok": true,
  // dsh-acp is the exception among ACP kinds: its `session/new` REJECTS a non-empty `mcpServers`
  // (its README says so outright), so Realm's gateway entry cannot be handed over at all.
  "acp:deepseek": false,
  "acp:fx": true,
  // Measured 2026-09-08: OpenHands' `initialize` advertises `mcpCapabilities {http: true, sse: true}`,
  // so `acpMcpServers` hands over the gateway's `http` entry with nothing filtered out.
  "acp:openhands": true,
  // The vendor's ACP page states it directly: "MCP servers supplied by the ACP session through
  // `session/new` are still registered", in the note explaining that a host owning MCP itself can
  // set HERMES_ACP_SKIP_CONFIGURED_MCP=1 to skip its GLOBAL ones. Realm is exactly that host, and
  // does not set the variable: skipping the user's own configured servers is their decision, not
  // Realm's, and the gateway entry goes over either way.
  "acp:hermes": true,
  // agy 1.5.23's `initialize` advertises no `mcpCapabilities`, so `acpMcpServers` would drop the
  // gateway's http entry anyway (measured 2026-12-03). Saying true here would promise tools it never gets.
  "acp:antigravity": false,
  fake: false,
};

/**
 * One sentence naming the agent and what happens to this space's MCP servers there. Always names the
 * agent, so a note rendered against the wrong session is visibly wrong rather than quietly misleading.
 */
export function mcpSupportNote(kind: AgentKind): string {
  const label = AGENT_META[kind].label;
  if (!AGENT_HAS_MCP[kind]) return `${label} does not connect to MCP servers, so this space's servers are ignored there.`;
  return `${label} reaches this space's enabled servers through Realm's gateway; calls appear in Activity.`;
}
