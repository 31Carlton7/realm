import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema, CallToolRequestSchema, type CallToolResult, type ServerNotification, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { McpServerConfig } from "@realm/adapters";
import { MCP_GATEWAY_SERVER_NAME, MCP_GATEWAY_TOOL_NAME_MAX, MCP_TOOL_NAME_HASH_LENGTH, REALM_READ_ONLY_TOOLS, callableByApp, visibleToModel } from "@realm/contracts";
import type { DrawnView } from "../apps/views";
import type { RpcServer } from "../rpc/server";
import type { SessionsStore } from "../store/sessions";
import type { McpCallLogStore, McpServerRow, McpServersStore } from "../store/mcp";
import { compressToolResult } from "./compress";
import type { ToolResultFiles } from "./tool-results";
import type { McpHub, McpLiveTool } from "./hub";
import type { McpService } from "./service";

const SUMMARY_MAX = 200;
const truncate = (s: string): string => (s.length > SUMMARY_MAX ? s.slice(0, SUMMARY_MAX) : s);
const READ_ONLY_TOOLS = new Set(REALM_READ_ONLY_TOOLS);
/** How long `refreshTools` waits for a session's agent to read its tool list again. Long enough for
 *  a client that honours `tools/list_changed` to round-trip on this Mac; short enough that one that
 *  ignores it costs a pause the first time, never a hang. */
const RELIST_WAIT_MS = 1_500;

/** How often a call that is still running says so. Claude aborts a call that has sent "no response or
 *  progress for 300s"; once every 25 s keeps a long `agent_wait` well inside that, at a cost of one small
 *  message per call per 25 s. */
export const HEARTBEAT_MS = 25_000;

/**
 * Put on every tool the gateway lists. The Claude CLI moves any tool result longer than a threshold
 * out of the conversation into a file, and for an MCP tool that threshold is 50,000 characters unless
 * the tool says otherwise here — up to the CLI's own ceiling, 500,000. The token cap the adapter lifts
 * (`MAX_MCP_OUTPUT_TOKENS`) is the other half; either alone still sends a large result to a file.
 * Every other engine ignores a `_meta` key it does not know.
 */
export const RESULT_SIZE_META = { "anthropic/maxResultSizeChars": 500_000 } as const;

/**
 * Who is calling a provider tool — the gateway's own session attribution, handed through so a
 * provider can raise `permission_request` on the RIGHT session and scope policy per space.
 *
 * `progress` and `signal` exist only while the gateway is answering a real `tools/call`. `progress`
 * says what the call is doing now; the gateway sends it at the next heartbeat, and at once when
 * `done`/`total` moved — a milestone, not a clock tick. `signal` aborts when the agent cancelled the
 * call, so a tool that is only listening can stop listening for a client that is gone.
 */
export type ProviderCallContext = {
  sessionId: string;
  spaceId: string;
  progress?: (message: string, done?: number, total?: number) => void;
  signal?: AbortSignal;
};

/** What the SDK hands a `tools/call` handler that the heartbeat needs: the caller's progress token,
 *  if it sent one, the cancellation signal, and the way back onto the request's own stream. */
type CallChannel = {
  progressToken?: string | number;
  signal?: AbortSignal;
  send?: (notification: ServerNotification) => Promise<void>;
};

/** One session's toolset shape — see the `sessionToolset` seam's doc comment in the constructor.
 *  `string[]` = only these providers (no server rows at all); `{ exclude }` = the full normal
 *  surface minus these providers; `null` = unrestricted. */
export type SessionToolset = string[] | { exclude: string[] } | null;

/**
 * A Realm-native toolset mounted in-process on the gateway (spec §1 goal 3: "the future `browser.*` …
 * tools register as an in-process provider on this same hub instead of needing their own delivery
 * path"). The mount point is HERE rather than on `McpHub` deliberately: the hub is "the only code in
 * Realm that speaks MCP to third-party servers" — row-keyed, session-blind, circuit-broken — and none
 * of that fits code that never crosses a process boundary. What a provider needs is exactly what the
 * gateway has and the hub never sees: the calling session's identity, for permission prompts.
 *
 * Providers share the row namespace (`<name>__<tool>`) and the longest-prefix routing rule; on an
 * exact name tie with a user-defined server row, the provider wins (Realm's own tools are not
 * shadowable by config). A provider handles its own per-space enablement: `tools()` returns `[]` and
 * `call()` refuses when the space turned it off (`mcp.setProviderEnabled`).
 */
export type RealmToolProvider = {
  /** Must satisfy `McpServerNameSchema`'s charset — it becomes a tool-name prefix on the same wire. */
  name: string;
  tools(ctx: ProviderCallContext): Promise<Tool[]>;
  call(ctx: ProviderCallContext, tool: string, args: unknown): Promise<CallToolResult>;
  /**
   * Whether this provider has anything to offer on this Mac right now, for a provider whose tools
   * depend on something outside Realm — a toolchain that may not be installed. `true` or `false` once
   * it knows, `null` while its probe has not answered. Not knowing is not a yes: `null` keeps the
   * provider out of the preamble exactly as `false` does, and the settings row says which of the two
   * it is. Omitted means always yes, which is every provider whose tools act on a pane or a folder
   * Realm owns.
   *
   * Synchronous because its main reader, `realmProvidersFor`, composes a session's start inside the
   * synchronous `ensureLive`. A provider that has to ask a CLI answers from its last probe and keeps
   * that probe fresh itself; its own `tools()` is still where the authoritative, awaited answer lives.
   */
  offered?(): boolean | null;
  /** What this Mac lacks when `offered` says no, in the provider's own words — "Xcode or Android
   *  Studio". Its settings row shows this where the switch would be. */
  needs?: string;
  /**
   * Whether this provider lists anything in this space, for one whose `tools()` answers by what the
   * space IS rather than by its switch: the team tools only where the space has teammates, the memory
   * tools only where a repo is attached. Synchronous for the same reason as `offered`. Omitted means it
   * lists wherever it is switched on — and without it, a space with no teammates was told about them.
   */
  listsIn?(spaceId: string): boolean;
};

/** One provider as `catalogFor` reports it to a session: its switch, its Mac's answer, and the tools
 *  it lists for that session right now (none while it is off, unoffered, or has nothing here). */
export type ProviderCatalogEntry = {
  name: string;
  enabled: boolean;
  offered: boolean | null;
  needs: string | null;
  tools: { name: string; description: string }[];
};

