import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawn as nodeSpawn } from "node:child_process";
import { query as sdkQuery, type EffortLevel, type Options, type PermissionResult, type PermissionUpdate, type SDKMessage, type SDKUserMessage, type Settings, type SpawnOptions, type SpawnedProcess, type Query } from "@anthropic-ai/claude-agent-sdk";
import { type AgentModel, CLAUDE_EFFORT_LEVELS, claudeModelName, ASK_PERMISSION_MODE, REALM_READ_ONLY_TOOLS, MAX_ATTACHMENT_BYTES, askCardFromAskUserQuestion, claudeAnswers, fullAccessAllows, fullAccessLogLine, loggableAnswers, mergeWindows, newId, normalizeAnswers, planWindowLabel, sessionEvent, type AskAnswers, type AlwaysScope, bashRuleContent, type AskCard, type PlanAlert, type PlanWindow, type SessionEvent, type SessionEventPayload } from "@realm/contracts";
import { AsyncQueue } from "../event-queue";
import { createSdkMapper, type ChainCursor } from "./map-sdk-message";
import { probeClaudeBinary } from "./probe";
import { carrySettingsAuth } from "./settings-auth";
import type { AgentAdapter, AgentHandle, McpServerConfig, PermissionDecision, ProbeResult, StartOptions, UserMessage } from "../types";
import { GATEWAY_TOOL_TIMEOUT_MS, RestartRequiredError } from "../types";

type QueryFn = typeof sdkQuery;
/** How long the model list may take. It answered in 0.8–1.5 s live; past this the CLI is unwell. */
const MODEL_LIST_TIMEOUT_MS = 15_000;
/** The keys `Settings` actually declares. The SDK's type ends in `[k: string]: unknown`, so a
 *  `satisfies Settings` passes any misspelling; this is the same type without that catch-all. */
type DeclaredSettings = { [K in keyof Settings as string extends K ? never : number extends K ? never : K]?: Settings[K] };
/** A model id without its bracketed variant: `claude-opus-5-5[1m]` is the 1M-context build of
 *  `claude-opus-5-5`, the same model to everything but the window. */
const modelBase = (id: string | undefined): string | undefined => id?.replace(/\[[^\]]*\]$/, "");

/**
 * The CLI's fast-mode answer for every model in its `supportedModels()` list, keyed the way a
 * prompter that has started nothing will ask: by the id a session would pin, or "" for the CLI's own
 * `default` row — what a session with no model runs.
 *
 * The same precedence `reportFastModeSupport` uses for one model, applied to all of them: an entry
 * naming the id itself outranks a context-window variant of it (`opus[1m]` → `claude-opus-5-5[1m]`),
 * and a variant only speaks for an id nothing else has named. Rows that state nothing are skipped —
 * silence is not a `no`.
 */
/** The levels the SDK's `effort` takes (`EffortLevel`). A session's level can come from another
 *  harness — Codex's `minimal`, kept across an agent switch — and that is one Claude has no word for. */
const CLAUDE_EFFORTS: ReadonlySet<string> = new Set<EffortLevel>(CLAUDE_EFFORT_LEVELS);
const claudeEffort = (e: string | null | undefined): EffortLevel | undefined => (e && CLAUDE_EFFORTS.has(e) ? e as EffortLevel : undefined);

/**
 * The CLI's effort levels for every model in its `supportedModels()` list, keyed the way
 * `fastModeByModel` keys its answers. `supportsEffort: false` is an answer — no levels at all — and a
 * row that says nothing about effort is left out rather than filed as either.
 */
export function effortByModel(rows: readonly { value: string; resolvedModel?: string; supportsEffort?: boolean; supportedEffortLevels?: readonly string[] }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows) {
    const levels = r.supportsEffort === false ? [] : Array.isArray(r.supportedEffortLevels) ? r.supportedEffortLevels.filter((l) => CLAUDE_EFFORTS.has(l)) : null;
    if (levels === null) continue;
    const isDefault = r.value === "default";
    if (isDefault) out[""] = levels;
    const base = modelBase(isDefault ? r.resolvedModel : r.resolvedModel ?? r.value);
    if (!base) continue;
    if (!isDefault && (r.value === base || r.resolvedModel === base)) out[base] = levels;
    else if (!(base in out)) out[base] = levels;
  }
  return out;
}

export function fastModeByModel(rows: readonly { value: string; resolvedModel?: string; supportsFastMode?: boolean }[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const r of rows) {
    if (typeof r.supportsFastMode !== "boolean") continue;
    const isDefault = r.value === "default";
    if (isDefault) out[""] = r.supportsFastMode;
    const base = modelBase(isDefault ? r.resolvedModel : r.resolvedModel ?? r.value);
    if (!base) continue;
    if (!isDefault && (r.value === base || r.resolvedModel === base)) out[base] = r.supportsFastMode;
    else if (!(base in out)) out[base] = r.supportsFastMode;
  }
  return out;
}

/**
 * The picker's Claude models, read off the CLI's own `supportedModels()` — so a CLI that learns a
 * model brings it to the picker with no change to Realm.
 *
 * Rows are aliases (`default`, `opus[1m]`, `sonnet`) as often as ids, so each is filed under the
 * model it resolves to: the context-window variant and the release date come off (`claude-opus-5-5`,
 * `claude-haiku-4-5`), which are the ids a session pins and the keys fast-mode and effort answers are
 * remembered under. The CLI's order is kept; the first row naming a model wins; `default` marks the
 * model an un-pinned session runs. A row that resolves to nothing Claude-shaped is skipped.
 */
export function claudeModels(rows: Parameters<typeof effortByModel>[0] & Parameters<typeof fastModeByModel>[0]): AgentModel[] {
  const efforts = effortByModel(rows);
  const fast = fastModeByModel(rows);
  const byId = new Map<string, AgentModel>();
  for (const r of rows) {
    const id = modelBase(r.resolvedModel ?? r.value)?.replace(/-\d{8}$/, "");
    const label = id ? claudeModelName(id) : null;
    if (!id || !label) continue;
    const row = byId.get(id) ?? { id, label };
    if (r.value === "default") row.isDefault = true;
    if (!byId.has(id)) {
      const levels = efforts[id];
      if (levels && levels.length > 0) row.efforts = levels;
      if (fast[id] !== undefined) row.fastMode = fast[id];
      byId.set(id, row);
    }
  }
  return [...byId.values()];
}

/**
 * The truncating half of a resume: put the model back where a checkpoint found it.
 *
 * `resumeAt` is a chain-entry uuid of the session named by `resume`, and `resumeDropsTurn` is the
 * prompt uuid of the one turn past it that the caller means to discard. They ride TOGETHER or not at
 * all: `resumeSessionAt` alone is the SDK's unvalidated truncation, which would silently discard a
 * queued message or a task notification the session absorbed mid-turn, and refusing to do that
 * silently is the entire point of the pair.
 *
 * Declared here rather than on `StartOptions` because these two fields are Claude's and no other
 * adapter has anything to map them onto (`AGENT_CONVERSATION_REWIND` says why). They reach `start` as
 * extra properties on the options object, which is structurally what `StartOptions` permits; promoting
 * them into `StartOptions` proper is a one-line change in `../types` whenever a second agent gains a
 * truncating resume, and this type then collapses into it.
 *
 * PRINT/HEADLESS LANE ONLY, and this adapter is on it: the pair is honoured by the print-mode CLI, the
 * Agent SDK and ProcessTransport. An interactive `claude --resume` accepts both and ignores them — no
 * truncation, no guard, no error — so nothing here may be reused to drive an interactive boot and go on
 * expecting the guard to be armed.
 */
export type ClaudeResumeFork = { resumeAt?: string | null; resumeDropsTurn?: string | null };

/** What `ClaudeAdapter.start` really returns: an `AgentHandle` that can also say where the provider's
 *  chain stood at the end of the last settled turn. Every other adapter returns a bare handle, because
 *  none of the other wires carries a chain entry to report. */
export type ClaudeHandle = AgentHandle & { chainCursor(): ChainCursor };

/**
 * `Options.mcpServers` for the SDK: a record keyed by name (`sdk.d.ts:1734`), whose members are the
 * three process transports — `{type:'stdio',command,args,env}` and `{type:'http'|'sse',url,headers}`.
 *
 * No filtering happens here: since Plan 9 W3 `servers` is always exactly the gateway's own `http` entry
 * (or empty), and Claude takes every transport anyway.
 *
 * The one addition is `timeout`. Without it Claude aborts a call that has sent "no response or
 * progress for 300s" — its own words, seen on `agent_wait` — and names the per-server timeout as the
 * way to allow longer silent runs. The gateway's heartbeat keeps a call from going silent; this keeps
 * a call that legitimately runs to the hour from being cut off short of Realm's own answer.
 */
export function claudeMcpServers(servers: readonly McpServerConfig[]): Record<string, unknown> {
  return Object.fromEntries(servers.map((s) => [
    s.name,
    s.transport === "stdio"
      ? { type: "stdio" as const, command: s.command, args: s.args, env: s.env }
      : { type: s.transport, url: s.url, headers: s.headers, timeout: GATEWAY_TOOL_TIMEOUT_MS },
  ]));
}

