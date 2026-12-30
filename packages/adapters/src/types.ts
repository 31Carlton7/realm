import type { AgentKind, AgentModel, AlwaysScope, AskAnswers, SessionEvent } from "@realm/contracts";

/**
 * One MCP server on its way to an agent.
 *
 * Since Plan 9 W3 an agent is only ever handed ONE of these per session: the Realm gateway's own `http`
 * entry, minted by `McpGateway.register` and handed straight to an adapter. Third-party server configs
 * (and their secret values) never leave realm-server — the gateway proxies to them instead. This type
 * still carries `stdio`/`sse` variants for the adapter-level plumbing that decodes it, but nothing in
 * `apps/server` constructs one of those anymore, and (Plan 9 W4) no adapter filters by `transport`
 * either — the per-agent transport asymmetry this used to guard against (Codex has no SSE) is now
 * entirely the gateway's problem: it is the only thing that ever dials stdio/http/sse upstream.
 */
export type McpServerConfig =
  | { name: string; transport: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { name: string; transport: "http" | "sse"; url: string; headers: Record<string, string> };

/**
 * How long an agent's MCP client waits on one call to Realm's gateway before giving up on it. The
 * longest call Realm makes legitimately is `agent_wait` at its one-hour maximum, so a minute past
 * that: Realm's own answer, even a timeout, is always the one that lands. Claude takes it in
 * milliseconds (`timeout` on the server entry), Codex in seconds (`tool_timeout_sec`).
 */
export const GATEWAY_TOOL_TIMEOUT_MS = 61 * 60_000;

/**
 * Realm's skills library, handed to an agent **per invocation**. Nothing is ever written into
 * `~/.claude`, `~/.codex`, `~/.cursor` or `~/.agents` — the two routes below are the whole mechanism.
 *
 * The server stages one directory per space that is simultaneously both shapes, because the two agents
 * want the same tree from different heights:
 *
 *   <staged>/                      ← `pluginPath`: a Claude local plugin
 *     .claude-plugin/plugin.json
 *     skills/                      ← `root`: a Codex extra skills root
 *       <id>/SKILL.md              (a symlink to <realmHome>/skills/<id>; both agents follow it)
 *
 * Absent (`undefined`) means "Realm is not managing skills for this session" — every adapter must then
 * behave exactly as it did before this option existed. That is not the same as an empty library: see
 * ClaudeAdapter, where being handed a library also isolates the session from the user's own settings.
 */
export type SkillsInjection = {
  /** Claude Code: `plugins: [{ type: "local", path: pluginPath }]`. */
  pluginPath: string;
  /** Codex: `skills/extraRoots/set { extraRoots: [root] }`. Contains `<id>/SKILL.md` directly. */
  root: string;
};

export type StartOptions = {
  cwd: string;
  model?: string | null;
  effort?: string | null;
  permissionMode?: string;
  /** The session has ASKED for fast mode. `claude` and `codex` act on it (`AGENT_FAST_MODE`); every
   *  other adapter ignores it, and none of them is obliged to report back — the honest answer for an
   *  engine with no such concept is silence, which the prompter reads as "no switch to offer". */
  fastMode?: boolean;
  systemContext?: string;
  /** Context the session's first prompt carries, after `systemContext` and everything else the agent
   *  is handed before it: not sent again on a `resume`, whose conversation holds it, but sent again
   *  after a compaction, which replaces that conversation. Claude only. */
  firstPromptContext?: string;
  /**
   * Realm keeps this session's memory, in this folder of the user's memory repo. Claude writes its
   * own auto-memory here instead of under `~/.claude/projects` (the `autoMemoryDirectory` setting,
   * per invocation); Codex turns its own memories off for the thread, so it keeps no second store.
   * Absent, every engine keeps its memory where it always has.
   */
  memoryDirectory?: string;
  /**
   * The context window, in tokens, the agent compacts its conversation against, when it should be
   * smaller than the model's. Realm sets it on a teammate's home chat only. Claude reads it; every other
   * engine keeps its own compaction.
   */
  autoCompactWindow?: number;
  /** What to tell the agent straight after it compacts its conversation, if anything. Claude only. */
  afterCompaction?: () => string | undefined;
  /**
   * Whether a plan the agent finishes now goes back to whoever is waiting on this session instead of
   * to the person: true while a delegation waits on its report. Asked at each plan, because that can
   * change mid-session. Claude only, the one engine whose plan waits on an approval.
   */
  handsBackPlan?: () => boolean;
  /** Since Plan 9 W3, `apps/server` always sends exactly ONE entry: the gateway's own `http` endpoint —
   *  enablement or not, `fake` included (its adapter simply never reads it). Only tests pass `[]`. */
  mcpServers: McpServerConfig[];
  /** Omitted for agents Realm cannot inject skills into (see AGENT_SKILL_SUPPORT), and for a space
   *  whose enabled skill set is empty. */
  skills?: SkillsInjection;
  resume?: string | null;
  /**
   * A turn that reads what it is sent and answers, and can do nothing else: a meeting's summary,
   * whose message is other people's speech. Claude starts with no built-in tools and none of the
   * person's own settings, hooks, CLAUDE.md or MCP servers. No other engine has such a switch, so
   * each keeps the tools its own default mode gives it.
   */
  answerOnly?: boolean;
  /** `false` asks the agent to keep no session file of its own for this conversation, where it has a
   *  switch for that. Claude does (`persistSession`) and Codex does (an `ephemeral` thread); every
   *  other engine keeps what it always keeps. A meeting's summary turn sets it, so the transcript it
   *  reads is not left under `~/.claude` or `~/.codex`. */
  persistSession?: boolean;
  env?: Record<string, string>;
  /**
   * Last look at the argv before it becomes a process. Realm's execution sandbox passes one of these
   * (`ExecutionSandboxService.wrap`); given the command and arguments an adapter was about to spawn,
   * it answers with what to spawn instead — `/usr/bin/sandbox-exec` with a compiled Seatbelt profile
   * and the original command behind a `--`.
   *
   * **Passed straight through, never interpreted.** An adapter hands it whatever it was going to
   * spawn and spawns what comes back. Nothing here inspects the result, branches on it, or tries to
   * decide whether the wrapping was worth doing — that decision belongs to the server, which is the
   * only thing that knows the space's posture.
   *
   * **It MAY THROW — let it.** A throw means the sandbox could not be applied and the session must
   * not start: the whole design rests on there being no path where a failed wrap yields an
   * unconfined spawn. An adapter that caught this and spawned the original command would turn the
   * feature into decoration. Report it the way a failed boot is reported; never recover from it.
   *
   * Absent means spawn exactly what the adapter has always spawned. The server omits it for a space
   * whose posture is `off`, so an un-opted-in user's process plumbing is untouched by this feature
   * rather than merely equivalent to what it was.
   */
  wrap?: (command: string, args: string[]) => { command: string; args: string[] };
  /** Diagnostic sink for provider stderr / log lines. */
  onLog?: (line: string) => void;
  /** Keeps a picture a tool result carried (a screenshot tool's base64 block) and answers with the
   *  path it was saved at, or null when it could not be. The server owns where; an adapter only hands
   *  over the bytes, so a picture never reaches the session's log as base64. */
  saveToolImage?: SaveToolImage;
};

export type SaveToolImage = (image: { toolUseId: string; index: number; mime: string; data: string }) => string | null;

/**
 * A skill the server resolved from an `@`-mention for THIS message (Plan 8 W4). By the time it is
 * here it has been re-validated: enabled and valid in the session's space, on an agent whose session
 * was actually started with the library. Each adapter maps it to its own wire — Claude prepends
 * `/realm:<name>` (position 0 is the only place the SDK dispatches a slash command), Codex adds a
 * native `{ type: "skill" }` input item. `text` never contains a literal `@name` for it — the server
 * already stripped the `@` (see contracts/mentions.ts).
 *
 * `name` is the frontmatter name — the identity BOTH agents invoke by (proven live: a plugin skill
 * whose frontmatter name differs from its directory surfaces as `realm:<frontmatter-name>`, and
 * Codex's skills/list reports frontmatter names). `id` is the library directory, for display and
 * validation only. `path` is the skill's `SKILL.md` in Realm's library — the staged trees symlink
 * back to it, so it is the one path that is true for every session.
 */
export type SkillMention = { id: string; name: string; path: string };

/** `skills` are the message's resolved mentions in the order the text names them; absent when there
 *  are none. Several are handed over together: the `/` list puts one after another in a sentence. */
export type UserMessage = { text: string; attachments: { path: string; mime: string }[]; skills?: SkillMention[] };
export type PermissionDecision = "allow" | "allow_always" | "deny";

export interface AgentHandle {
  readonly events: AsyncIterable<SessionEvent>;
  /** Resolves once the message has been accepted (attachments read and enqueued); errors are reported as `error` events. */
  send(message: UserMessage): Promise<void>;
  /** Deliver a Realm-authored report through the harness's synthetic turn input. */
  sendDelegationReports?(text: string): Promise<void>;
  /**
   * Replace the conversation so far with a summary of it, between turns: no `status`, so the session
   * reads as idle throughout, and only what came of it is reported (`compacted`, `usage`). A message
   * sent meanwhile cancels it and is answered from the whole conversation. Resolves with whether it
   * compacted. Absent on an engine that compacts only by itself.
   */
  compact?(): Promise<boolean>;
  /** True from a harness-owned task wake until its result, including before its status is pumped. */
  nativeTaskTurnActive?(): boolean;
  /** `answers` is carried only by a question (`permission_request.ask`): question id -> what was chosen
   *  or typed. An adapter that raised no question ignores it and answers the plain allow/deny it
   *  always did. `scope` is how far an `allow_always` on a shell command reaches, where the person
   *  chose one; an adapter that keeps no such rules answers the plain `allow_always`. */
  respondPermission(requestId: string, decision: PermissionDecision, answers?: AskAnswers, scope?: AlwaysScope): void;
  interrupt(): Promise<void>;
  /** `effort: null` is "the model's own default" — a level the session no longer asks for, not one
   *  left unsaid; `model: null` is the agent's own default model the same way. Rejects with
   *  `RestartRequiredError` when the running agent takes a permission mode only at launch. */
  setOptions(opts: { model?: string | null; effort?: string | null; permissionMode?: string; fastMode?: boolean }): Promise<void>;
  dispose(): Promise<void>;
}

/**
 * The running agent would not switch to the permission mode it was handed, and a fresh start of it
 * would: it takes that mode at launch. The session's row already holds the mode, so starting the agent
 * again on the same conversation is how the switch lands. Anything else `setOptions` rejects with is a
 * refusal no restart fixes.
 */
export class RestartRequiredError extends Error {
  constructor(message: string) { super(message); this.name = "RestartRequiredError"; }
}

/**
 * `models` is the provider's live catalog, when the adapter has a channel to ask on: Codex answers
 * app-server `model/list`, Cursor reports `availableModels` on ACP `session/new`. `null`/absent means
 * "cannot enumerate" — Claude has no such channel (the curated static list in contracts stands in),
 * and an unavailable CLI obviously can't be asked. Never an invented list: ids here are ids the
 * provider itself handed over, verbatim.
 */
export type ProbeResult = { kind: AgentKind; available: boolean; version: string | null; loggedIn: boolean | null; reason: string | null; models?: AgentModel[] | null;
  /** The CLI was there but died or hung on the probe (`probeCrashed`), so whether it works is unknown. */
  crashed?: boolean;
  /** Claude only: the `claude` on PATH that was passed over for Realm's own copy because it is older
   *  than CLAUDE_MIN_VERSION. `version` above is the copy that runs. */
  skipped?: { binPath: string; version: string };
  /** The exit code of an ACP child that exited before it answered `initialize`: the CLI is installed,
   *  but its ACP server cannot start (Hermes without its ACP add-on). */
  acpExitCode?: number;
  /** An agent's reasoning levels where they are a session setting (an ACP `thought_level` option), with
   *  the one it starts on. Absent where the agent offers none, or was not asked. */
  efforts?: { id: string; label: string }[]; defaultEffort?: string | null };

export interface AgentAdapter {
  readonly kind: AgentKind;
  probe(): Promise<ProbeResult>;
  start(opts: StartOptions): AgentHandle;
}

export type AdapterRegistry = Partial<Record<AgentKind, AgentAdapter>>;