/** One registered Realm session: its bearer token, the space it belongs to, and — created lazily on the
 *  first authorized request — the SDK `Server`/`StreamableHTTPServerTransport` pair the agent's own MCP
 *  client actually talks to. `spaceId` is set at `register()` and changed only by `moveSession`, when
 *  the session itself moves to another space (`SessionService.moveToSpace`): every tool scopes by it. */
type SessionEntry = {
  token: string;
  spaceId: string;
  /** What the gateway says about itself on `initialize` — see `register`. */
  instructions?: string;
  server: Server | null;
  transport: StreamableHTTPServerTransport | null;
  /**
   * Set while the FIRST authorized request is still creating this session's `Server`/transport pair.
   *
   * `connectSession` has no genuine I/O await today — creating and wiring the SDK `Server` is pure
   * in-process setup, so two calls to `ensureSessionServer` issued back-to-back in the SAME synchronous
   * tick are guaranteed (by ordinary JS scheduling, not by this field) to see `entry.connecting` already
   * set before the second one could ever start its own `connectSession`. This field is therefore a
   * PRE-EMPTIVE guard against a hazard that is not observably reachable yet, not a fix for a bug that was
   * caught happening — two real concurrent HTTP requests (the case that motivated adding it) did not
   * reproduce it in testing. It earns its keep the moment this path gains a real await (W5's OAuth token
   * check is the obvious candidate) — see `hub.ts`'s own `connecting` field, which guards the identical
   * shape of race in a place where the await is real today.
   */
  connecting: Promise<{ server: Server; transport: StreamableHTTPServerTransport }> | null;
};

/**
 * The gateway agents actually connect to. One loopback HTTP listener (port 0, bound in `listen()`)
 * speaking Streamable HTTP MCP, stateful per Realm session: `register()` mints a bearer token and hands
 * back the ONE server entry an adapter will ever see; the first authorized request against that token
 * lazily creates a dedicated low-level SDK `Server` + `StreamableHTTPServerTransport` pair, reused for
 * every later request from that same session.
 *
 * **Tool naming.** `McpServerNameSchema` allows `_`, so `__` — the namespace separator — could in
 * principle appear inside a server name too (`"my__server"`). Splitting a call's tool name on the FIRST
 * `__` would misroute a call to a server like that: `"my__server__search"` would split into server
 * `"my"` / tool `"server__search"` instead of server `"my__server"` / tool `"search"`. Server names are
 * unique per row, so instead `resolveCall` matches the full name against every ENABLED server's
 * `"<name>__"` prefix and keeps the LONGEST match — the one prefix that could not also be a truncation of
 * a longer, equally-valid server name. See `resolveCall`'s own comment.
 */
export class McpGateway {
  private httpServer: HttpServer | null = null;
  private port: number | null = null;
  /** Keyed by Realm session id. */
  private readonly sessions = new Map<string, SessionEntry>();
  /** In-process Realm toolsets, keyed by provider name — see `RealmToolProvider`. */
  private readonly providers = new Map<string, RealmToolProvider>();
  /** Reverse index for auth: bearer token → session id. Kept in lockstep with `sessions` by `register`/
   *  `release` — never written anywhere else. */
  private readonly tokenToSession = new Map<string, string>();
  /** Who is waiting for a session's next `tools/list` — see `refreshTools`. */
  private readonly relistWaiters = new Map<string, Set<() => void>>();

  constructor(private readonly d: {
    hub: McpHub; mcp: McpService; sessions: SessionsStore; calls: McpCallLogStore; rpc: RpcServer; servers: McpServersStore;
    /**
     * `GET /oauth/callback` handler — `McpOauth.handleCallback`, wired in `app.ts`. A seam rather than an
     * `McpOauth` dependency so this file stays ignorant of OAuth entirely: it owns the loopback listener
     * that the redirect URI necessarily points at, and its whole job here is to turn one URL into one of
     * two static pages. Unwired (older tests, a harness with no OAuth), the route keeps its honest 501.
     *
     * Rejections are rendered as the failure page using `Error.message`, so the handler must return
     * messages that are safe to show — `McpOauth` sanitizes its own errors for exactly this reason.
     */
    onOauthCallback?: (url: string) => Promise<{ serverId: string }>;
    /**
     * Plan 11 W5 (+ Plan 13 W1): this session's toolset shape, or `null` for the default (everything
     * the space allows). Two non-null shapes, both RESTRICTED sessions consulted fresh on every list
     * and every call rather than captured at `register()` time — so the answer survives a session
     * restart re-registering and can never go stale against the registries that own it (the
     * delegation services persist child records across server restarts):
     *
     *   - `string[]` — a browser-agent child: ONLY the named in-process providers contribute tools,
     *     and user-configured MCP server rows contribute NOTHING (neither to `tools/list` nor to
     *     routing).
     *   - `{ exclude: string[] }` — an `agent_run` child: the FULL normal surface (every provider
     *     the space allows plus every enabled server row) MINUS the named providers — the gateway
     *     half of that tool's depth-1 recursion guard.
     */
    sessionToolset?: (sessionId: string) => SessionToolset;
    /**
     * The calling session's masked answers, scrubbed from a call's record before Activity keeps it
     * (`SessionService.scrubSecrets`). A `ui_ask` hands a secret straight back to the agent as its
     * result, and an agent goes on to pass it to the next tool — both are calls this log would
     * otherwise write down verbatim. Unwired, records are kept as they are.
     */
    redact?: (sessionId: string, text: string) => string;
    /**
     * Where a call that drew a view is reported (MCP Apps): the registry that pairs it with the
     * agent's own record of the call (`apps/views.ts`). Unwired, calls draw no views — a tool's text
     * result is all anyone sees, exactly as before.
     */
    views?: { drew(sessionId: string, v: DrawnView): void };
    /** Where a result too long for the calling engine is saved, for the engines that would cut it and
     *  keep nothing (`ToolResultFiles`). Unwired, every result is returned whole, as before. */
    toolResults?: ToolResultFiles;
    /** How often a running call says it is still running (`HEARTBEAT_MS`). Tests shrink it. */
    heartbeatMs?: number;
  }) {}

  /** The restriction for one session, `null` meaning unrestricted. One read path shared by
   *  `listTools` and `handleCall` so the two can never disagree about what a session is allowed. */
  private toolsetOf(sessionId: string): SessionToolset {
    return this.d.sessionToolset?.(sessionId) ?? null;
  }

  /** The bound loopback port, or `null` before `listen()`. Read by the OAuth redirect URI, which cannot
   *  exist until there is a listener to redirect to. */
  get boundPort(): number | null {
    return this.port;
  }