/**
 * The most of one MCP tool result the CLI puts in the conversation, in tokens (`MAX_MCP_OUTPUT_TOKENS`).
 * Every tool reaches Claude through the gateway, Realm's own included, so this is the cap on all of
 * them. The CLI's own default is 25,000; past the cap it writes the whole result to a file in the
 * session's folder and gives the model the path to read it from (a result with images is cut instead).
 * A second threshold, in characters, does the same; the gateway lifts that one on each tool it lists
 * (`RESULT_SIZE_META` in apps/server's `mcp/gateway.ts`).
 *
 * Half of the smallest window Realm runs Claude in (Haiku 4.5's 200,000): a result that size still
 * leaves room for the system prompt, the tools and the reply, and a compaction can make room for the
 * rest of the conversation. Past the window itself a result could not be sent at all, and the turn
 * would end; the file keeps anything larger readable. A value the user set in the environment wins.
 */
export const CLAUDE_MCP_OUTPUT_TOKENS = 100_000;
const MCP_OUTPUT_ENV = { MAX_MCP_OUTPUT_TOKENS: String(CLAUDE_MCP_OUTPUT_TOKENS) };

/**
 * W4's double-prompt fix, read-only half ONLY. The SDK asks `canUseTool` for every MCP tool — which
 * Realm bridges to an ApprovalCard — so a `browser_snapshot` that Realm's own broker lets run free
 * would still raise a card from Claude's side. Pre-allowing Realm's READ-ONLY gateway tools via
 * `Options.allowedTools` makes reads promptless end to end.
 *
 * Tool naming, verified against the gateway (`apps/server/src/mcp/gateway.ts`): every session's one
 * MCP server is the gateway entry named `realm`, whose provider tools are re-exported as
 * `<provider>__<tool>`; the SDK prefixes MCP tools as `mcp__<serverName>__<toolName>` — so
 * `mcp__realm__realm-browser__browser_snapshot` etc. Derived from `opts.mcpServers` rather than a
 * literal "realm" so a renamed gateway entry cannot silently orphan the allow-list.
 *
 * MUTATING tools are deliberately NOT here and must never be. `REALM_READ_ONLY_TOOLS` is the same
 * list the gateway marks `readOnlyHint` for Codex, so the two engines prompt for the same tools, and
 * the test pins its exact expansion.
 */
export function claudeAllowedTools(servers: readonly McpServerConfig[]): string[] {
  return servers.flatMap((s) => REALM_READ_ONLY_TOOLS.map((t) => `mcp__${s.name}__${t}`));
}

/**
 * The BUILT-IN tools an Ask session may run — read and search, and nothing that changes anything.
 *
 * An allow-list, never a deny-list. Ask's whole value is that it is enforced, and a deny-list fails
 * open: the next tool the CLI ships, and every tool of every MCP server a space adds, would be
 * allowed by default until somebody remembered to name it.
 *
 * `Bash` is absent and that is the point. Nothing can decide from a command string whether it
 * mutates — `git log` and `git reset --hard` are the same shape, and a shell can write a file
 * through a hundred spellings. Guessing is exactly the lie this mode exists to avoid, and Cursor's
 * own `ask` mode draws the line in the same place: "no edits or command execution".
 *
 * `Task` is absent for the same fail-closed reason: whether the SDK routes a subagent's tool calls
 * back through this `canUseTool` is not something Realm can assert from the published types, and a
 * subagent that edits is an edit.
 *
 * `TodoWrite` and `AskUserQuestion` are in: one writes the agent's own checklist and the other asks
 * the user a question. Neither touches the repo.
 */
const CLAUDE_ASK_BUILTINS = ["Read", "Glob", "Grep", "NotebookRead", "WebFetch", "WebSearch", "TodoWrite", "AskUserQuestion"] as const;

/**
 * Every tool name an Ask session may run, for a session with these MCP servers.
 *
 * The MCP half is `claudeAllowedTools` itself rather than a second list: those are Realm's read-only
 * gateway tools, they are already pre-allowed for every session, and deriving them here
 * means Ask can never disagree with what the rest of the adapter calls read-only.
 */
export function claudeAskTools(servers: readonly McpServerConfig[]): Set<string> {
  return new Set<string>([...CLAUDE_ASK_BUILTINS, ...claudeAllowedTools(servers)]);
}

/**
 * Realm's mode onto the SDK's `PermissionMode`, whose union is
 * `default | acceptEdits | bypassPermissions | plan | dontAsk | auto` and has no "ask".
 *
 * Ask becomes `default` because that is the mode under which `canUseTool` is consulted for every
 * call, and `canUseTool` is where Ask is enforced. `acceptEdits` and `bypassPermissions` let calls
 * through without asking, so sending either would hand the mode's one gate its own bypass.
 */
export function claudeSdkPermissionMode(mode: string | null | undefined): string {
  return mode === ASK_PERMISSION_MODE || !mode ? "default" : mode;
}

/**
 * Whether the CLI can be launched able to switch into `bypassPermissions` later
 * (`--allow-dangerously-skip-permissions`). Not as root: there the CLI exits at boot when either bypass
 * flag is on its argv ("cannot be used with root/sudo privileges"), unless `IS_SANDBOX=1` says the root
 * is a container's — so the flag would cost every session its start, not only its switch.
 */
function bypassSwitchable(env: Record<string, string | undefined>): boolean {
  return process.getuid?.() !== 0 || env.IS_SANDBOX === "1";
}

/** What to say when Claude Code keeps a session out of Full access, in place of its own words, which
 *  name a mode id and a flag the person never chose. */
function fullAccessRefusal(reason: string, switchable: boolean): string {
  if (!switchable) return "Claude Code doesn't allow Full access while Realm runs as root. The session keeps its current mode.";
  if (reason.includes("disabled by settings")) return "Full access is turned off in Claude Code's settings (permissions.disableBypassPermissionsMode). The session keeps its current mode.";
  return `Claude Code didn't switch this session to Full access, so it keeps its current mode. It said: ${reason}`;
}

/**
 * What "Allow always" hands back to the CLI. The CLI writes a `userSettings` update to
 * ~/.claude/settings.json and the project ones to <cwd>/.claude, which outlive Realm, so every update
 * is held to `session`. An allow rule with no content allows the whole tool (all of Bash) and
 * bypassPermissions silences every card; one click remembers neither.
 */
function sessionOnly(suggestions: readonly PermissionUpdate[]): PermissionUpdate[] {
  const wholeTool = (r: { ruleContent?: string }) => !r.ruleContent?.trim() || r.ruleContent.trim() === "*";
  return suggestions.flatMap((u): PermissionUpdate[] => {
    if (u.type === "setMode") return u.mode === "bypassPermissions" ? [] : [{ ...u, destination: "session" }];
    if ((u.type === "addRules" || u.type === "replaceRules") && u.behavior === "allow") {
      const rules = u.rules.filter((r) => !wholeTool(r));
      return rules.length ? [{ ...u, rules, destination: "session" }] : [];
    }
    return [{ ...u, destination: "session" }];
  });
}

/**
 * The rule an "Allow always" with a chosen scope writes, in place of the CLI's own suggestion: the
 * exact command, every command with its prefix, or all of Bash (`bashRuleContent`), held to the
 * session like every other update here. The whole tool is allowed only when the person picked
 * "Any command" by name — the one-click path above never remembers it. Null for anything but a Bash
 * command with a scope.
 */
function scopedRule(toolName: string, input: Record<string, unknown>, scope: AlwaysScope | undefined): PermissionUpdate[] | null {
  if (!scope || toolName !== "Bash" || typeof input.command !== "string" || !input.command.trim()) return null;
  const ruleContent = bashRuleContent(scope, input.command);
  return [{ type: "addRules", rules: [ruleContent === undefined ? { toolName } : { toolName, ruleContent }], behavior: "allow", destination: "session" }];
}

/** `fullAccessAllows` for a card raised before its session was in Full access: whether Claude would
 *  still have asked it there. */
export function runsInFullAccess(toolName: string, input: Record<string, unknown>): boolean {
  return fullAccessAllows("bypassPermissions", { toolName, input });
}

/** Who asks when Claude's own `AskUserQuestion` reaches the card. */
const CLAUDE_ASKER = { kind: "agent", name: "Claude", agent: "claude" } as const;

const STDERR_TAIL_LINES = 50;
/** What a delegated child is told when its plan goes back as its report. */
const PLAN_HANDED_BACK = "Your plan has been handed, in full, to the session that started you, as your report. You stay in plan mode and cannot edit. End your turn now: do not call ExitPlanMode again and do not restate the plan.";
const DISPOSE_TIMEOUT_MS = 3000;
/** How long a message waits for a compaction it cancelled to say it is over. */
const CANCEL_COMPACTION_TIMEOUT_MS = 5_000;

/**
 * The room the CLI gives its skill listing, in characters. Its own default is 1% of the model's
 * context window at 4 characters a token: 40,000 for a 1M model, 8,000 for a 200k one. Over that it
 * drops descriptions to bare names, lowest priority first. Measured with Realm's 55-skill library
 * (19,000 characters): every description fits a 1M model, and a 200k one (claude-sonnet-4-5) kept 2
 * of 53. 100,000 is the CLI's own ceiling for the experiment that raises it. Put under the user's own
 * environment, so a budget they set still wins.
 */
export const CLAUDE_LISTING_ENV = { SLASH_COMMAND_TOOL_CHAR_BUDGET: "100000" } as const;