  /** Mount an in-process Realm toolset (see `RealmToolProvider`). Registering the same name twice
   *  replaces — a test convenience; production registers each provider once at startup. Connected
   *  sessions are told to re-list, since the tool surface just changed under them. */
  registerProvider(provider: RealmToolProvider): void {
    this.providers.set(provider.name, provider);
    this.notifyToolsChanged();
  }

  /** Registered provider names, in registration order — what `mcp.providers.list` enumerates (W4).
   *  Names only: the enabled flag is per-space policy and belongs to McpService, not this registry. */
  providerNames(): string[] {
    return [...this.providers.keys()];
  }

  /**
   * The Realm-native providers one session would actually see tools from right now: registered,
   * visible under its toolset shape, and enabled for its space. What the capabilities preamble
   * (`capabilities.ts`, composed in `SessionService.ensureLive`) is allowed to tell that session it
   * has — computed here, from the same two facts `listTools` filters on, so a space that switched the
   * browser off can never be handed a paragraph about driving one.
   *
   * PROVIDER-level, not tool-level. An `agent_run` child with budget left appears here as having
   * `realm-agent` while that provider's own `tools()` narrows it to four of its tools; the one caller
   * skips delegated children entirely, so the gap is not reachable today. A caller that needs the
   * exact tool list must ask `tools()`, which is async and authoritative.
   *
   * A provider that has not said it has something to offer on this Mac (`offered`) is dropped too: a
   * space with simulator tools switched on, on a Mac with no Xcode and no Android SDK, has no simulator
   * to tell the session about — and one whose probe has not answered yet has not said it has one.
   */
  realmProvidersFor(sessionId: string, spaceId: string): string[] {
    const toolset = this.toolsetOf(sessionId);
    return [...this.providers.values()]
      .filter((p) => providerVisible(p.name, toolset) && this.d.mcp.providerEnabled(spaceId, p.name) && (p.offered === undefined || p.offered() === true)
        && (p.listsIn === undefined || p.listsIn(spaceId)))
      .map((p) => p.name);
  }

  /**
   * Every provider this session could see, with the tools each lists for it right now — what
   * `realm_capabilities` reads, so a tool a provider adds is in the catalog the moment it is listed,
   * with nobody having to write it down. Includes the providers that list nothing here, so the
   * catalog can say what is switched off and what this Mac lacks rather than leave them unknown.
   */
  async catalogFor(sessionId: string, spaceId: string): Promise<ProviderCatalogEntry[]> {
    const toolset = this.toolsetOf(sessionId);
    return Promise.all([...this.providers.values()].filter((p) => providerVisible(p.name, toolset)).map(async (p) => {
      let tools: Tool[] = [];
      try { tools = await p.tools({ sessionId, spaceId }); } catch { /* a throwing provider lists nothing, as in listTools */ }
      return {
        name: p.name, enabled: this.d.mcp.providerEnabled(spaceId, p.name), ...this.providerOffer(p.name),
        tools: tools.map((t) => ({ name: t.name, description: t.description ?? "" })),
      };
    }));
  }

  /** One provider's own answer, for its settings row (`mcp.providers.list`): whether it has anything
   *  to offer on this Mac, and what it needs when it does not. A provider with no `offered` always has. */
  providerOffer(name: string): { offered: boolean | null; needs: string | null } {
    const p = this.providers.get(name);
    return { offered: p?.offered ? p.offered() : true, needs: p?.needs ?? null };
  }

  /** Binds 127.0.0.1:0 (OS-assigned — see the plan's port-0 amendment) and returns the bound port. */
  async listen(): Promise<number> {
    this.httpServer = createServer((req, res) => void this.handleHttp(req, res));
    // Never close an idle connection: only the agent may. Its fetch pools the connection between tool
    // calls, and a call it writes as the gateway closes the connection is reset, which the Claude CLI
    // does not retry. Node's default closes after 5 s; the CLI pools for 300 s.
    this.httpServer.keepAliveTimeout = 0;
    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once("error", reject);
      this.httpServer!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = this.httpServer.address();
    // A non-object address (a pipe) or a zero port means the listener is bound to nothing usable. Left
    // as `0`, that number would go on to mint `http://127.0.0.1:0/oauth/callback` as a redirect URI and
    // a session's gateway URL — both silently unreachable. `boundPort` stays null instead (so
    // `oauth.start` refuses outright) and startup fails here, which is where the spec puts this failure.
    this.port = typeof addr === "object" && addr && addr.port > 0 ? addr.port : null;
    if (this.port === null) throw new Error("mcp gateway: the listener bound without a usable TCP port");
    return this.port;
  }

  /**
   * Mint a fresh bearer token for this session and return the one MCP server config an adapter will
   * ever be started with. Calling this twice for the same sessionId (a session restart re-registering)
   * revokes the OLD token and closes whatever SDK `Server`/transport it had created — the previous
   * connection belongs to an adapter process that is gone, so nothing should still answer with it.
   *
   * `instructions` is what the gateway's `initialize` answer says about it, for an agent that takes no
   * per-session context and so can be told what Realm is only by the server it connects to.
   */
  register(sessionId: string, spaceId: string, instructions?: string): McpServerConfig {
    if (this.port === null) throw new Error("McpGateway.register() called before listen()");
    const previous = this.sessions.get(sessionId);
    if (previous) {
      this.tokenToSession.delete(previous.token);
      void previous.server?.close().catch(() => {});
      void previous.transport?.close().catch(() => {});
    }
    const token = randomBytes(32).toString("base64url");
    this.sessions.set(sessionId, { token, spaceId, ...(instructions ? { instructions } : {}), server: null, transport: null, connecting: null });
    this.tokenToSession.set(token, sessionId);
    return { name: MCP_GATEWAY_SERVER_NAME, transport: "http", url: `http://127.0.0.1:${this.port}/mcp`, headers: { Authorization: `Bearer ${token}` } };
  }

  /** Revoke this session's token and close its SDK `Server`/transport, if any were ever created. A
   *  no-op for a sessionId that was never registered (or already released) — every call site (the pump's
   *  `finally`, session delete, `closeAll`) calls this unconditionally rather than tracking whether it
   *  already ran. */
  release(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    this.tokenToSession.delete(entry.token);
    this.sessions.delete(sessionId);
    void entry.server?.close().catch(() => {});
    void entry.transport?.close().catch(() => {});
  }

  /** An enablement or allowedTools edit landed for this space: tell every registered session IN that
   *  space to re-list. A session that never connected (no `entry.server` yet) has nothing to notify —
   *  its first connection will read the new policy fresh. */
  /** The session moved to another space: its tools scope to the new one from the next call, and its
   *  agent is told to list them again, since the new space may switch providers on or off. Without
   *  this a live session kept reading and writing the space it had left. */
  moveSession(sessionId: string, spaceId: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry || entry.spaceId === spaceId) return;
    entry.spaceId = spaceId;
    void entry.server?.sendToolListChanged().catch(() => {});
  }

  notifyPolicyChanged(spaceId: string): void {
    for (const entry of this.sessions.values()) {
      if (entry.spaceId === spaceId) void entry.server?.sendToolListChanged().catch(() => {});
    }
  }

  /**
   * One session's tool list changed under it — a mention granted it computer use for an app — so
   * tell its agent, and resolve once the agent has listed again (or `RELIST_WAIT_MS` has passed).
   *
   * Waited on because the change and the message that caused it arrive together: the turn that
   * message starts must not be planned against the list from before it. A session whose agent has
   * not connected yet resolves at once — its first list will be read fresh.
   */
  async refreshTools(sessionId: string, timeoutMs: number = RELIST_WAIT_MS): Promise<void> {
    const server = this.sessions.get(sessionId)?.server;
    if (!server) return;
    await new Promise<void>((resolve) => {
      const waiters = this.relistWaiters.get(sessionId) ?? new Set<() => void>();
      this.relistWaiters.set(sessionId, waiters);
      const done = () => {
        clearTimeout(timer);
        waiters.delete(done);
        if (waiters.size === 0 && this.relistWaiters.get(sessionId) === waiters) this.relistWaiters.delete(sessionId);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      waiters.add(done);
      void server.sendToolListChanged().catch(done);
    });
  }

  /** The hub's own signal that a cached tool list changed (a `tools/list_changed` from upstream, or a
   *  reconnect) — unlike a policy edit this isn't scoped to one space, so every registered session with a
   *  live connection is notified. Status events can repeat (see `hub.ts`), so this must tolerate being
   *  called more often than the tool list actually changed — a redundant `tools/list_changed` costs the
   *  agent one extra re-list, not correctness. */
  notifyToolsChanged(): void {
    for (const entry of this.sessions.values()) void entry.server?.sendToolListChanged().catch(() => {});
  }

  /** Shutdown: close every registered session's SDK `Server`/transport, then stop accepting connections.
   *  Best-effort throughout — a client mid-request when the process exits was always going to see the
   *  connection drop; this just does not let closing one client's transport stop the others from
   *  closing too. */
  async close(): Promise<void> {
    for (const entry of this.sessions.values()) {
      // A connect racing shutdown must be awaited rather than abandoned, so its server/transport (once
      // created) is reachable below to close — an abandoned `connectSession` would finish adopting a
      // client after `close()` had already returned and the process was on its way out.
      if (entry.connecting) { try { await entry.connecting; } catch { /* superseded or failed; nothing left to close */ } }
      if (entry.server) { try { await entry.server.close(); } catch { /* shutting down anyway */ } }
      if (entry.transport) { try { await entry.transport.close(); } catch { /* shutting down anyway */ } }
    }
    this.sessions.clear();
    this.tokenToSession.clear();
    // `close()` drops only the connections idle at this moment. One still answering a request goes idle
    // after it and would hold shutdown for the keep-alive timeout, so every connection ends here.
    await new Promise<void>((resolve) => {
      if (!this.httpServer) return resolve();
      this.httpServer.close(() => resolve());
      this.httpServer.closeAllConnections();
    });
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/oauth/callback") {
      await this.handleOauthCallback(url, res);
      return;
    }
    if (url.pathname !== "/mcp") {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      await this.handleMcp(req, res);
    } catch {
      // The SDK transport handles MCP-protocol-level errors itself; this is the backstop for anything
      // that escapes it (a handler throwing outside a CallToolResult, a mid-response socket error) so one
      // bad request can't take the whole listener down.
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "internal" }));
      } else {
        // Headers (or an SSE stream) already went out — there is no clean response left to send, and
        // leaving the socket open would strand the agent's request until ITS OWN timeout instead of
        // failing fast. Destroy rather than `.end()`: an in-flight SSE stream has no well-formed way to
        // signal "actually, this failed" after framing has already started.
        res.destroy();
      }
    }
  }

  private async handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const auth = req.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : null;
    const sessionId = token ? this.tokenToSession.get(token) : undefined;
    const entry = sessionId ? this.sessions.get(sessionId) : undefined;
    // `d.sessions.get` is a second, independent check that the session row itself still exists —
    // defense in depth against the token map ever going stale (a crash mid-`release`, say). A token is
    // never valid MCP framing here: an unauthorized caller gets a plain JSON 401, nothing that looks like
    // a protocol response.
    if (!token || !sessionId || !entry || !this.d.sessions.get(sessionId)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const { transport } = await this.ensureSessionServer(sessionId, entry);
    await transport.handleRequest(req, res);
  }

  /**
   * The OAuth redirect target. The user's browser lands here, so both outcomes are a tiny static page
   * addressed to a human — never JSON, never a redirect back to anything.
   *
   * **Neither page carries user data or a token.** The success page says one sentence and names no
   * server (the browser tab is a dead end; Realm's own window is where the connection now shows up).
   * The failure page adds the handler's sanitized reason — see the `onOauthCallback` doc comment — and
   * HTML-escapes it, because that reason can quote text an upstream authorization server wrote.
   */
  private async handleOauthCallback(url: URL, res: ServerResponse): Promise<void> {
    if (!this.d.onOauthCallback) {
      // A 501 (not 404) says "the route exists, the feature is not wired here" — the distinction a
      // redirect-URI-not-found error would otherwise hide from whoever is debugging it.
      res.writeHead(501, { "Content-Type": "text/plain" });
      res.end("OAuth is not enabled on this gateway");
      return;
    }
    try {
      // Re-based on the real bound port so the handler sees the exact URL the authorization server
      // redirected to, not `handleHttp`'s portless parsing base.
      await this.d.onOauthCallback(new URL(url.pathname + url.search, `http://127.0.0.1:${this.port}`).toString());
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(oauthPage("Connected", "Connected — return to Realm."));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(oauthPage("Connection failed", "Connection failed — try again from Realm settings.", err instanceof Error ? err.message : String(err)));
    }
  }

  /** Get-or-create this session's SDK `Server` + `StreamableHTTPServerTransport` pair. Created on the
   *  FIRST authorized request and reused for every later one — stateful mode, one pair per Realm session
   *  for its whole lifetime. Concurrent first-touch requests (see `SessionEntry.connecting`'s doc
   *  comment) share the ONE in-flight creation rather than racing separate ones. */
  private async ensureSessionServer(sessionId: string, entry: SessionEntry): Promise<{ server: Server; transport: StreamableHTTPServerTransport }> {
    if (entry.server && entry.transport) return { server: entry.server, transport: entry.transport };
    if (!entry.connecting) entry.connecting = this.connectSession(sessionId, entry);
    return entry.connecting;
  }

  private async connectSession(sessionId: string, entry: SessionEntry): Promise<{ server: Server; transport: StreamableHTTPServerTransport }> {
    try {
      // `logging` is declared so a call whose client sent no progress token can still be kept alive
      // with `notifications/message` — the SDK refuses to send one from a server that did not say it
      // logs.
      const server = new Server({ name: "realm-gateway", version: "1.0.0" }, { capabilities: { tools: { listChanged: true }, logging: {} }, ...(entry.instructions ? { instructions: entry.instructions } : {}) });
      server.setRequestHandler(ListToolsRequestSchema, async () => this.listTools(sessionId, entry.spaceId));
      server.setRequestHandler(CallToolRequestSchema, async (request, extra) =>
        this.handleCall(sessionId, entry.spaceId, request.params.name, request.params.arguments,
          { progressToken: request.params._meta?.progressToken, signal: extra.signal, send: extra.sendNotification }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
      await server.connect(transport);
      // `register()` (a session restart) may have swapped in a FRESH entry for `sessionId` while this
      // connect was in flight — `entry` here would then be an orphan nothing else references. Adopting it
      // would leak exactly the dangling transport a restart's token revocation is supposed to prevent, so
      // close it instead of storing it.
      if (this.sessions.get(sessionId) !== entry) {
        await server.close().catch(() => {});
        throw new Error(`mcp gateway: session ${sessionId}'s connection was superseded before it finished`);
      }
      entry.server = server;
      entry.transport = transport;
      entry.connecting = null;
      return { server, transport };
    } catch (err) {
      // Reset BEFORE rethrowing: a future request for this (still-live) entry must retry the connect,
      // not replay this same rejection forever — see `hub.ts`'s `connect()` for the identical reasoning.
      entry.connecting = null;
      throw err;
    }
  }

  /**
   * The union of this space's enabled servers' tools, re-exported as `<serverName>__<toolName>` and
   * filtered by `allowedTools`. `hub.tools()` THROWS on failure (see its own doc comment) — caught here
   * per server, so one dead upstream contributes no tools of its own rather than erroring the whole list.
   *
   * `inputSchema` is forwarded VERBATIM from the upstream server's own `tools/list` (`McpHub.tools()`'s
   * live return, not its persisted cache — see `McpLiveTool`'s doc comment). Agents construct a tool
   * call's arguments FROM this schema, so a placeholder `{type:"object"}` here would silently degrade
   * every schema-heavy server: required fields, enums, nested shapes all become invisible to the agent.
   * The hub itself still never validates a call's arguments against it (see `McpHub.call()`'s own doc
   * comment) — this is purely what the agent sees, not something Realm checks. The `?? { type: "object"
   * }` fallback only ever fires for a malformed upstream tool that omitted its own schema; the MCP spec
   * requires one.
   */
  private async listTools(sessionId: string, spaceId: string): Promise<{ tools: Tool[] }> {
    // A restricted session sees a reshaped provider list. `string[]` (W5: a browser-agent child) is
    // ONLY the named providers — the server-row half below is skipped entirely, not filtered, so a
    // user-configured MCP server can never leak a tool into that session, whatever the space
    // enabled. `{ exclude }` (Plan 13 W1: an agent_run child) is the full surface minus the named
    // providers — the rows still list.
    const toolset = this.toolsetOf(sessionId);
    // In-process providers first — same failure posture as a dead upstream: a throwing provider
    // contributes no tools rather than erroring the whole list. A provider that is disabled for this
    // space reports that itself by returning [].
    const perProvider = await Promise.all([...this.providers.values()].filter((p) => providerVisible(p.name, toolset)).map(async (p): Promise<Tool[]> => {
      try {
        const tools = await p.tools({ sessionId, spaceId });
        return tools.map((t): Tool => {
          const name = `${p.name}__${t.name}`;
          // Codex asks before any MCP tool not marked read-only; these change nothing, so it need not.
          const listed = { ...t, name, _meta: { ...t._meta, ...RESULT_SIZE_META } };
          return READ_ONLY_TOOLS.has(name) ? { ...listed, annotations: { ...t.annotations, readOnlyHint: true } } : listed;
        });
      } catch { return []; }
    }));
    if (Array.isArray(toolset)) { this.relisted(sessionId); return { tools: perProvider.flat() }; }
    const perServer = await Promise.all(this.d.mcp.effectiveServerIds(spaceId).map(async (id): Promise<Tool[]> => {
      const row = this.d.servers.get(id);
      if (!row) return [];
      let tools: McpLiveTool[];
      try { tools = await this.d.hub.tools(id); } catch { return []; }
      const allowed = this.d.mcp.allowedTools(spaceId, id);
      // A tool only its view may call is never the agent's to see (MCP Apps: the host MUST leave a
      // tool out of the agent's list when its visibility does not include the model).
      const visible = tools.filter((t) => visibleToModel(t.ui) && (!allowed || allowed.includes(t.name)));
      return visible.map((t): Tool => ({ name: gatewayToolName(row.name, t.name), description: t.description, inputSchema: t.inputSchema ?? { type: "object" }, _meta: RESULT_SIZE_META }));
    }));
    this.relisted(sessionId);
    return { tools: [...perProvider.flat(), ...perServer.flat()] };
  }

  /** A session just read its tool list: whoever `refreshTools` left waiting for that can go on. */
  private relisted(sessionId: string): void {
    for (const done of [...(this.relistWaiters.get(sessionId) ?? [])]) done();
  }

  /**
   * Resolve `fullName` (`<serverName>__<toolName>`) against THIS space's enabled servers, re-checking
   * enablement and the tool allowlist at call time rather than trusting whatever `listTools` last
   * returned — a policy edit (disable the server, narrow its tools) must reach a session already running,
   * not just the next `tools/list`. Corrupted `allowedTools` storage fails OPEN (every tool allowed) —
   * `McpService.allowedTools`'s doc comment has the reasoning (Realm writes this key itself, so
   * corruption is a bug, not an attacker, and failing closed would silently kill tools with no UI
   * explaining why); this handler does not re-litigate it.
   *
   * A blocked call is never forwarded to the hub, but IS logged (ok: false, `resultSummary` naming the
   * policy that blocked it) and broadcast, same as any other call — Activity is Realm's own record of
   * what agents tried to do through it, and a denied call is exactly the kind of thing a space owner
   * wants visible there (this is what W7's Activity view surfaces policy denials from).
   */
  private async handleCall(sessionId: string, spaceId: string, fullName: string, args: unknown, channel: CallChannel = {}): Promise<CallToolResult> {
    const argsJson = JSON.stringify(args ?? {});
    const toolset = this.toolsetOf(sessionId);
    // In-process providers route first, under the same longest-prefix rule (an exact name tie goes to
    // the provider — Realm's own tools are not shadowable by a config row; see `RealmToolProvider`).
    // Provider calls land in the same Activity log, with `serverId: null` — there is no row behind them.
    const provider = this.resolveProvider(spaceId, fullName, toolset);
    if (provider) {
      const start = Date.now();
      const alive = this.keepAlive(fullName, channel);
      try {
        const result = await provider.p.call({ sessionId, spaceId, progress: alive.progress, signal: channel.signal }, provider.tool, args);
        this.record(sessionId, null, provider.p.name, provider.tool, argsJson, result.isError !== true, Date.now() - start, summarize(result));
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.record(sessionId, null, provider.p.name, provider.tool, argsJson, false, Date.now() - start, truncate(message));
        return errorResult(message);
      } finally {
        alive.stop();
      }
    }
    // A restricted session (W5) has nowhere else to route: anything its allowed providers did not
    // claim is refused HERE, before the server-row resolution below could ever see it. This is the
    // call-time half of the guarantee `listTools` makes — a delegated session cannot reach a
    // user-configured MCP server even by guessing a tool name that was never listed to it.
    if (Array.isArray(toolset)) {
      return this.blocked(sessionId, null, "", fullName, argsJson,
        `mcp: this delegated session's toolset is restricted to Realm's own tools (${toolset.join(", ")}) — "${fullName}" is not available here.`,
        "blocked: restricted toolset (delegated session)");
    }
    // An exclude-mode session (Plan 13 W1: an agent_run child) still routes to server rows below —
    // but a call addressed to one of its EXCLUDED providers must be refused as exactly that, not
    // fall through to a misleading "no server provides" error. Only when no enabled row's longer
    // name legitimately claims the call (the same shadow rule `resolveProvider` applies).
    if (toolset !== null) {
      const excluded = toolset.exclude.find((n) => fullName.startsWith(`${n}__`));
      if (excluded) {
        const row = this.resolveCall(spaceId, fullName);
        if (!row || row.serverName.length <= excluded.length) {
          return this.blocked(sessionId, null, "", fullName, argsJson,
            `mcp: the ${excluded} tools are not available to this delegated session — delegation is depth-1 only.`,
            "blocked: excluded provider (delegated session)");
        }
      }
    }
    // Routing (which server actually receives an ALLOWED call) only ever considers ENABLED servers — see
    // `resolveCall`'s own comment on why that is what keeps the longest-prefix match unambiguous. A
    // blocked call's log entry still deserves real attribution when one exists, so a name that matches a
    // known but DISABLED server is looked up separately, purely for that log row — it never feeds back
    // into routing or the enabled-only prefix match above it.
    const resolved = this.resolveCall(spaceId, fullName);
    if (!resolved) {
      const disabled = this.resolveAnyServer(fullName);
      if (disabled) {
        // W2: "turn it on in Space Settings" is only true for a server this space can SEE. One that is
        // scoped to another profile or space is blocked with its real attribution but no false remedy.
        if (!this.d.mcp.reaches(spaceId, disabled.row.id)) {
          return this.blocked(sessionId, disabled.row.id, disabled.row.name, disabled.tool, argsJson,
            `mcp: "${disabled.row.name}" is not part of this space's toolset — it is defined in another profile or space.`,
            `blocked: ${disabled.row.name} is out of scope for this space`);
        }
        return this.blocked(sessionId, disabled.row.id, disabled.row.name, disabled.tool, argsJson,
          `mcp: "${disabled.row.name}" is disabled for this space — turn it on in Space Settings → MCP.`,
          `blocked: ${disabled.row.name} is disabled in this space`);
      }
      return this.blocked(sessionId, null, "", fullName, argsJson,
        `mcp: no MCP server enabled in this space provides "${fullName}" — check Space Settings → MCP.`,
        `blocked: no server provides "${fullName}"`);
    }
    const { serverId, serverName } = resolved;
    const tool = await this.listedToolName(serverId, serverName, resolved.tool);
    const allowed = this.d.mcp.allowedTools(spaceId, serverId);
    if (allowed && !allowed.includes(tool)) {
      return this.blocked(sessionId, serverId, serverName, tool, argsJson,
        `mcp: "${tool}" on "${serverName}" is not enabled for this space — turn it on in Space Settings → MCP → ${serverName}.`,
        `blocked: tool not in this space's allowlist`);
    }
    // The tool as the server listed it: whether the agent may call it at all, and whether its result
    // is drawn in a view. Not knowing (the server would not list) is not a refusal — the call goes
    // ahead and fails, or not, the ordinary way.
    const live = await this.d.hub.toolOf(serverId, tool).catch(() => null);
    if (live && !visibleToModel(live.ui)) {
      return this.blocked(sessionId, serverId, serverName, tool, argsJson,
        `mcp: "${tool}" on "${serverName}" is for that server's view to call, not the agent.`,
        "blocked: a view-only tool");
    }
    const start = Date.now();
    const alive = this.keepAlive(fullName, channel);
    try {
      // Compressed HERE and not one layer down in the hub: the hub is row-keyed and session-blind,
      // and this is the seam that knows a result is on its way to an agent's context rather than,
      // say, to a live-check. Realm's own in-process providers above are deliberately not put
      // through it — they already choose and clip their own output shape.
      const raw = await this.d.hub.call(serverId, tool, args, { sessionId });
      // Saved AFTER compression, so the file is the text the agent would have been handed.
      const compressed = compressToolResult(raw);
      const result = this.d.toolResults
        ? await this.d.toolResults.spill(sessionId, this.d.sessions.get(sessionId)?.agentKind, compressed, (text) => this.scrub(sessionId, text))
        : compressed;
      // A tool with a view drew one, for a server whose views are on: the view gets the server's
      // whole result, not the compressed one the agent reads. Its template is read now, in the
      // background, so the view has it by the time the transcript asks.
      const resourceUri = live?.ui?.resourceUri;
      if (resourceUri && this.d.views && this.d.mcp.showsViews(serverId)) {
        this.d.views.drew(sessionId, { serverId, serverName, tool, fullName, def: live.def, resourceUri, input: isObject(args) ? args : {}, result: raw });
        void this.d.hub.uiResource(serverId, resourceUri).catch(() => {});
      }
      // `isError: true` is a normal, successfully round-tripped MCP result — the call reached the
      // server and the SERVER reported a problem. It still counts as `ok: false` in Activity: from the
      // user's perspective a failed tool call is a failed tool call, whether the failure came back as a
      // thrown transport error or as a reported result. See `hub.ts`'s own `isError`/breaker distinction
      // for why the HUB treats the two differently — Activity's `ok` is a different question than the
      // circuit breaker's.
      //
      // Summarised AFTER compression on purpose: Activity's excerpt is a record of what the agent was
      // actually handed, and an excerpt of a payload nobody ever saw would be a prettier lie.
      this.record(sessionId, serverId, serverName, tool, argsJson, result.isError !== true, Date.now() - start, summarize(result));
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.record(sessionId, serverId, serverName, tool, argsJson, false, Date.now() - start, truncate(message));
      // A thrown hub failure is already sanitized (see `hub.ts`'s `sanitize()`). Surfacing it as an
      // `isError: true` CallToolResult rather than letting it propagate as a JSON-RPC protocol error
      // gives the agent the same shape of failure it would get from any other failed tool call.
      return errorResult(message);
    } finally {
      alive.stop();
    }
  }

  /**
   * Keep one running call from going silent. Claude Code aborts a tool call that has sent "no response
   * or progress for 300s", and `agent_wait` legitimately listens for far longer than that.
   *
   * Every `heartbeatMs` the call says what it is doing — the provider's last `progress` message, or a
   * plain "still running" for a call that never reports one. A provider's milestone (its `done`/`total`
   * moved) goes out at once and restarts the clock, so a call that reports its own progress is never
   * pinged twice for the same stretch.
   *
   * With a `progressToken` the client asked for progress, and gets `notifications/progress`. Without
   * one it gets `notifications/message` instead: a client with no handler for it drops it, but the
   * bytes still cross the request's stream, which is what an idle timer watches. Both go out on the
   * request's OWN stream (the SDK's `sendNotification` carries the request id), because a client that
   * never opened the standalone GET stream would otherwise never see them.
   */
  private keepAlive(tool: string, channel: CallChannel): { progress: NonNullable<ProviderCallContext["progress"]>; stop(): void } {
    const every = this.d.heartbeatMs ?? HEARTBEAT_MS;
    let latest = `${tool} is still running`;
    let milestone: string | null = null;
    let sent = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const send = (): void => {
      if (stopped || !channel.send) return;
      sent += 1;
      const notification: ServerNotification = channel.progressToken !== undefined
        ? { method: "notifications/progress", params: { progressToken: channel.progressToken, progress: sent, message: latest } }
        : { method: "notifications/message", params: { level: "info", logger: "realm", data: latest } };
      void channel.send(notification).catch(() => { /* the stream closed under the call; its result will fail the same way */ });
      arm();
    };
    const arm = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(send, every);
    };
    const stop = (): void => {
      stopped = true;
      if (timer) clearTimeout(timer);
      channel.signal?.removeEventListener("abort", stop);
    };
    channel.signal?.addEventListener("abort", stop);
    arm();
    return {
      progress: (message, done, total) => {
        latest = message;
        const mark = done === undefined && total === undefined ? null : `${done ?? ""}/${total ?? ""}`;
        if (mark !== null && mark !== milestone) { milestone = mark; send(); }
      },
      stop,
    };
  }

  /**
   * A view's own call to its server (MCP Apps `tools/call`), made once the user clicked to allow it.
   *
   * The same policy the agent's calls meet, asked again now rather than trusted from when the view was
   * drawn: the server must still be on in the session's space, and the tool in its allowlist. Then the
   * spec's own rule — the tool's visibility must include `app` — and its server is the view's own,
   * because the view's server is the only one this is ever asked about. It lands in Activity under
   * the session like any call, its summary saying the view made it. The result goes back to the view
   * whole; nothing is compressed, because no agent reads it.
   */
  async callForView(sessionId: string, serverId: string, tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const session = this.d.sessions.get(sessionId);
    const row = this.d.servers.get(serverId);
    const argsJson = JSON.stringify(args);
    if (!session || !row) return errorResult("mcp: this view's session or server no longer exists.");
    if (!this.d.mcp.effectiveServerIds(session.spaceId).includes(serverId)) {
      return this.blocked(sessionId, serverId, row.name, tool, argsJson, `mcp: "${row.name}" is turned off in this space.`, "blocked: a view's call, server off in this space");
    }
    const allowed = this.d.mcp.allowedTools(session.spaceId, serverId);
    if (allowed && !allowed.includes(tool)) {
      return this.blocked(sessionId, serverId, row.name, tool, argsJson, `mcp: "${tool}" on "${row.name}" is not enabled for this space.`, "blocked: a view's call, tool not in this space's allowlist");
    }
    const live = await this.d.hub.toolOf(serverId, tool).catch(() => null);
    if (!live || !callableByApp(live.ui)) {
      return this.blocked(sessionId, serverId, row.name, tool, argsJson, `mcp: "${row.name}" has no tool "${tool}" its view may call.`, "blocked: a view's call to a tool not open to views");
    }
    const start = Date.now();
    try {
      const result = await this.d.hub.call(serverId, tool, args, { sessionId });
      this.record(sessionId, serverId, row.name, tool, argsJson, result.isError !== true, Date.now() - start, truncate(`From its view: ${summarize(result)}`));
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.record(sessionId, serverId, row.name, tool, argsJson, false, Date.now() - start, truncate(`From its view: ${message}`));
      return errorResult(message);
    }
  }

  /** A policy-blocked call: logs it (ok: false, `durationMs: 0` — nothing actually reached the hub) and
   *  returns the tool error the AGENT sees. `agentMessage` is the fuller, addressed-to-a-human text (names
   *  the space setting to change); `logSummary` is the short form Activity's `resultSummary` column shows. */
  private blocked(sessionId: string, serverId: string | null, serverName: string, tool: string, argsJson: string, agentMessage: string, logSummary: string): CallToolResult {
    this.record(sessionId, serverId, serverName, tool, argsJson, false, 0, logSummary);
    return errorResult(agentMessage);
  }

  private scrub(sessionId: string, text: string): string {
    return this.d.redact?.(sessionId, text) ?? text;
  }

  private record(sessionId: string, serverId: string | null, serverName: string, tool: string, argsJson: string, ok: boolean, durationMs: number, resultSummary: string): void {
    const row = this.d.calls.append({ sessionId, serverId, serverName, tool, argsJson: this.scrub(sessionId, argsJson), resultSummary: this.scrub(sessionId, resultSummary), ok, durationMs });
    this.d.rpc.broadcast("mcp.call", row);
  }

  /** Longest provider-name prefix of `fullName` — unless an ENABLED server row's still-longer name
   *  out-prefixes every provider, in which case the row keeps the call (`resolveCall` will find it) and
   *  this returns null. An exact-length tie goes to the provider: Realm's own tools win over a config
   *  row that happens to share their name. Under an only-mode toolset restriction (W5) only the ALLOWED
   *  providers compete, and the server-row shadow check is skipped — rows are invisible to a restricted
   *  session, so a row name must never be able to steal (and thereby block) its provider calls. Under
   *  exclude mode (Plan 13 W1) the excluded providers never compete, and rows — visible there — keep
   *  their shadow rights. */
  private resolveProvider(spaceId: string, fullName: string, toolset: SessionToolset): { p: RealmToolProvider; tool: string } | null {
    let best: RealmToolProvider | null = null;
    for (const p of this.providers.values()) {
      if (!providerVisible(p.name, toolset)) continue;
      if (fullName.startsWith(`${p.name}__`) && (!best || p.name.length > best.name.length)) best = p;
    }
    if (!best) return null;
    if (!Array.isArray(toolset)) {
      const row = this.resolveCall(spaceId, fullName);
      if (row && row.serverName.length > best.name.length) return null;
    }
    return { p: best, tool: fullName.slice(best.name.length + 2) };
  }

  /** See the class doc comment's "Tool naming" section for why this is a longest-enabled-prefix match
   *  rather than a split on the first `__`. Enabled servers ONLY — see `handleCall`'s comment on why a
   *  disabled server's name must never win this match. */
  private resolveCall(spaceId: string, fullName: string): { serverId: string; serverName: string; tool: string } | null {
    const match = longestPrefixMatch(fullName, this.d.mcp.effectiveServerIds(spaceId).map((id) => this.d.servers.get(id)).filter((r): r is McpServerRow => r !== null));
    return match ? { serverId: match.row.id, serverName: match.row.name, tool: match.tool } : null;
  }

  /** The server's own name for a tool the agent called by its gateway name — the same, unless
   *  `gatewayToolName` shortened it, which only a name at the full length can have been. */
  private async listedToolName(serverId: string, serverName: string, tool: string): Promise<string> {
    if (`${serverName}__${tool}`.length !== MCP_GATEWAY_TOOL_NAME_MAX) return tool;
    if (await this.d.hub.toolOf(serverId, tool).catch(() => null)) return tool;
    const listed = await this.d.hub.tools(serverId).catch(() => []);
    return listed.find((t) => gatewayToolName(serverName, t.name) === `${serverName}__${tool}`)?.name ?? tool;
  }

  /** Same longest-prefix match as `resolveCall`, but over EVERY known server row regardless of
   *  enablement — used only to attribute a blocked-call log entry to a real (if disabled) server, never
   *  for routing. Keeping this a separate method (rather than an "include disabled" flag on `resolveCall`)
   *  is what guarantees a disabled server's longer name can never shadow an enabled one's shorter name
   *  in the match that actually decides where a call goes. */
  private resolveAnyServer(fullName: string): { row: McpServerRow; tool: string } | null {
    return longestPrefixMatch(fullName, this.d.servers.list());
  }
}