/**
 * The CLI subprocess, started through Realm's execution sandbox instead of plainly.
 *
 * Installed as `Options.spawnClaudeCodeProcess` and ONLY when a wrap was supplied — see the option
 * for why standing aside matters for everyone else.
 *
 * `wrap` is called outside any `try`: it throws when Seatbelt cannot be applied, and that throw has
 * to travel — the SDK reports it as a process that would not start, which is exactly the outcome a
 * session in a sandboxed space must have. There is no branch here that spawns `o.command` unchanged.
 *
 * Two details the SDK's own `spawnLocalProcess` does that a bare `spawn` would not:
 *
 *  - **stderr is drained.** `SpawnedProcess` has no stderr field, so once a custom spawner is in
 *    play the SDK never reads the child's stderr. A piped-and-unread stderr fills at the OS buffer
 *    (~64KB) and then BLOCKS the CLI mid-write. Draining it into `onStderr` both prevents that and
 *    keeps the diagnostic tail this adapter already builds from `Options.stderr`.
 *  - **`signal` is passed through.** It is the SDK's forwarded abort, which fires only after its
 *    stdin-EOF + grace window (`sdk.d.ts`), so hanging Node's kill on it does not race the CLI's own
 *    graceful shutdown.
 */
function spawnWrapped(o: SpawnOptions, wrap: NonNullable<StartOptions["wrap"]>, onStderr: (data: string) => void): SpawnedProcess {
  const { command, args } = wrap(o.command, o.args);
  const child = nodeSpawn(command, args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (data: string) => onStderr(data));
  // Unhandled, a stream 'error' takes the whole server down with an uncaughtException. The child
  // dying is reported by 'exit'; a stderr read that failed is only a lost diagnostic.
  child.stderr?.on("error", () => {});
  // `sdk.d.ts`: "ChildProcess already satisfies this interface." The only difference TypeScript can
  // see is that `stdin`/`stdout` are nullable on ChildProcess and not on SpawnedProcess — and
  // `stdio: ["pipe","pipe","pipe"]` three lines up is what makes them non-null here.
  return child as unknown as SpawnedProcess;
}

/** Claude adapter on the Agent SDK in streaming-input mode. `canUseTool` is bridged to permission_request/response events. */
export class ClaudeAdapter implements AgentAdapter {
  readonly kind = "claude" as const;
  private queryFn: QueryFn;
  /**
   * The `claude` sessions run: the one the last probe found, which is the one Settings reports and
   * updates — the person's own CLI when it runs and is new enough for the SDK, else Realm's copy (left to
   * the SDK, as `undefined`).
   * Before any probe it is Realm's copy too; the prompter probes on mount, so a session a person
   * starts has one. REALM_CLAUDE_BIN still wins outright.
   */
  private executable: string | undefined;
  /** The last catalog, by the binary and version it was read from: the CLI is only asked again
   *  once one of them changes, so a probe on every prompter mount does not spawn a CLI each time. */
  private catalog: { key: string; models: AgentModel[] } | null = null;
  private readonly probeBinary: typeof probeClaudeBinary;
  constructor(deps: { query?: QueryFn; probe?: typeof probeClaudeBinary } = {}) {
    this.queryFn = deps.query ?? sdkQuery;
    this.probeBinary = deps.probe ?? probeClaudeBinary;
  }

  async probe(): Promise<ProbeResult> {
    const found = await this.probeBinary();
    const bin = found.bundled ? undefined : found.bin ?? undefined;
    this.executable = bin;
    const models = found.probe.available ? await this.listModels(bin, found.probe.version) : null;
    return { kind: this.kind, ...found.probe, models };
  }