/**
 * The name the gateway lists a server's tool under: `<server>__<tool>`, or, where that is longer than
 * `MCP_GATEWAY_TOOL_NAME_MAX` (the Claude CLI would drop the tool without a word), as much of it as fits
 * followed by `_` and a hash of the tool's name, so two long names that start alike stay apart. The
 * `<server>__` prefix always survives — `MCP_SERVER_NAME_MAX` leaves room for it — so the call still
 * routes, and `listedToolName` maps the short name back.
 */
export function gatewayToolName(server: string, tool: string): string {
  const full = `${server}__${tool}`;
  if (full.length <= MCP_GATEWAY_TOOL_NAME_MAX) return full;
  const hash = createHash("sha256").update(tool).digest("hex").slice(0, MCP_TOOL_NAME_HASH_LENGTH);
  return `${full.slice(0, MCP_GATEWAY_TOOL_NAME_MAX - hash.length - 1)}_${hash}`;
}

/** The longest `"<row.name>__"` prefix of `fullName` among `rows`, or null if none matches. Shared by
 *  `resolveCall` (enabled rows, for routing) and `resolveAnyServer` (every row, for blocked-call
 *  attribution) so the matching rule itself — and the reasoning in the class doc comment's "Tool naming"
 *  section for why it is longest-match rather than split-on-first-`__` — lives in exactly one place. */