  /**
   * Ask the CLI for its model list without starting a turn: a query whose prompt never yields still
   * completes the handshake `supportedModels()` answers from, and nothing reaches the API. User
   * settings, MCP servers and the session file are all left out — this process exists to answer one
   * question. `null` on any failure: the picker falls back to the curated list.
   */
  private async listModels(bin: string | undefined, version: string | null): Promise<AgentModel[] | null> {
    const key = `${bin ?? "bundled"}|${version ?? ""}`;
    if (this.catalog?.key === key) return this.catalog.models;
    const idle = new AsyncQueue<SDKUserMessage>();
    let q: Query | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      q = this.queryFn({ prompt: idle, options: {
        cwd: tmpdir(), pathToClaudeCodeExecutable: process.env.REALM_CLAUDE_BIN || bin,
        settingSources: [], mcpServers: {}, strictMcpConfig: true, persistSession: false,
      } });
      const rows = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("supportedModels timed out")), MODEL_LIST_TIMEOUT_MS); }),
      ]);
      const models = claudeModels(rows);
      if (models.length === 0) return null;
      this.catalog = { key, models };
      return models;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      idle.close();
      q?.close();
    }
  }

  start(opts: StartOptions & ClaudeResumeFork): ClaudeHandle {
    const events = new AsyncQueue<SessionEvent>();
    const input = new AsyncQueue<SDKUserMessage>();
    const pending = new Map<string, { resolve: (r: PermissionResult) => void; toolName: string; suggestions: PermissionUpdate[]; input: Record<string, unknown>; ask: AskCard | null }>();
    const abort = new AbortController();
    const mapper = createSdkMapper({ resumed: Boolean(opts.resume) });
    const stderrTail: string[] = [];
    let q: Query | null = null;
    /** Resolved the moment `pump` has its query — or has given up getting one. `interrupt` and
     *  `setOptions` talk to `q`, and during the settings-auth carry there is no `q` to talk to:
     *  without this gate, a model, effort or mode change in that first second would land on
     *  `q?.` as a silent no-op and simply vanish. */
    let qSpawned!: () => void;
    const qUp = new Promise<void>((resolve) => { qSpawned = resolve; });
    // Tracked rather than read off `options`, because Ask has to hold on a LIVE session: the mode can
    // change mid-turn and `Options` is only ever read at start.
    let permissionMode = opts.permissionMode ?? "default";
    const askTools = claudeAskTools(opts.mcpServers);
    let running = false;
    let nativeTaskTurn = false;
    /** The compaction Realm asked for between turns (`compact`), until the CLI's result for it.
     *  `late`: its cancel outlived the wait, and messages went out without its result (`unwind`). */
    let compaction: {
      compacted: boolean; over: Promise<boolean>; done: (compacted: boolean) => void; cancelled?: Promise<void>;
      late?: { sent: Set<string>; held: SDKMessage[] };
    } | null = null;
    const endCompaction = () => { const c = compaction; compaction = null; c?.done(c.compacted); };
    /** Messages waiting in `cancelCompaction`, and the Stops pressed while any were. */
    let holding = 0;
    let stops = 0;
    /** Cancelling takes the CLI milliseconds and leaves the conversation as it was, where finishing
     *  can take a minute, so a message never waits for one. It does wait for both the interrupt's
     *  answer and the compaction's own result: sent before the result, it is lost with the cancelled
     *  work, and sent before the answer, it can be what the interrupt stops. One interrupt however
     *  many messages arrive, and bounded, so a CLI that never says costs a pause and not the message.
     *  False when a Stop came while the message waited: it never reached the CLI, so it is dropped. */
    const cancelCompaction = async (): Promise<boolean> => {
      const c = compaction;
      if (!c) return true;
      c.cancelled ??= (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const interrupted = (async () => { try { await q?.interrupt(); } catch { /* the process is gone; the pump reports it */ } })();
        await Promise.race([Promise.all([interrupted, c.over]), new Promise<void>((res) => { timer = setTimeout(res, CANCEL_COMPACTION_TIMEOUT_MS); })]);
        clearTimeout(timer);
        if (compaction === c) c.late = { sent: new Set(), held: [] };
      })();
      const stop = stops;
      holding++;
      try { await c.cancelled; } finally { holding--; }
      return stop === stops;
    };
    /** The turn a message past a late compaction began, until a result settles it. That result can
     *  be swallowed as the compaction's own (`unwind`), so a Stop on this turn settles it itself. */
    let lateTurn: { settled: Promise<void>; settle: () => void; sent: Set<string> } | null = null;
    /** The uuids of turns a Stop settled itself (`interrupt`), whose results may yet come (`dropStale`).
     *  `summaryOwed`: one of those Stops ended a late compaction before any result came for it. */
    const stale = new Set<string>();
    let summaryOwed = false;
    /** Whether a Stop's turn settles within the wait a cancel gets. */
    const answered = async (turn: { settled: Promise<void> }) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settled = await Promise.race([turn.settled.then(() => true), new Promise<boolean>((res) => { timer = setTimeout(() => res(false), CANCEL_COMPACTION_TIMEOUT_MS); })]);
      clearTimeout(timer);
      return settled;
    };
    /** Past the wait, a message carries a uuid of its own, which the CLI echoes on its answer as
     *  `user_message_uuid`: how `unwind` knows the answer from the cancelled compaction. */
    const pushPastCompaction = (m: SDKUserMessage) => {
      const late = compaction?.late;
      if (!late) { input.push(m); return; }
      if (!lateTurn) { let settle!: () => void; lateTurn = { settled: new Promise<void>((res) => { settle = res; }), settle, sent: new Set() }; }
      const uuid = randomUUID();
      late.sent.add(uuid);
      lateTurn.sent.add(uuid);
      input.push({ ...m, uuid });
    };
    /**
     * A turn a Stop settled itself can still get its result, with the next message's turn running.
     * It echoes the stopped message's uuid, so only its usage is reported: the tokens were spent, and
     * the rest would settle a turn that is not its own. The CLI answers in order, so a result for a
     * later turn means none of these is coming; a summary's, with no turns and no echo, says nothing of
     * them. A summary still owed answers before the stopped turn, so while that turn's result is
     * owed too, a result with no turns and no echo is the summary's, and only its usage is reported.
     * Any other result that echoes nothing passes as before.
     */
    async function* dropStale(source: AsyncIterable<SDKMessage>): AsyncGenerator<SDKMessage> {
      const spent = (msg: SDKMessage) => {
        for (const e of mapper.map(msg)) {
          if (e.type !== "usage") continue;
          const u = sessionEvent("usage", { ...e.payload, fastModeRequested: turnFast });
          void reportContextUsage(u.payload);
          events.push(u);
        }
      };
      for await (const msg of source) {
        if (msg.type === "result" && stale.size > 0) {
          const echoed = (msg as { user_message_uuid?: string }).user_message_uuid;
          if (echoed !== undefined && stale.delete(echoed)) { summaryOwed = false; spent(msg); continue; }
          if (echoed !== undefined || msg.num_turns > 0) stale.clear();
          if (stale.size > 0 && summaryOwed) { summaryOwed = false; spent(msg); continue; }
        }
        yield msg;
      }
    }
    /**
     * The CLI's messages, with the end of a compaction whose cancel outlived the wait told apart from
     * the answer to what went out after it. The compaction's result may come yet, or never: ended at
     * the cap, a late one would settle the answer's turn; left to the pump, a missing one would leave
     * the answer swallowed and the chat running. Read from the CLI (2.1.333, SDK 0.3.333) rather
     * than seen live: a local command's result, `/compact`'s included, has no turns and echoes the
     * uuid its message carried, which Realm's `/compact` does not. A turn that reached the model has
     * turns, and its first reply and its result echo the message's uuid. An older CLI may echo
     * nothing, and then a message with no turns looks like the compaction's end: `interrupt` frees
     * that turn. What comes before either sign is held: it is the compaction's ("Compaction
     * canceled.") unless the answer's result is the first sign, on a CLI that echoes nothing.
     */
    async function* unwind(source: AsyncIterable<SDKMessage>): AsyncGenerator<SDKMessage> {
      for await (const msg of source) {
        const late = compaction?.late;
        if (!late || msg.type === "rate_limit_event") { yield msg; continue; }
        const echoed = (msg as { user_message_uuid?: string }).user_message_uuid;
        const ours = echoed !== undefined && late.sent.has(echoed);
        if (ours || (msg.type === "result" && msg.num_turns > 0)) {
          endCompaction(); // a turn after it has begun, so its result is not coming
          // Before the answer's first reply, only the CLI's own notes (its handshake) can be the answer's.
          for (const m of late.held) if (!ours || m.type === "system") yield m;
          yield msg;
        } else if (msg.type === "result") {
          yield msg; // the compaction's own, which the pump takes as its end
        } else {
          late.held.push(msg);
        }
      }
    }
    const backgroundTasks = new Map<string, Pick<SessionEventPayload<"background_task">, "taskId" | "runId">>();
    let sawResult = false;
    let disposed = false;
    /* Fast mode as ASKED: what the session wants right now, and what the turn in flight was sent
       under. Two, because a switch flipped mid-turn is about the NEXT turn — the report this turn
       ends with describes the old request, and has to say so or a stale refusal reads as a fresh
       one. */
    let fastRequested = opts.fastMode === true;
    let turnFast = fastRequested;
    const beginTurn = () => {
      running = true;
      turnFast = fastRequested;
      events.push(sessionEvent("status", { status: "running" }));
    };
    let activeInit: { providerSessionId: string; model: string; tools: string[]; cwd: string } | null = null;
    let ultracodeRead: Promise<void> = Promise.resolve();
    let ultracodeSaid = "";

    const onStderr = (data: string) => {
      for (const line of data.split("\n")) {
        if (!line.trim()) continue;
        opts.onLog?.(line);
        stderrTail.push(line);
        if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
      }
    };
    const withStderr = (message: string) => (stderrTail.length ? `${message}\n--- stderr (last ${stderrTail.length} lines) ---\n${stderrTail.join("\n")}` : message);

    // `answers` (AskUserQuestion) rides back as `updatedInput`: the SDK reads the user's choices off the
    // tool's own arguments, so answering a question IS allowing the call with the answers filled in.
    // They are held to the card first, and the log keeps a mark where a masked one was: the answer goes
    // to Claude, who asked for it, but `permission_response` is persisted and broadcast to every window.
    const resolvePermission = (requestId: string, d: PermissionDecision, answers?: AskAnswers, scope?: AlwaysScope) => {
      const p = pending.get(requestId); if (!p) return;
      pending.delete(requestId);
      const given = p.ask && answers ? normalizeAnswers(p.ask, answers) : undefined;
      events.push(sessionEvent("permission_response", { requestId, decision: d, ...(p.ask && given ? { answers: loggableAnswers(p.ask, given) } : {}) }));
      if (d === "deny") p.resolve({ behavior: "deny", message: "User denied" });
      else if (d === "allow_always") p.resolve({ behavior: "allow", updatedPermissions: scopedRule(p.toolName, p.input, scope) ?? p.suggestions });
      else p.resolve({ behavior: "allow", ...(given ? { updatedInput: { ...p.input, answers: claudeAnswers(given) } } : {}) });
    };
    const denyAllPending = () => { for (const id of [...pending.keys()]) resolvePermission(id, "deny"); };

    // Several tools may ask at once (parallel tool calls): status flips to waiting_permission on the first open request
    // and back only when the last one is answered.
    const canUseTool: NonNullable<Options["canUseTool"]> = async (toolName, toolInput, o) => {
      // Ask, enforced: refused here, before the tool runs, and never put to the user — a prompt the
      // user could answer "allow" to would make the mode advisory. The message names what IS
      // available, so the model re-plans within the mode instead of retrying the same call.
      if (permissionMode === ASK_PERMISSION_MODE && !askTools.has(toolName)) {
        return { behavior: "deny", message: `This session is in Ask mode: read-only. ${toolName} cannot run. Reading, searching (Grep, Glob) and web lookups are available; to change files or run commands, the user has to leave Ask.` };
      }
      // Already cancelled: the abort has fired, and the listener below would never hear it, so a card
      // drawn now could never be cleared.
      if (o.signal.aborted) return { behavior: "deny", message: "aborted" };
      // A plan a delegation is waiting on is the child's report, and the session that started it
      // decides what to do with it. Refused, so the child stays in Plan and cannot edit, and no card
      // is drawn: there is no one at this session to press Implement.
      if (toolName === "ExitPlanMode" && opts.handsBackPlan?.()) return { behavior: "deny", message: PLAN_HANDED_BACK };
      if (fullAccessAllows(permissionMode, { toolName, input: toolInput })) {
        opts.onLog?.(fullAccessLogLine(toolInput, o.decisionReason ?? "the CLI asked"));
        events.push(sessionEvent("permission_response", { requestId: newId(), decision: "allow", fullAccess: { toolName, title: o.title ?? `Allow ${toolName}?`, ...(o.toolUseID ? { toolUseId: o.toolUseID } : {}) } }));
        return { behavior: "allow" };
      }
      const requestId = newId();
      const suggestions = sessionOnly(o.suggestions ?? []);
      // A question travels on this channel too, and is marked as one HERE — from the SDK's own tool
      // name, never from anything in its arguments — so the card that draws it is the question card.
      const ask = toolName === "AskUserQuestion" ? askCardFromAskUserQuestion(toolInput, CLAUDE_ASKER) : null;
      if (pending.size === 0) events.push(sessionEvent("status", { status: "waiting_permission" }));
      events.push(sessionEvent("permission_request", { requestId, toolName, input: toolInput, title: o.title ?? `Allow ${toolName}?`, suggestions: suggestions as unknown[], ...(ask ? { ask } : {}) }));
      const result = await new Promise<PermissionResult>((resolve) => {
        pending.set(requestId, { resolve, toolName, suggestions, input: toolInput as Record<string, unknown>, ask });
        o.signal.addEventListener("abort", () => {
          if (!pending.delete(requestId)) return;
          events.push(sessionEvent("permission_response", { requestId, decision: "deny" }));
          resolve({ behavior: "deny", message: "aborted" });
        }, { once: true });
      });
      if (pending.size === 0) events.push(sessionEvent("status", { status: running ? "running" : "idle" }));
      return result;
    };

    const env = { ...MCP_OUTPUT_ENV, ...CLAUDE_LISTING_ENV, ...process.env, ...opts.env };
    const switchable = bypassSwitchable(env);
    let promptContextSent = Boolean(opts.resume);
    const options: Options = {
      cwd: opts.cwd,
      model: opts.model ?? undefined,
      effort: opts.effort === "ultra" ? "max" : claudeEffort(opts.effort),
      permissionMode: claudeSdkPermissionMode(opts.permissionMode) as Options["permissionMode"],
      // On every launch and every resume, so Full access is reachable from whatever mode the session
      // started in. Without it the CLI takes `bypassPermissions` only in a session that STARTED there,
      // and refuses a later switch: "the session was not launched with --dangerously-skip-permissions".
      // It grants nothing on its own — the session runs `permissionMode` until it is switched.
      allowDangerouslySkipPermissions: switchable,
      canUseTool,
      includePartialMessages: true,
      abortController: abort,
      // The SDK FORKS to a new session id on resume rather than continuing the old one, which is why
      // the init event below can only claim the request was accepted — see `resumeOutcome` in the
      // contract. There is no rejection to catch: an unusable id surfaces as an ordinary boot error.
      resume: opts.resume ?? undefined,
      // …and, when a checkpoint restore armed one, the truncating form of that resume: keep the
      // conversation up to `resumeSessionAt` and drop the single turn `resumeDropsTurn` names.
      //
      // All three or none. Without `resume` there is no session to truncate, and without
      // `resumeDropsTurn` the SDK performs an UNVALIDATED truncation — which would quietly discard
      // anything else that landed past the fork point (a queued user message, a task notification)
      // rather than refusing. The refusal is the feature; the unguarded form is not one Realm wants.
      //
      // This IS the rejection to catch that plain `resume` has none of: the guard answers with an
      // `error_during_execution` result whose message starts `Resume rejected by --resume-drops-turn:`.
      // It is deterministic, so `SessionService` maps it to a recovery path and never retries it.
      ...(opts.resume && opts.resumeAt && opts.resumeDropsTurn
        ? { resumeSessionAt: opts.resumeAt, resumeDropsTurn: opts.resumeDropsTurn }
        : {}),
      systemPrompt: opts.systemContext ? { type: "preset", preset: "claude_code", append: opts.systemContext } : undefined,
      ...(opts.persistSession === false ? { persistSession: false } : {}),
      // `tools: []` and not `allowedTools: []`, which leaves every built-in tool defined. Without
      // `settingSources: []` the CLI loads the person's own settings, and whatever those already
      // allow runs with no permission request for anyone to refuse.
      ...(opts.answerOnly ? { tools: [], settingSources: [], strictMcpConfig: true } : {}),
      // A RECORD keyed by name, not an array: `sdk.d.ts` `mcpServers?: Record<string, McpServerConfig>`.
      // Some documentation shows an array; disk wins.
      mcpServers: claudeMcpServers(opts.mcpServers) as Options["mcpServers"],
      // Read-only realm-browser tools run without the SDK's own prompt (see claudeAllowedTools —
      // mutating tools stay double-gated on purpose).
      allowedTools: claudeAllowedTools(opts.mcpServers),
      // Realm's skills library as a local plugin, and `settingSources: []` so it is the ONLY library
      // this session has. The two go together and neither works alone for what Realm wants:
      //
      //   - without `plugins`, there is no way to add a skills directory at all;
      //   - without `settingSources: []`, the user's own `~/.claude/skills` (29 of them here) load
      //     alongside Realm's, so the library the UI lists is not the library the agent has.
      //
      // Proven live in scripts/live-skills-check.ts: this shape surfaces `realm:<id>` and leaks nothing;
      // dropping `settingSources` takes the command count from 53 to 147.
      //
      // The cost is real and deliberate: `settingSources: []` also drops the user's `~/.claude/CLAUDE.md`
      // and the repo's `.claude/` settings. That is why the option is only present when the space
      // actually has enabled skills — a space that manages none is left exactly as it was. What the
      // session must NOT lose rides back in by other channels: memory through `systemContext`
      // (memory/service.ts) and the settings file's auth through the child env (see the carry in
      // `pump` and settings-auth.ts).
      ...(opts.skills ? { settingSources: [], plugins: [{ type: "local" as const, path: opts.skills.pluginPath, skipMcpDiscovery: true }] } : {}),
      env,
      stderr: onStderr,
      // The CLI the probe reports, so a session runs the models Settings shows — and the ones a
      // `claude` update just brought.
      pathToClaudeCodeExecutable: process.env.REALM_CLAUDE_BIN || this.executable,
      // Realm's execution sandbox. The SDK owns the argv — which node, which cli.js, which flags —
      // so there is nowhere else to stand: `spawnClaudeCodeProcess` is the SDK's own documented seam
      // for running the CLI somewhere other than plainly here (`sdk.d.ts`: "Use this to run Claude
      // Code in VMs, containers, or remote environments"), and it is handed the exact command and
      // args it was about to spawn.
      //
      // Present ONLY when the server passed a wrap — i.e. only for a space that is actually
      // sandboxed. Installing it unconditionally would put Realm's spawn in front of the SDK's for
      // everybody, including the users this release ships `off` for, and the SDK's own
      // `spawnLocalProcess` does more than `spawn` (windowsHide, a stderr tail, an exit it delays
      // until stderr closes). Standing aside is the only way to promise them an unchanged process.
      ...(opts.wrap ? { spawnClaudeCodeProcess: (so) => spawnWrapped(so, opts.wrap!, onStderr) } : {}),
      // Asked for at start AND re-assertable mid-session (see setOptions). Passing it here rather
      // than only through `applyFlagSettings` is what makes the FIRST turn of a session that was
      // switched on before it started run fast — the flag layer can only be written once a query
      // exists, and by then the first prompt is already on its way.
      //
      // Inside `settings`, which is the flag layer, and NOT as a top-level option. `fastMode` is a
      // Settings key; `Options` has no field of that name, so the top-level spread this used to be
      // was dropped without a word and no session ever started fast. The CLI's own gate is the
      // reason it has to be this layer: running under the SDK, fast mode is offered only when
      // `flagSettings.fastMode === true`, and otherwise every turn reports `sdk_opt_in_required`.
      // Checked against the keys `Settings` declares, because nothing else would check it: a spread
      // is never checked for excess keys (the old line compiled), and `Settings` takes any key.
      //
      // The same layer points Claude's auto-memory at the space's folder of the user's memory repo.
      // The CLI reads `autoMemoryDirectory` from policy settings first and flag settings second, so
      // this beats the user's own settings files without writing to any of them.
      //
      // And a smaller compaction window. Without it a 1M-context model compacts at about 968K; with
      // 250K, at about 217K (measured on CLI 2.1.322). `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in the
      // environment takes precedence over this setting, so a value the user set there still wins.
      ...(opts.fastMode || opts.memoryDirectory || opts.autoCompactWindow || opts.effort === "ultra" ? {
        settings: {
          ...(opts.fastMode ? { fastMode: true } : {}),
          ...(opts.memoryDirectory ? { autoMemoryDirectory: opts.memoryDirectory } : {}),
          ...(opts.autoCompactWindow ? { autoCompactWindow: opts.autoCompactWindow } : {}),
          // Ultra: `effort` above sets the level, and this turns ultracode on beside it.
          ...(opts.effort === "ultra" ? { ultracode: true } : {}),
        } satisfies DeclaredSettings,
      } : {}),
      // A compaction keeps the system prompt and replaces the conversation with a summary. The CLI
      // starts the session again from the summary, and this hook's text is added beside it. The first
      // prompt's context was in the conversation, so it is added again.
      //
      // The first prompt's context rides as that prompt's hook context, which the CLI puts after the
      // prompt (at the end of the system-role message that follows it, measured on CLI 2.1.325), so
      // nothing ahead of the prompt differs between two sessions handed the same `systemContext`.
      ...(opts.afterCompaction || opts.firstPromptContext ? {
        hooks: {
          SessionStart: [{
            matcher: "compact",
            hooks: [async (input) => {
              const note = input.hook_event_name === "SessionStart" && input.source === "compact"
                ? [opts.afterCompaction?.(), opts.firstPromptContext].filter(Boolean).join("\n\n")
                : "";
              return note ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: note } } : {};
            }],
          }],
          ...(opts.firstPromptContext ? {
            UserPromptSubmit: [{
              hooks: [async () => {
                if (promptContextSent) return {};
                promptContextSent = true;
                return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: opts.firstPromptContext } };
              }],
            }],
          } : {}),
        },
      } : {}),
    };

    /**
     * Ask the CLI whether the model this session landed on can run fast mode, and say so once.
     *
     * The `init` event is emitted a second time, carrying the SAME four facts plus this one. Not a
     * partial: the first event is pushed from the message the CLI sent, this answer needs a round
     * trip that has not happened yet, and a second event whose `tools` was an empty array to satisfy
     * the schema would be a false statement in a persisted log. So the whole record is restated —
     * `reduceTranscript` replaces its `init` with the newer one, and the transcript ends holding the
     * more complete of the two.
     *
     * Everything here fails quietly. `supportedModels` is a control request a CLI may decline, the
     * model may be missing from the list, and the field is optional in the SDK's own type — all
     * three mean "not stated", and a prompter that offered the switch on a guess would be offering a
     * control whose only outcome is a `model_not_allowed`.
     */
    const reportFastModeSupport = async (init: { providerSessionId: string; model: string; tools: string[]; cwd: string }) => {
      try {
        const rows = await q?.supportedModels();
        if (!rows || disposed) return;
        // Exact first, then the same model under another context window. The CLI lists some models
        // ONLY as a variant — Opus 5.5 appears as `default` and `opus[1m]`, both resolving to
        // `claude-opus-5-5[1m]` — so a session that picked plain `claude-opus-5-5` was never found,
        // and its Speed control never appeared at all. The CLI serves fast mode on the plain id
        // (checked live: `fast_mode_state: "on"`). An entry naming this very id still wins over a
        // variant of it.
        const base = modelBase(init.model);
        const hit = rows.find((r) => r.value === init.model || r.resolvedModel === init.model)
          ?? rows.find((r) => modelBase(r.value) === base || modelBase(r.resolvedModel) === base);
        const all = fastModeByModel(rows);
        const efforts = effortByModel(rows);
        if (hit?.supportsFastMode === undefined && Object.keys(all).length === 0 && Object.keys(efforts).length === 0) return;
        events.push(sessionEvent("init", { ...init,
          ...(hit?.supportsFastMode === undefined ? {} : { supportsFastMode: hit.supportsFastMode }),
          ...(Object.keys(all).length > 0 ? { fastModeModels: all } : {}),
          ...(Object.keys(efforts).length > 0 ? { effortModels: efforts } : {}) }));
      } catch { /* the CLI declined; the capability stays unstated */ }
    };

    /**
     * Whether this session can run Ultra, and whether it is: `get_settings` reports both under
     * `applied`, as `ultracodeAvailable` and `ultracode`. It is a control request, not a model turn.
     * Availability follows the session's model, so this is read after the handshake and after every
     * change that can move it. What Realm asked for is not reported: on a model that cannot run it
     * the CLI keeps the request and applies nothing.
     *
     * The answer goes out as a restated `init`, as fast mode's does. Reads run one at a time, so an
     * earlier answer cannot land after a later one, and an answer that repeats the last is not said
     * again.
     */
    const reportUltracode = (): Promise<void> => {
      ultracodeRead = ultracodeRead.then(async () => {
        const init = activeInit;
        if (!init || !q || disposed) return;
        try {
          // On the query object since SDK 0.3.333, but not in its published type.
          const settings = await (q as Query & { getSettings?: () => Promise<{ applied?: { ultracode?: unknown; ultracodeAvailable?: unknown } }> }).getSettings?.();
          const available = settings?.applied?.ultracodeAvailable, applied = settings?.applied?.ultracode;
          if (typeof available !== "boolean" || typeof applied !== "boolean" || disposed) return;
          const said = `${init.providerSessionId} ${init.model} ${available} ${applied}`;
          if (said === ultracodeSaid) return;
          ultracodeSaid = said;
          events.push(sessionEvent("init", { ...init, ultracodeAvailable: available, ultracodeApplied: applied }));
        } catch { /* the CLI declined; Ultra is not offered until it answers */ }
      });
      return ultracodeRead;
    };

    /** A utilization percentage, or null for anything that is not a finite number — the SDK types
     *  these as nullable and a `null` drawn as 0% would read as an empty window. */
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    /** The control request's `resets_at`, an ISO-8601 string ("ISO 8601 timestamp when the window
     *  resets" in the CLI's own schema), as epoch ms. */
    const millis = (v: unknown): number | null => {
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v !== "string") return null;
      const t = Date.parse(v);
      return Number.isNaN(t) ? null : t;
    };

    /**
     * The stream's `rate_limit_info` is the API's rate-limit headers, in their units, which are not the
     * control request's: `utilization` is a FRACTION (the CLI draws it as `Math.floor(utilization *
     * 100)`) and `resetsAt` is epoch SECONDS (it waits until `resetsAt * 1000`). The control request
     * answers in percent and ISO strings. Read as if they matched, an 86% week showed as "at 1%" and
     * its reset as a day in January 1970 — so the stream's reading is put in the panel's units here,
     * before the two are merged into one window.
     */
    const streamPercent = (v: unknown): number | null => { const n = num(v); return n === null ? null : n * 100; };
    const streamMillis = (v: unknown): number | null => { const n = num(v); return n === null ? null : n * 1000; };

    /** The plan reads, init's and each limit event's, one after another (see `rate_limit_event`). A read that throws is logged and the next still runs. */
    let planReads: Promise<void> = Promise.resolve();
    const chainPlanRead = (read: () => Promise<void>) => {
      planReads = planReads.then(read).catch((e) => console.error(`[claude] plan read failed: ${e instanceof Error ? e.message : String(e)}`));
    };
    /**
     * Ask the CLI for the whole plan picture — every rate-limit window, plus the subscription tier.
     *
     * The stream's `rate_limit_event` names ONE window (the one that just moved) and the account's
     * status; this control request answers the rest, which is what a panel showing "5-hour, weekly,
     * and the per-model windows" needs. Called once after the handshake and again whenever the
     * stream says something changed, so the panel is populated before the first limit moves.
     *
     * Two properties of the SDK shape the code has to respect:
     *
     *  - Fable (and every future model bucket) arrives in `rate_limits.model_scoped[]` under a
     *    server-supplied `display_name`, NOT under a fixed key like `seven_day_opus`. So the array is
     *    read generically and the label is the server's word, never one written here.
     *  - `rate_limits_available: false` is a real answer, not an error: an API key, Bedrock or Vertex
     *    session has no plan quota. It becomes `not-on-a-plan` so the panel says that instead of
     *    drawing empty bars.
     *
     * The method is named `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`, and this is
     * the whole of Realm's exposure to it: every failure mode — renamed, removed, throwing — lands in
     * the catch and leaves the last stream-reported window standing on its own.
     */
    const readPlanLimits = async (): Promise<SessionEventPayload<"rate_limit"> | null> => {
      const ask = (q as { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: () => Promise<unknown> } | undefined)
        ?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      if (typeof ask !== "function") return null;
      try {
        const res = await ask.call(q) as {
          subscription_type?: unknown; rate_limits_available?: unknown;
          rate_limits?: Record<string, unknown> | null;
        };
        if (disposed) return null;
        const subscriptionType = typeof res.subscription_type === "string" ? res.subscription_type : null;
        if (res.rate_limits_available === false) {
          return { subscriptionType, organization: null, windows: [], alert: "none", alertWindow: null, unavailable: "not-on-a-plan", detail: null };
        }
        const limits = res.rate_limits;
        if (!limits || typeof limits !== "object") return null;
        const windows: PlanWindow[] = [];
        for (const [id, value] of Object.entries(limits)) {
          if (id === "model_scoped") {
            // The server's own label is the id here, because there is no key to use instead.
            for (const bucket of Array.isArray(value) ? value : []) {
              const b = bucket as { display_name?: unknown; utilization?: unknown; resets_at?: unknown };
              if (typeof b?.display_name !== "string") continue;
              windows.push({ id: `model:${b.display_name}`, label: planWindowLabel(`model:${b.display_name}`), utilization: num(b.utilization), resetsAt: millis(b.resets_at) });
            }
            continue;
          }
          const w = value as { utilization?: unknown; resets_at?: unknown } | null;
          if (!w || typeof w !== "object" || !("utilization" in w || "resets_at" in w)) continue;
          windows.push({ id, label: planWindowLabel(id), utilization: num(w.utilization), resetsAt: millis(w.resets_at) });
        }
        return { subscriptionType, organization: null, windows, alert: "none", alertWindow: null, unavailable: null, detail: null };
      } catch {
        return null; // experimental and allowed to vanish; the stream still reports one window
      }
    };

    /**
     * Ask the CLI how full the window actually is, and restate the turn's usage with the answer.
     *
     * `getContextUsage` is the only thing on this wire that measures OCCUPANCY — what the model is
     * carrying right now. The result's own `usage` counts tokens READ across every request the turn
     * made, which climbs past the window on any long turn and can never fall (map-sdk-message.ts
     * says the rest). `detail: "summary"` answers from the last response's usage and local estimates
     * and makes none of the per-category token-count calls `full` does, so this is one control
     * request and no model call.
     *
     * The whole `usage` event is restated rather than a partial one sent, the same way
     * `reportFastModeSupport` restates `init`: the four numbers are already known here, and an event
     * carrying the context alone would have to invent zeroes for them.
     *
     * Fails quietly in both directions. A CLI that declines, or a build with no such control request,
     * leaves the meter reading the last measurement that did land — which is still the last true
     * thing anyone knew about this window, since occupancy does not reset between turns.
     */
    const reportContextUsage = async (usage: SessionEventPayload<"usage">) => {
      try {
        const cu = await q?.getContextUsage({ detail: "summary" });
        if (!cu || disposed) return;
        // `rawMaxTokens` is the window the CLI's own percentage is figured against — the model's
        // limit, or the smaller compaction window it is really being held to. `maxTokens` is that
        // less the compaction reserve, which would report a session as full while it still had room.
        const window = cu.rawMaxTokens > 0 ? cu.rawMaxTokens : cu.maxTokens;
        if (!(cu.totalTokens > 0) || !(window > 0)) return;
        events.push(sessionEvent("usage", { ...usage, contextTokens: cu.totalTokens, contextWindow: window }));
      } catch { /* the CLI declined; the last measurement stands */ }
    };

    /** Set by `interrupt`, read and cleared by the result it produces. Declared ahead of `pump` so
     *  the loop's closure can never read it in its temporal dead zone. */
    let interrupted = false;

    const pump = async () => {
      let failure: string | null = null;
      try {
        // The auth half of the W1 carry-forward (settings-auth.ts says why): a skills session runs
        // with `settingSources: []`, so the login that lives in `~/.claude/settings.json` — its `env`
        // block and an `apiKeyHelper`-minted key — has to reach the CLI through the child env
        // instead. Carried between `process.env` and `opts.env`, so Realm's own values still win.
        // Here rather than beside the `env` above because `start` is synchronous and the helper is a
        // child process; the first prompt waits on the input queue either way. ONLY the skills case and
        // an answer-only turn, the two that pass `settingSources: []`:
        // everyone else's CLI reads the file itself, and their env must stay byte-for-byte what it was.
        if (opts.skills || opts.answerOnly) options.env = { ...MCP_OUTPUT_ENV, ...CLAUDE_LISTING_ENV, ...process.env, ...(await carrySettingsAuth({ env: { ...process.env, ...opts.env }, overrides: opts.env, cwd: opts.cwd, onLog: onStderr })), ...opts.env };
        if (disposed) return; // dispose stopped waiting mid-carry; a dead session must not spawn a CLI
        q = this.queryFn({ prompt: input, options });
        qSpawned();
        for await (const msg of unwind(dropStale(q))) {
          // A compaction is no turn: the handshake, notes and cancellation the CLI writes round it are
          // not said, and its result settles nothing, since a message may already be waiting behind it.
          if (compaction && msg.type !== "rate_limit_event") {
            for (const e of mapper.map(msg)) {
              if (e.type === "compacted") compaction.compacted = true;
              if (e.type === "usage") void reportContextUsage(e.payload);
              if (e.type === "compacted" || e.type === "usage" || e.type === "background_task") events.push(e);
            }
            if (msg.type === "result") endCompaction();
            continue;
          }
          if (msg.type === "system" && (msg as { subtype?: string }).subtype === "init") {
            for (const e of mapper.map(msg)) events.push(e);
            // Whether fast mode is even offerable is the HARNESS's answer, not a table here: model
            // lists go stale, and a switch offered on a model that cannot run it is a control whose
            // only outcome is a disabled_reason. Asked once per session, after the handshake that
            // makes `supportedModels` answerable, and never awaited on the message loop — a CLI that
            // declines leaves the capability unstated and the prompter offers nothing.
            const i = msg as { session_id?: unknown; model?: unknown; tools?: unknown; cwd?: unknown };
            activeInit = {
              providerSessionId: String(i.session_id ?? ""), model: String(i.model ?? ""),
              tools: Array.isArray(i.tools) ? i.tools.map(String) : [], cwd: String(i.cwd ?? opts.cwd),
            };
            void reportFastModeSupport(activeInit);
            void reportUltracode();
            // The plan panel should be answerable before any limit moves, so it is read once here
            // rather than waiting for the first `rate_limit_event` — which on a quiet account may
            // never come. Off the message loop, like the fast-mode probe above it.
            chainPlanRead(async () => {
              const p = await readPlanLimits();
              if (p && !disposed) events.push(sessionEvent("rate_limit", p));
            });
            if (!running) events.push(sessionEvent("status", { status: "idle" })); // init arrives after the first send in streaming mode
            continue;
          }
          if (msg.type === "result") {
            // A cancelled turn still reports its usage — the tokens were spent — but its error is
            // the cancellation, and that is what the settle below says instead.
            let usage: SessionEventPayload<"usage"> | null = null;
            for (const mapped of mapper.map(msg)) {
              if (interrupted && mapped.type === "error") continue;
              let e = mapped;
              if (e.type === "usage") {
                // Stamped here rather than in the mapper, which sees only the SDK's message and not
                // what this session asked for. Carried on the persisted event, so a transcript read
                // back after a restart still knows which request a refusal was about.
                e = sessionEvent("usage", { ...e.payload, fastModeRequested: turnFast });
                usage = e.payload;
              }
              events.push(e);
            }
            // Off the message loop: the meter is worth a beat of lateness and nothing else on this
            // wire is worth holding up for it. The restated event lands whenever the CLI answers.
            if (usage) void reportContextUsage(usage);
            running = false;
            nativeTaskTurn = false;
            sawResult = true;
            lateTurn?.settle();
            lateTurn = null;
            events.push(sessionEvent("status", { status: "idle", ...(interrupted ? { interrupted: true } : {}) }));
            // Cleared on the SAME result that read it, so the latch cannot outlive the turn it was
            // armed for and silence a genuine failure on the next one. (The fake `query` in the
            // suite yields its fixture once per session, so a second turn cannot be driven through
            // it — this line is the reason that mutant is not reachable there, not an oversight.)
            interrupted = false;
            continue;
          }
          if (msg.type === "rate_limit_event") {
            const info = (msg as { rate_limit_info?: Record<string, unknown> }).rate_limit_info ?? {};
            const status = info.status;
            const alert: PlanAlert = status === "rejected" ? "exceeded" : status === "allowed_warning" ? "approaching" : "none";
            // The full picture first, so a panel opened on this event shows every window rather than
            // only the one that moved. Its `alert` is always "none" — the control request reports
            // quotas, not status — so the stream's verdict is laid over it here.
            //
            // Off the message loop. The CLI sends this event just before a response's body, and it
            // answers the control request by asking the usage endpoint, which can take seconds (a 429
            // it waits out): awaited here, the turn's text and result waited with it, and a one-word
            // answer that streamed in 1.5 s reached the chat at 15. Chained, so readings land in the
            // order the stream sent them and a slow early one never overwrites a later one.
            chainPlanRead(async () => {
              const full = await readPlanLimits();
              const id = streamWindowId(typeof info.rateLimitType === "string" ? info.rateLimitType : null, full?.windows ?? []);
              const window: PlanWindow[] = id
                ? [{ id, label: full?.windows.find((w) => w.id === id)?.label ?? planWindowLabel(id), utilization: streamPercent(info.utilization), resetsAt: streamMillis(info.resetsAt) }]
                : [];
              const merged = full
                ? { ...full, windows: mergeWindows(full.windows, window), alert, alertWindow: id }
                : { subscriptionType: null, organization: null, windows: window, alert, alertWindow: id,
                    unavailable: null, detail: typeof info.overageDisabledReason === "string" ? info.overageDisabledReason : null };
              if (!disposed) events.push(sessionEvent("rate_limit", merged));
            });
            continue;
          }
          for (const e of mapper.map(msg)) {
            if (e.type === "background_task") {
              const task = e.payload;
              if (task.status === "running") {
                backgroundTasks.set(task.toolUseId, { taskId: task.taskId, runId: task.runId });
              } else {
                const started = backgroundTasks.get(task.toolUseId);
                if (started) {
                  if (started.taskId !== task.taskId || started.runId !== task.runId) continue;
                  backgroundTasks.delete(task.toolUseId);
                  // An ordinary stop retires the task without waking the lead. For a completion or
                  // failure, a second init can arrive between the notification and the reply.
                  if (!running && (task.outcome === "completed" || task.outcome === "failed")) {
                    nativeTaskTurn = true;
                    beginTurn();
                  }
                }
              }
            }
            events.push(e);
          }
        }
        // Generator ended on its own: abnormal unless we asked for it or it ended cleanly between turns.
        if (!disposed && (running || !sawResult)) failure = "agent process ended unexpectedly";
      } catch (e) {
        // The SDK rejects iteration with "Claude Code process aborted by user" when our abortController fires in dispose(); not an error.
        if (!disposed && !abort.signal.aborted) failure = (e as Error).message ?? String(e);
      } finally {
        endCompaction();
        qSpawned(); // a pump that never got a query must still release anyone waiting on qUp
        denyAllPending();
        if (failure !== null) {
          events.push(sessionEvent("error", { message: withStderr(failure) }));
          events.push(sessionEvent("status", { status: "error" }));
        }
        running = false;
        nativeTaskTurn = false;
        events.push(sessionEvent("status", { status: "ended" }));
        events.close();
      }
    };
    const pumpDone = pump();

    /** Images become base64 blocks — the one path whose bytes genuinely have to fit in the request. */
    const readAttachments = async (m: UserMessage): Promise<Array<Record<string, unknown>>> => {
      const blocks: Array<Record<string, unknown>> = [];
      for (const a of m.attachments) {
        if (!a.mime.startsWith("image/")) continue;
        const { size } = await stat(a.path);
        if (size > MAX_ATTACHMENT_BYTES) throw new Error(`attachment too large (${size} bytes > ${MAX_ATTACHMENT_BYTES}): ${a.path}`);
        const data = (await readFile(a.path)).toString("base64");
        blocks.push({ type: "image", source: { type: "base64", media_type: a.mime, data } });
      }
      return blocks;
    };

    /**
     * Non-image attachments, named in the message text for the agent to open itself — the same
     * handoff `codex-adapter.ts` performs, in the same words, so a PDF dropped on either engine
     * reaches it the same way.
     *
     * These used to hit a bare `continue` and vanish: the user attached a file, the prompter warned
     * that it would be dropped, and the agent was told nothing at all. Inlining them instead was
     * never the answer — `claude` runs ON this machine with Read, Grep and Bash already pointed at
     * the filesystem, so a path is strictly more useful than a base64 blob would be, and it costs
     * the request nothing. The agent decides whether the file is worth opening.
     */
    const fileListFor = (m: UserMessage): string | null => {
      const files = m.attachments.filter((a) => !a.mime.startsWith("image/"));
      return files.length === 0 ? null : `Attached files:\n${files.map((a) => `- ${a.path}`).join("\n")}`;
    };

    return {
      events,
      /** Where the provider's chain stood at the end of the last SETTLED turn. Read by the server on
       *  the settle, which is the only moment the answer is both complete and not yet overwritten by
       *  the next turn — see the mapper's freeze. */
      chainCursor: () => mapper.chain(),
      nativeTaskTurnActive: () => nativeTaskTurn,
      compact: async () => {
        if (running || compaction || !sawResult || disposed || input.isClosed) return false;
        let done!: (compacted: boolean) => void;
        const over = new Promise<boolean>((resolve) => { done = resolve; });
        compaction = { compacted: false, over, done };
        input.push({ type: "user", message: { role: "user", content: [{ type: "text", text: "/compact" }] }, parent_tool_use_id: null, session_id: "" } as SDKUserMessage);
        return over;
      },
      sendDelegationReports: async (text) => {
        if (disposed || input.isClosed || events.isClosed) throw new Error("session ended");
        beginTurn();
        if (!await cancelCompaction()) return;
        if (disposed || input.isClosed) throw new Error("session ended");
        pushPastCompaction({
          type: "user",
          message: { role: "user", content: [{ type: "text", text }] },
          parent_tool_use_id: null,
          session_id: "",
          isSynthetic: true,
          origin: { kind: "task-notification" },
          client_composed: true,
          priority: "later",
        });
      },
      send: async (m: UserMessage) => {
        if (disposed || input.isClosed) { events.push(sessionEvent("error", { message: "session ended" })); return; }
        let images: Array<Record<string, unknown>>;
        try { images = await readAttachments(m); }
        catch (e) { events.push(sessionEvent("error", { message: `attachment error: ${(e as Error).message ?? String(e)}` })); return; }
        if (disposed || input.isClosed) { events.push(sessionEvent("error", { message: "session ended" })); return; }
        beginTurn();
        if (!await cancelCompaction()) return;
        // A resolved @-mention (W4) becomes `/realm:<name>` at POSITION 0 — the only place the SDK
        // dispatches a slash command; mid-text it is literal characters. The rest of the message rides
        // as the command's argument. `name` is the frontmatter name, which is how the plugin registers
        // the skill (a prepend built from the directory id would target nothing when the two differ).
        // Only one command dispatches, so a second or third skill is named after the text by the name
        // the plugin registers it under, with its SKILL.md beside it: a skill whose frontmatter turns
        // off model invocation cannot be loaded through the Skill tool, but its file can always be read.
        const [lead, ...also] = m.skills ?? [];
        const named = also.length === 0 ? ""
          : `\n\nAlso use ${also.length === 1 ? "this skill" : "these skills"}, reading each one's instructions first: ${also.map((k) => `realm:${k.name} (${k.path})`).join(", ")}.`;
        const prompt = lead ? `/realm:${lead.name} ${m.text}${named}` : m.text;
        /* The file list rides at the END of the text, after the user's own words and after the slash
           command's argument — a `/realm:name` only dispatches from position 0, and the list is the
           command's argument as much as the prose is. With no text at all it stands alone rather than
           being preceded by blank lines. */
        const fileList = fileListFor(m);
        const text = fileList ? (prompt ? `${prompt}\n\n${fileList}` : fileList) : prompt;
        // Attachment-only messages (Plan 14 W5): the Messages API rejects an empty text block, so one
        // is only included when there is text — and with the file list folded in above, an
        // attachment-only send of ordinary files now HAS text. The stub survives for the one case
        // left that would otherwise be literally empty content (which the API also rejects): a send
        // with neither words nor attachments the adapter can carry. The prompter's send-gate refuses
        // that up front, so this is the wire-level net.
        const content: Array<Record<string, unknown>> = [...(text ? [{ type: "text", text }] : []), ...images];
        if (content.length === 0) content.push({ type: "text", text: "(attached files)" });
        pushPastCompaction({ type: "user", message: { role: "user", content: content as never }, parent_tool_use_id: null, session_id: "" } as SDKUserMessage);
      },
      respondPermission: resolvePermission,
      interrupt: async () => {
        // A message still waiting on a compaction's cancel has not reached the CLI: dropping it is
        // the whole stop, and nothing else will settle its turn. Another interrupt would only reach
        // the compaction, which is being cancelled already.
        if (holding > 0) {
          stops++;
          running = false;
          events.push(sessionEvent("status", { status: "idle", interrupted: true }));
          return;
        }
        // Remembered until the result it produces arrives. The SDK reports a cancelled turn as an
        // ERROR result carrying its own diagnostic (`[ede_diagnostic] result_type=user …`), which is
        // true of the API call and useless to the person who pressed the button: they know why it
        // stopped. The flag is what lets the result branch tell "you cancelled this" apart from
        // "this failed", which nothing in the message itself can. Only while a turn runs: an idle CLI
        // produces no result to clear it, and the next turn would settle as stopped.
        if (running) interrupted = true;
        const c = compaction;
        denyAllPending();
        await qUp; // mid-carry there is no q yet; the stop must land on the turn, not on nothing
        try { await q?.interrupt(); } catch { /* process may already be gone; result/ended will report */ }
        // A turn past a late compaction may never see its result: the CLI's answer to it, or to this
        // interrupt, can be taken for the compaction's end. The Stop waits for one, interrupts again
        // if it reached a compaction that has since ended, and then settles the turn itself.
        const turn = lateTurn;
        if (!turn || await answered(turn)) return;
        if (c && compaction !== c) {
          try { await q?.interrupt(); } catch { /* as above */ }
          if (await answered(turn)) return;
        }
        // With the compaction still open, neither its result nor the stopped turn's has come.
        summaryOwed = compaction !== null || (summaryOwed && stale.size > 0);
        endCompaction();
        lateTurn = null;
        for (const uuid of turn.sent) stale.add(uuid);
        turn.settle(); // and so ends any other Stop's wait on it
        interrupted = false;
        running = false;
        events.push(sessionEvent("status", { status: "idle", interrupted: true }));
      },
      setOptions: async (o) => {
        await qUp; // mid-carry there is no q yet; without the wait every change below would no-op
        // No model is the SDK's own "back to the default", as no level is for effort below.
        if (o.model !== undefined) {
          await q?.setModel(o.model ?? undefined);
          void reportUltracode();
        }
        // `fastMode` is a settings key, so the flag layer is how it moves mid-session — the same
        // layer `query()`'s inline `settings` writes, above user and project settings and below
        // managed policy. There is no `setFastMode`, and there does not need to be.
        if (o.fastMode !== undefined) { fastRequested = o.fastMode; await q?.applyFlagSettings({ fastMode: o.fastMode }); }
        // The level moves the same way. `effortLevel: null` is the SDK's own "back to the model's
        // default effort" (`applyFlagSettings`), which is what a reset in the picker means; a level the
        // SDK has no word for is not sent at all.
        if (o.effort !== undefined) {
          const level = o.effort === "ultra" ? "max" : o.effort === null ? null : claudeEffort(o.effort);
          // Ultra is Max with `ultracode` on. A level sent without the key turns ultracode off, so
          // every change says which it is.
          if (level !== undefined) {
            await q?.applyFlagSettings({ effortLevel: level, ultracode: o.effort === "ultra" });
            void reportUltracode();
          }
        }
        if (o.permissionMode) {
          // Realm's own record moves FIRST: it is what the gate above reads, and Ask must hold even
          // if the SDK call throws. Any other mode the CLI did not take goes back to the one it runs.
          const inForce = permissionMode;
          permissionMode = o.permissionMode;
          try {
            await q?.setPermissionMode(claudeSdkPermissionMode(o.permissionMode) as never);
          } catch (e) {
            if (o.permissionMode !== ASK_PERMISSION_MODE) permissionMode = inForce;
            if (o.permissionMode !== "bypassPermissions") throw e;
            const reason = e instanceof Error ? e.message : String(e);
            // The one refusal a restart answers: a CLI that takes bypass only from launch.
            if (switchable && reason.includes("not launched with")) throw new RestartRequiredError(reason);
            throw new Error(fullAccessRefusal(reason, switchable));
          }
        }
      },
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        endCompaction();
        denyAllPending();
        input.close();
        abort.abort();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timedOut = await Promise.race([pumpDone.then(() => false), new Promise<boolean>((res) => { timer = setTimeout(() => res(true), DISPOSE_TIMEOUT_MS); })]);
        clearTimeout(timer);
        if (timedOut && !events.isClosed) { events.push(sessionEvent("status", { status: "ended" })); events.close(); }
      },
    };
  }
}

/**
 * The window a stream `rate_limit_event` is about, in the ids the control request uses.
 *
 * They agree on every account-wide window and disagree on one: the stream names the model bucket
 * that counts extra usage by its TYPE (`seven_day_overage_included`), while the control request lists
 * it under the model's own `display_name` in `model_scoped`. Taken literally, the event opened a
 * second row for the window the panel was already showing, and the two disagreed about it. So that
 * type lands on the model bucket the control request named — the first, since the CLI lists only the
 * overage-included model there — and anything else keeps its own id.
 */
export function streamWindowId(type: string | null, known: readonly PlanWindow[]): string | null {
  if (type !== "seven_day_overage_included" || known.some((w) => w.id === type)) return type;
  return known.find((w) => w.id.startsWith("model:"))?.id ?? type;
}