function longestPrefixMatch(fullName: string, rows: readonly McpServerRow[]): { row: McpServerRow; tool: string } | null {
  let best: McpServerRow | null = null;
  for (const row of rows) {
    const prefix = `${row.name}__`;
    if (fullName.startsWith(prefix) && (!best || row.name.length > best.name.length)) best = row;
  }
  return best ? { row: best, tool: fullName.slice(best.name.length + 2) } : null;
}

/** Whether a session with this toolset shape may see (and route to) the named provider — the ONE
 *  predicate `listTools` and `resolveProvider` share, so listing and routing cannot disagree. */
function providerVisible(name: string, toolset: SessionToolset): boolean {
  if (toolset === null) return true;
  if (Array.isArray(toolset)) return toolset.includes(name);
  return !toolset.exclude.includes(name);
}

const errorResult = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The whole OAuth callback UI: a title, a sentence, and — on failure only — the reason. No stylesheet,
 *  no script, no link back (a loopback page cannot focus the Realm window anyway), and nothing
 *  interpolated that has not been escaped. */
const oauthPage = (title: string, message: string, detail?: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Realm — ${escapeHtml(title)}</title>` +
  `<body style="font: 15px/1.5 system-ui, sans-serif; margin: 4rem auto; max-width: 32rem; padding: 0 1.5rem">` +
  `<p>${escapeHtml(message)}</p>${detail ? `<p style="color:#777">${escapeHtml(detail)}</p>` : ""}</body>`;

/** First text-content block, truncated to `SUMMARY_MAX` chars — never the full payload (an
 *  upstream tool result can be arbitrarily large; Activity shows an excerpt, not a mirror). */
function summarize(result: CallToolResult): string {
  const first = result.content.find((c): c is { type: "text"; text: string } => c.type === "text");
  return truncate(first?.text ?? "");
}
