import { basename, dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { readFile, readlink, realpath, stat, writeFile } from "node:fs/promises";
import { acpAskMode, acpBuildMode, acpPlanMode, acpSessionConfig, askCardFromElicitation, ASK_PERMISSION_MODE, elicitationContent, loggableAnswers, normalizeAnswers, PLAN_PERMISSION_MODE, requiredAnswered, sessionEvent, type AcpSessionMode, type AgentKind, type AskAnswers, type AskCard, type SessionEvent, type SessionEventPayload } from "@realm/contracts";
import { AsyncQueue } from "../event-queue";
import { JsonRpcCallError, StdioJsonRpc, withTimeout, type JsonRpcId } from "../jsonrpc/stdio";
import { createAcpMapper } from "./map-acp";
import { newestExecutable } from "../newest-executable";
import { fetchAcpCatalog, probeAcp } from "./probe";
import type { AgentAdapter, AgentHandle, McpServerConfig, PermissionDecision, ProbeResult, StartOptions, UserMessage } from "../types";
import { obj, str, type Bag } from "../bag";
import { pathToFileURL } from "node:url";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** One registered ACP agent. The class is generic; a spec is what makes it Cursor or Gemini. */
export type AcpAgentSpec = {
  kind: AgentKind;
  bin: string;
  args: string[];
  /** Human name for error copy — "Cursor", "Gemini". */
  label: string;
  /** What the user should run out of band to log in — Realm never calls `authenticate` itself (§2.2). */
  loginHint: string;
  env?: Record<string, string>;
  /** Overridable for tests. Bounds every boot call: initialize, session/new and session/load. */
  bootTimeoutMs?: number;
  /**
   * True for agents whose `session/new` answer carries a usable `models.availableModels` catalog
   * (Cursor does). The probe then enumerates it — by opening a throwaway session, ACP's only channel —
   * and the picker offers the real list. Absent/false skips the attempt entirely: an agent that
   * reports nothing would cost a probe-time session spawn to learn nothing.
   */
  modelCatalog?: boolean;
  /**
   * True where `session/new`'s `currentModelId` is the model an un-pinned session runs, so the probe
   * marks that row as the default instead of the picker adding a Default row above the list. Gemini's
   * is `config.getModel() || "auto"`, read off gemini-cli 0.68.0's `newSession`. Not set for Cursor,
   * whose catalog was never checked for this.
   */
  catalogNamesDefault?: boolean;
  /**
   * A sign-in problem the agent only reports when a turn is sent. Antigravity starts sessions for any
   * signed-in Google account and then refuses each prompt from a Workspace one ("Eligibility check
   * failed"), so the turn's error is where the login hint has to go.
   */
  promptSignInError?: RegExp;
  /**
   * True where the `session/prompt` result carries the turn's own token counts (`acpTurnUsage`).
   * Only set for an agent whose numbers were checked against a real turn: agy 1.5.30 does, and the
   * other ACP agents were never measured.
   */
  promptUsage?: boolean;
};

/** Copies ClaudeAdapter: app quit awaits every dispose(), so no dispose may depend on a healthy child. */
const DISPOSE_TIMEOUT_MS = 3000;
/** `initialize` is a local handshake. */
const INITIALIZE_TIMEOUT_MS = 10_000;
/** `session/new`/`session/load` can go to the network — Cursor signs in and spins up session services here. */
const SESSION_TIMEOUT_MS = 30_000;

/** `RequestError.authRequired`. Gemini uses it on `session/new`; Cursor returns a generic -32603 instead (§7). */
const AUTH_REQUIRED = -32000;

/**
 * `PermissionOption.kind`s Realm will accept for a decision, most preferred first.
 *
 * `optionId`s are agent-defined strings (§4), so the only stable thing to match on is `kind`.
 */
const OPTION_PREFERENCES: Record<PermissionDecision, readonly string[]> = {
  allow: ["allow_once", "allow_always"],
  allow_always: ["allow_always", "allow_once"],
  deny: ["reject_once", "reject_always"],
};

/**
 * Picks the `optionId` to echo back for `decision`, or `null` when the agent offered nothing that means it.
 *
 * `null` is answered with `{outcome:{outcome:"cancelled"}}` by the caller. There is deliberately no fallback to
 * `options[0]`: on an allow-only list that would turn a user's *deny* into running the tool call.
 */
export function pickAcpOption(decision: PermissionDecision, options: readonly unknown[]): string | null {
  const offered = options.map(obj).filter((o) => typeof o.optionId === "string");
  for (const kind of OPTION_PREFERENCES[decision]) {
    const hit = offered.find((o) => o.kind === kind);
    if (hit) return str(hit.optionId);
  }
  return null;
}

/**
 * `StartOptions.skills` is deliberately unread here, and there is no TODO attached to it.
 *
 * ACP `session/new` is `{cwd, mcpServers}` and nothing else, `cursor-agent acp` accepts no flags of its
 * own, and no `CURSOR_SKILLS*` env var exists. Cursor's one filesystem route — picking up other agents'
 * skill directories — is gated behind a server-side predicate Realm can neither read nor set, and it
 * returned different answers on different runs of the same binary (research §1.1.3). A skills path built
 * on that would work for some users and silently not for others, which is worse than not having one.
 * `AGENT_SKILL_SUPPORT` says `unsupported` for both ACP kinds so the UI can say so out loud.
 */

/**
 * The block Realm's per-session context rides in, at the top of the first prompt an ACP agent process
 * is sent (`AGENT_MEMORY_CHANNEL` "firstPrompt").
 *
 * ACP `session/new` is `{cwd, mcpServers}` and nothing else, so there is no system prompt to put
 * `StartOptions.systemContext` in. The first `session/prompt` is the one place every ACP agent reads
 * before it acts. The block is a text block of its own, ahead of the user's blocks and never merged into
 * them, and it is tagged and introduced so the model reads it as context the app supplied rather than as
 * something the user said. What the user typed travels in the blocks after it exactly as before.
 */
export function acpContextBlock(context: string): Bag {
  return { type: "text", text: `<realm-context>\n${ACP_CONTEXT_PREFACE}\n\n${context}\n</realm-context>` };
}
const ACP_CONTEXT_PREFACE =
  "Realm, the app this session runs in, adds this block at the start of the session because this agent takes no system prompt from it. " +
  "It is standing context for the whole session, as a system prompt would carry it, and not part of the user's message, which follows it: " +
  "answer that message, and do not reply to this block on its own.";

/**
 * `McpServer[]` for `session/new` / `session/load` (§2.3).
 *
 * Two shapes, and the difference between them is not cosmetic:
 *
 *   - stdio — `{name, command, args, env}` with **`env` an ARRAY of `{name,value}` pairs, not a record**,
 *     and both `args` and `env` required. Cursor validates with zod *before* its own more lenient
 *     normalizer runs, so a record here is rejected `invalid_union` and `session/new` fails outright.
 *   - http / sse — `{type, name, url, headers}`, with `headers` the same array-of-pairs shape.
 *
 * The stdio variant carries no `type` discriminant; the remote ones do. Sending `type: "stdio"` is not
 * part of 0.4.5's union.
 *
 * The `advertised` filter below is unrelated to `AGENT_HAS_MCP`/the old per-agent-kind transport table
 * (Plan 9 W4 deleted that machinery from this function): it is a live capability check against *this*
 * process's own `initialize` handshake, not a static claim about "ACP agents" in general, and it stays
 * real even though every `servers` entry since W3 is the gateway's own `http` one — a build that omits
 * `mcpCapabilities.http` would otherwise get a server it never said it could take.
 */
export function acpMcpServers(
  servers: readonly McpServerConfig[],
  /** `initialize`'s `agentCapabilities.mcpCapabilities`, verbatim. Both installed agents advertise
   *  `{http:true,sse:true}`, but the field is optional in 0.4.5 and an agent that omits it is telling
   *  Realm it takes stdio only — believing the static table over the handshake is how a session ends up
   *  rejected at `session/new` for a server the agent never claimed to support. */
  advertised: { http?: unknown; sse?: unknown } = { http: true, sse: true },
  onLog?: (line: string) => void,
): Bag[] {
  const pairs = (m: Record<string, string>): Bag[] => Object.entries(m).map(([name, value]) => ({ name, value }));
  const usable = servers.filter((s) => {
    if (s.transport === "stdio" || advertised[s.transport] === true) return true;
    onLog?.(`[mcp] skipping "${s.name}": this build did not advertise mcpCapabilities.${s.transport}`);
    return false;
  });
  return usable.map((s) =>
    s.transport === "stdio"
      ? { name: s.name, command: s.command, args: s.args, env: pairs(s.env) }
      : { type: s.transport, name: s.name, url: s.url, headers: pairs(s.headers) });
}

/** User-visible copy for the stop reasons that are outcomes rather than plain completions (§3). */
const STOP_REASON_ERRORS: Record<string, string> = {
  refusal: "the agent refused to continue this turn",
  max_tokens: "the turn stopped early: the agent hit its maximum token count",
  max_turn_requests: "the turn stopped early: the agent hit its maximum number of model requests",
};

/** `null` for `end_turn` and `cancelled` — both are normal endings, not failures. */
export function stopReasonError(stopReason: string): string | null {
  return STOP_REASON_ERRORS[stopReason] ?? null;
}

/**
 * The turn's tokens off a `session/prompt` result, in Realm's usage vocabulary, or null when it
 * carries none.
 *
 * This is ACP's unstable session-usage field. Measured on agy 1.5.30 (ACP protocol 1, Dec 2026):
 * the counts are the turn's own, not a running total; `inputTokens` is already uncached input (it,
 * `cachedReadTokens` and `outputTokens` sum to `totalTokens`); and `thoughtTokens` sit inside
 * `outputTokens`, so they are not added again. The `usage_update` notification is left alone: it is
 * context fill, also sent at 0 when a session opens or loads, and counting it would bill each turn
 * twice. A replayed session sends no prompt results, so a resume counts nothing again.
 */
export function acpTurnUsage(result: unknown): SessionEventPayload<"usage"> | null {
  const u = obj(obj(result).usage);
  const input = num(u.inputTokens), output = num(u.outputTokens);
  if (input === null || output === null) return null;
  return {
    costUsd: 0, inputTokens: input, outputTokens: output, numTurns: 1,
    cacheReadTokens: num(u.cachedReadTokens) ?? 0, cacheWriteTokens: num(u.cachedWriteTokens) ?? 0,
  };
}

/** `fs/read_text_file`'s optional window: `line` is 1-based, `limit` is a line count (§5). */
export function sliceLines(content: string, line: unknown, limit: unknown): string {
  const from = num(line);
  const count = num(limit);
  if (from === null && count === null) return content;
  const lines = content.split("\n");
  const start = from === null ? 0 : Math.max(0, from - 1);
  return lines.slice(start, count === null ? undefined : start + count).join("\n");
}

/** Cap on `fs/read_text_file`: the content crosses a JSON-RPC frame and lands in the model's context. */
export const MAX_FS_READ_BYTES = 10 * 1024 * 1024;

/**
 * `realpath` for a path whose tail may not exist yet: resolves the deepest ancestor that does, then re-attaches
 * the missing segments. A plain `realpath` throws ENOENT for a not-yet-created write target.
 */
async function realpathOfDeepestExisting(p: string): Promise<string> {
  const tail: string[] = [];
  let cur = p;
  for (let hops = 0; ; ) {
    try { return join(await realpath(cur), ...tail); }
    catch { /* does not exist yet — keep walking up */ }
    // A link to something that does not exist yet fails `realpath` too, but a write follows it: go
    // where it points rather than taking it for a new file beside it.
    const link = await readlink(cur).catch(() => null);
    if (link !== null && hops++ < 40) { cur = resolve(dirname(cur), link); continue; }
    const parent = dirname(cur);
    if (parent === cur) return p; // ran out of ancestors; nothing left to resolve
    tail.unshift(basename(cur));
    cur = parent;
  }
}

/**
 * Resolves `target` for the session rooted at `root`, and refuses anything that escapes it.
 *
 * §5 is right that declaring `fs:false` would not remove the capability — the agent just does its own disk I/O.
 * But that cuts the other way for containment: confining *our* handlers costs a well-behaved agent nothing (it
 * falls back to that same I/O) and stops Realm from being the instrument of an unconstrained read of
 * `~/.ssh/id_rsa` or write to `~/.zshrc`, neither of which ever reaches a permission card.
 *
 * Both sides are resolved through `realpath` before they are compared, so a symlink inside the session
 * directory cannot point out of it — and neither side may be compared literally, because on macOS the session
 * cwd itself routinely arrives as a symlinked `/var/...` path for a real `/private/var/...` one.
 *
 * The caller reports a missing file: this returns a resolved path, not the promise that anything is there.
 */
export async function containedPath(root: string, target: string): Promise<string> {
  const rootReal = await realpath(root);
  // An absolute target is kept as-is; a relative one starts at the session directory.
  const real = await realpathOfDeepestExisting(resolve(rootReal, target));
  if (real !== rootReal && !real.startsWith(rootReal + sep)) {
    throw new Error(`${target} is outside this session's working directory`);
  }
  return real;
}

/**
 * Copy for a `session/new`/`session/load` rejection.
 *
 * Cursor returns a generic `-32603 Internal error` for *any* startup failure and hides the real reason in
 * `data` (§7), so the data is echoed verbatim and the login hint is appended whatever the code — the user
 * cannot be told apart "not logged in" from "bad cwd" by the code alone.
 */
export function acpBootFailureMessage(e: unknown, spec: Pick<AcpAgentSpec, "label" | "loginHint">, authMethods: readonly unknown[]): string {
  if (!(e instanceof JsonRpcCallError)) return message(e); // spawn failure, transport death: not a login problem
  const data = obj(e.data);
  const detail = [str(data.message), str(data.details)].filter(Boolean).join(" — ");
  const names = authMethods.map((m) => str(obj(m).name) || str(obj(m).id)).filter(Boolean);
  const head = e.code === AUTH_REQUIRED
    ? `${spec.label} needs you to sign in: ${e.message}`
    : `${spec.label} could not start a session: ${e.message}`;
  return [head, detail, names.length ? `Sign-in methods it offers: ${names.join(", ")}.` : "", spec.loginHint].filter(Boolean).join(" ");
}

/** Copy for a rejected `session/prompt`: the agent's words, plus the login hint when they match `promptSignInError`. */
export function acpPromptFailureMessage(e: unknown, spec: Pick<AcpAgentSpec, "loginHint" | "promptSignInError">): string {
  const text = message(e);
  const detail = e instanceof JsonRpcCallError ? str(obj(e.data).message) : "";
  return spec.promptSignInError?.test(`${text} ${detail}`) ? `${text} ${spec.loginHint}` : text;
}

/**
 * The agent's own mode for a Realm mode wire value, or null when it advertises none.
 *
 * The one place Realm's ids are turned into the agent's, so the boot path and the live path can never
 * disagree about what Plan or Ask means on THIS session. Build is `acpBuildMode`, which needs the
 * mode the session booted in to fall back to.
 */
function acpModeFor(permissionMode: string, modes: readonly AcpSessionMode[], bootModeId: string | null): AcpSessionMode | null {
  if (permissionMode === PLAN_PERMISSION_MODE) return acpPlanMode(modes);
  if (permissionMode === ASK_PERMISSION_MODE) return acpAskMode(modes);
  return acpBuildMode(modes, bootModeId);
}

/**
 * One generic ACP adapter, instantiated once per registered agent kind.
 *
 * Unlike Codex's multiplexed app-server, an ACP session belongs to its connection, so this spawns **one child
 * per session** and `dispose()` takes that child down.
 */
/** The newest copy of `bin` on the PATH its process will see, or `bin` as given when there is none — the
 *  spawn then fails with the name the user knows. */
const newestBin = async (bin: string, env?: Record<string, string | undefined>): Promise<string> =>
  (await newestExecutable(bin, { ...process.env, ...env })) ?? bin;

export class AcpAdapter implements AgentAdapter {
  readonly kind: AgentKind;

  constructor(private readonly spec: AcpAgentSpec) {
    this.kind = spec.kind;
  }

  async probe(): Promise<ProbeResult> {
    const bin = await newestBin(this.spec.bin, this.spec.env);
    const base = await probeAcp(bin, undefined, this.spec.env);
    // tmpdir because the throwaway catalog session needs SOME real cwd and must not imply a project.
    const catalog = base.available && this.spec.modelCatalog === true
      ? await fetchAcpCatalog({ bin, args: this.spec.args, cwd: tmpdir(), env: this.spec.env })
      : null;
    if (catalog && "acpExitCode" in catalog) return { kind: this.kind, ...base, models: null, acpExitCode: catalog.acpExitCode };
    const current = this.spec.catalogNamesDefault ? catalog?.currentModelId : null;
    const models = catalog?.models?.map((m) => (current && m.id === current ? { ...m, isDefault: true } : m)) ?? null;
    return { kind: this.kind, ...base, models,
      ...(catalog && catalog.efforts.length > 0 ? { efforts: catalog.efforts, defaultEffort: catalog.defaultEffort } : {}) };
  }

  start(opts: StartOptions): AgentHandle {
    const spec = this.spec;
    const events = new AsyncQueue<SessionEvent>();
    const mapper = createAcpMapper();
    const pending = new Map<string, { id: JsonRpcId; options: unknown[] }>();
    /** Open `elicitation/create` questions, by the id the transcript knows them by. */
    const questions = new Map<string, { id: JsonRpcId; card: AskCard }>();
    let rpc: StdioJsonRpc | null = null;
    let sessionId: string | null = null;
    let imagesAllowed = false;
    let authMethods: unknown[] = [];
    /** `modes.availableModes` from `session/new`/`session/load`, verbatim (Plan 14 W3). What Plan and
     *  Build translate through — `session/set_mode` only ever transmits one of THESE ids. */
    let availableModes: AcpSessionMode[] = [];
    /** Non-null when the modes above came from ACP `configOptions` rather than the deprecated `modes`
     *  field — then the write is `session/set_config_option` with THIS id, not `session/set_mode`.
     *  Reading from one channel and writing on the other is a silent no-op on every agent that has
     *  moved (opencode has), so the two are carried together and never inferred separately. */
    let modeConfigId: string | null = null;
    /** The same seam for the model axis. */
    let modelConfigId: string | null = null;
    /** And for the reasoning level: the agent's `thought_level` option, when it offers one, with the
     *  values it takes and the one it started on — what a reset writes back. There is no legacy
     *  channel for this axis, so no option means nothing is ever sent. */
    let effortConfigId: string | null = null;
    let effortLevels: string[] = [];
    let effortDefault: string | null = null;
    /** Levels can differ by model (agy's Gemini 3.1 Pro takes two, Gemini 4 Neon four), and the answer
     *  to a model write carries the new model's `thought_level`. An answer with no `configOptions`
     *  (`session/set_model`) says nothing. */
    const levelsAfter = (answer: unknown) => {
      if (!Array.isArray(obj(answer).configOptions)) return null;
      const next = acpSessionConfig(answer);
      effortConfigId = next.effortConfigId;
      effortLevels = next.efforts.map((e) => e.id);
      return next;
    };
    /** The model the agent started on, before any pin — what a reset to Default writes back. */
    let modelDefault: string | null = null;
    /** `modes.currentModeId` at boot — `acpBuildMode`'s fallback when the agent has no `agent` id. */
    let bootModeId: string | null = null;
    /** Full access, answered on Realm's side (`AGENT_SUPPORTS_FULL_ACCESS`). ACP has no mode for it
     *  (mode ids are the agent's own), so the lever Realm has is the permission request itself: under
     *  `bypassPermissions` each one is allowed as it arrives and never becomes a card. The session
     *  picker still omits permission modes (`AGENT_SUPPORTS_PERMISSION_MODES`); a scheduled task, a
     *  team role, or a Full-access lead's sub-agent is what gets it. */
    let fullAccess = opts.permissionMode === "bypassPermissions";
    /** Whether the next prompt carries `systemContext` (see `acpContextBlock`). Armed once per handle —
     *  one handle is one agent process — so the first prompt of a process carries it, a restart's new
     *  process carries it again, and no later turn does. */
    let contextOwed = Boolean(opts.systemContext);
    /** True only for the duration of `session/load`, whose replay Realm has already persisted. */
    let replaying = false;
    let disposed = false;

    const log = (line: string) => opts.onLog?.(`[${spec.kind}] ${line}`);
    const fail = (text: string) => {
      events.push(sessionEvent("error", { message: text }));
      events.push(sessionEvent("status", { status: "error" }));
    };

    const answer = (requestId: string, outcome: Bag): void => {
      const p = pending.get(requestId);
      if (!p) return;
      pending.delete(requestId);
      rpc?.respond(p.id, { outcome });
    };

    /** An elicitation answered: the form's own types on accept, MCP's `decline` for a no, and `cancel`
     *  for nobody answering at all. A page to open is accepted as consent, with nothing to carry. */
    const answerQuestion = (requestId: string, decision: PermissionDecision, answers?: AskAnswers, cancelled = false) => {
      const q = questions.get(requestId);
      if (!q) return;
      questions.delete(requestId);
      const given = decision !== "deny" && answers ? normalizeAnswers(q.card, answers) : undefined;
      const answered = given !== undefined && Object.keys(given).length > 0 && requiredAnswered(q.card, given);
      rpc?.respond(q.id, answered ? { action: "accept", ...(q.card.mode === "url" ? {} : { content: elicitationContent(q.card, given) }) } : { action: cancelled ? "cancel" : "decline" });
      events.push(sessionEvent("permission_response", { requestId, decision: answered ? decision : "deny", ...(answered ? { answers: loggableAnswers(q.card, given) } : {}) }));
      if (pending.size === 0 && questions.size === 0) events.push(sessionEvent("status", { status: "running" }));
    };

    const respond = (requestId: string, decision: PermissionDecision, answers?: AskAnswers) => {
      if (questions.has(requestId)) { answerQuestion(requestId, decision, answers); return; }
      const p = pending.get(requestId);
      if (!p) return;
      const optionId = pickAcpOption(decision, p.options);
      // No option carries this decision. `cancelled` is the only other legal answer (§4) and is the safe one:
      // it never runs the tool call.
      if (optionId === null) log(`no option matched decision ${decision}; answering cancelled`);
      answer(requestId, optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId });
      events.push(sessionEvent("permission_response", { requestId, decision }));
      // Several tools can be waiting at once; the turn is only unblocked when the last one is answered. The
      // prompt's own resolution is what settles the status back to idle.
      if (pending.size === 0 && questions.size === 0) events.push(sessionEvent("status", { status: "running" }));
    };

    /**
     * §6: every in-flight permission MUST be answered `cancelled` when the turn is cancelled. The transcript
     * still records a decision so the card stops waiting; `deny` is what actually happened to the tool call.
     */
    const cancelAllPending = () => {
      for (const requestId of [...pending.keys()]) {
        answer(requestId, { outcome: "cancelled" });
        events.push(sessionEvent("permission_response", { requestId, decision: "deny" }));
      }
      for (const requestId of [...questions.keys()]) answerQuestion(requestId, "deny", undefined, true);
    };

    /**
     * `elicitation/create` (ACP 1.7): the agent asking the user, in MCP's elicitation shapes — a form, or
     * a page to open. Drawn as Realm's card with the agent named as the one asking; a form asking for a
     * credential is declined without being shown (ACP forbids it, as MCP does) and the declined card
     * left in the transcript so the refusal is not silent.
     */
    const elicit = (id: JsonRpcId, p: Bag): void => {
      if (replaying || disposed) { rpc?.respond(id, { action: "cancel" }); return; }
      const mode = str(p.mode) || "form";
      const card = askCardFromElicitation({ mode, message: p.message, requestedSchema: p.requestedSchema, url: p.url }, { kind: "agent", name: spec.label, agent: spec.kind });
      const requestId = String(id);
      const title = str(p.message) || `${spec.label} asks`;
      if (card.refused) {
        rpc?.respond(id, { action: "decline" });
        events.push(sessionEvent("permission_request", { requestId, toolName: "elicitation/create", input: {}, title, suggestions: [], ask: card }));
        events.push(sessionEvent("permission_response", { requestId, decision: "deny" }));
        return;
      }
      if (pending.size === 0 && questions.size === 0) events.push(sessionEvent("status", { status: "waiting_permission" }));
      questions.set(requestId, { id, card });
      events.push(sessionEvent("permission_request", { requestId, toolName: "elicitation/create", input: {}, title, suggestions: [], ask: card }));
    };

    /** Ends the session and the child. Idempotent; the only path that closes the stream. */
    const shutdown = async (): Promise<void> => {
      if (disposed) return;
      disposed = true;
      cancelAllPending();
      // The child goes first, and the stream stays open across its death: whatever the agent flushes on its
      // way out still reaches the transcript, and `ended` stays the last event anyone sees.
      await rpc?.dispose();
      for (const e of mapper.flush()) events.push(e);
      for (const e of mapper.closeOpenCalls("session closed")) events.push(e);
      events.push(sessionEvent("status", { status: "ended" }));
      events.close();
    };

    const serveFs = async (id: JsonRpcId, method: string, p: Bag): Promise<void> => {
      const target = str(p.path);
      try {
        if (method === "fs/read_text_file") {
          const path = await containedPath(opts.cwd, target);
          const { size } = await stat(path);
          if (size > MAX_FS_READ_BYTES) throw new Error(`${target} is ${size} bytes, too large to read (limit ${MAX_FS_READ_BYTES})`);
          const content = await readFile(path, "utf8");
          rpc?.respond(id, { content: sliceLines(content, p.line, p.limit) });
        } else {
          const path = await containedPath(opts.cwd, target);
          await writeFile(path, str(p.content), "utf8");
          rpc?.respond(id, {});
        }
      } catch (e) {
        log(`${method} ${target}: ${message(e)}`);
        rpc?.respondError(id, -32603, message(e));
      }
    };

    const requestPermission = (id: JsonRpcId, p: Bag): void => {
      // Nobody is left to answer either of these, so both get `cancelled` — the only other legal answer (§4) —
      // and stay out of the transcript: a replayed request belongs to a turn that finished long ago, and one
      // that arrives while the child is being torn down would leave a card waiting after the session ended.
      if (replaying || disposed) {
        log(`cancelling a permission request raised during ${replaying ? "session/load replay" : "shutdown"}`);
        rpc?.respond(id, { outcome: { outcome: "cancelled" } });
        return;
      }
      const patch = obj(p.toolCall);
      const toolCallId = str(patch.toolCallId);
      // `toolCall` is a ToolCallUpdate: only `toolCallId` is guaranteed (§4), so the card is rendered from the
      // merged call the mapper recorded, with whatever the patch does carry laid over it.
      const merged = mapper.callOf(toolCallId);
      const toolName = str(patch.title) || merged?.title || toolCallId;
      const input = { ...(merged?.input ?? {}), ...obj(patch.rawInput) };
      const options = Array.isArray(p.options) ? p.options : [];
      if (fullAccess) {
        const optionId = pickAcpOption("allow", options);
        // An agent that offered no allow option still gets a card: picking anything else would be a
        // guess at what its options mean.
        if (optionId !== null) { log(`full access: allowed ${toolName}`); rpc?.respond(id, { outcome: { outcome: "selected", optionId } }); return; }
      }
      const requestId = String(id);
      if (pending.size === 0 && questions.size === 0) events.push(sessionEvent("status", { status: "waiting_permission" }));
      pending.set(requestId, { id, options });
      // The title is the agent's own words; a call that says it runs a command names the command too.
      const command = (str(patch.kind) || merged?.kind) === "execute" ? str(input.command).trim() : "";
      events.push(sessionEvent("permission_request", { requestId, toolName, input, title: toolName, suggestions: options, ...(command ? { command } : {}) }));
    };

    const boot = (async () => {
      try {
        const transport = new StdioJsonRpc({
          command: await newestBin(spec.bin, { ...spec.env, ...opts.env }),
          args: spec.args,
          cwd: opts.cwd,
          env: { ...spec.env, ...opts.env },
          // Realm's sandbox, straight through. An ACP session owns its own child, so the policy of
          // the space it belongs to is the only one this process ever needs to hold — which is what
          // makes ACP agents wrappable and Codex (one shared process) not.
          wrap: opts.wrap,
          onNotification: ({ method, params }) => {
            if (method !== "session/update" || replaying) return;
            for (const e of mapper.map(obj(params).update)) events.push(e);
          },
          onServerRequest: ({ id, method, params }) => {
            const p = obj(params);
            if (method === "session/request_permission") { requestPermission(id, p); return; }
            if (method === "elicitation/create") { elicit(id, p); return; }
            if (method === "fs/read_text_file" || method === "fs/write_text_file") { void serveFs(id, method, p); return; }
            // Agents probe for capabilities we never declared (terminal/*), and an unanswered request stalls
            // the turn permanently (§5).
            log(`refusing unsupported client method ${method}`);
            rpc?.respondError(id, -32601, `realm does not support ${method}`);
          },
          onStderr: (line) => log(line),
          onExit: ({ reason, disposed: wasDisposed }) => {
            // `wasDisposed` means Realm took the child down; only an actual crash is an error to report.
            if (!wasDisposed) {
              for (const e of mapper.closeOpenCalls(reason)) events.push(e);
              const tail = rpc?.stderrTail ?? [];
              fail(tail.length ? `${reason}\n--- stderr (last ${tail.length} lines) ---\n${tail.join("\n")}` : reason);
            }
            void shutdown();
          },
        });
        rpc = transport;

        // Bounded: ACP gives none of these calls a deadline, and a child that spawns and then answers nothing
        // would otherwise leave `boot` — and every send()/setOptions()/dispose() behind it — pending for the
        // life of the process.
        const ask = (method: string, params: Bag, fallbackMs: number): Promise<unknown> => {
          const ms = spec.bootTimeoutMs ?? fallbackMs;
          return withTimeout(transport.request(method, params), ms, `${spec.label} did not answer ${method} within ${ms}ms`);
        };

        const init = obj(await ask("initialize", {
          protocolVersion: 1,
          // Elicitation in both of its modes, each named explicitly: ACP, unlike MCP, does not read an
          // empty object as form support.
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false, elicitation: { form: {}, url: {} } },
        }, INITIALIZE_TIMEOUT_MS));
        const caps = obj(init.agentCapabilities);
        imagesAllowed = obj(caps.promptCapabilities).image === true;
        authMethods = Array.isArray(init.authMethods) ? init.authMethods : [];
        if (disposed) return;

        const mcpServers = acpMcpServers(opts.mcpServers, obj(caps.mcpCapabilities), log);
        let id: string | null = null;
        let session: Bag = {};
        /**
         * What came of asking this build to continue the earlier conversation.
         *
         * All three answers were already computed here and told only to a log line, which is the one
         * place the user cannot see. `unsupported` and `declined` both mean the agent below is not
         * reading the transcript above it — the difference is whether it was ever asked — and both
         * become a `context_reset` seam once this reaches the init event.
         */
        let resumeOutcome: "continued" | "declined" | "unsupported" | undefined;
        if (opts.resume) {
          if (caps.loadSession !== true) {
            resumeOutcome = "unsupported";
            log(`${spec.label} does not advertise loadSession; starting a new session`);
          } else {
            replaying = true;
            try {
              // The whole prior conversation arrives as session/update notifications before this resolves (§2.3).
              // Realm has already persisted every one of them, so they are dropped rather than appended.
              session = obj(await ask("session/load", { sessionId: opts.resume, cwd: opts.cwd, mcpServers }, SESSION_TIMEOUT_MS));
              id = opts.resume;
              resumeOutcome = "continued";
            } catch (e) {
              resumeOutcome = "declined";
              log(`session/load failed (${message(e)}); starting a new session instead`);
            } finally {
              replaying = false;
            }
          }
        }
        if (id === null) {
          session = obj(await ask("session/new", { cwd: opts.cwd, mcpServers }, SESSION_TIMEOUT_MS));
          id = str(session.sessionId);
          if (!id) throw new Error(`${spec.label} did not return a session id`);
        }
        if (disposed) return;
        sessionId = id;
        // The session's pinned model is transmitted HERE, not merely displayed: ACP's `session/new`
        // takes `{cwd, mcpServers}` and nothing else, so a model picked in an earlier run (or before
        // the first message) only reaches the agent through a follow-up `session/set_model`. Failure
        // is a log line, not a dead session — the agent then runs its own default, and the init event
        // below reports the model the agent says it is on rather than the one we failed to set.
        // The agent's own modes and models, from whichever shape it speaks (Plan 18 §2). ACP has
        // deprecated `modes`/`models` in favour of `configOptions`, and agents have already split:
        // Cursor answers with `modes` only, opencode with `configOptions` only, Copilot with both.
        // `acpSessionConfig` prefers the new shape and hands back the config ids to write through.
        const cfg = acpSessionConfig(session);
        availableModes = cfg.modes;
        bootModeId = cfg.currentModeId;
        modeConfigId = cfg.modeConfigId;
        modelConfigId = cfg.modelConfigId;
        effortConfigId = cfg.effortConfigId;
        effortLevels = cfg.efforts.map((e) => e.id);
        effortDefault = cfg.currentEffort;
        modelDefault = cfg.currentModelId;
        // The session's pinned model is transmitted HERE, not merely displayed: ACP's `session/new`
        // takes `{cwd, mcpServers}` and nothing else, so a model picked in an earlier run (or before
        // the first message) only reaches the agent through a follow-up write. Failure is a log line,
        // not a dead session — the agent then runs its own default, and the init event below reports
        // the model the agent says it is on rather than the one we failed to set.
        let pinned = false;
        let efforts = cfg.efforts;
        if (opts.model) {
          const [method, params] = modelConfigId
            ? ["session/set_config_option", { sessionId: id, configId: modelConfigId, value: opts.model }] as const
            : ["session/set_model", { sessionId: id, modelId: opts.model }] as const;
          try {
            const after = levelsAfter(await ask(method, params, SESSION_TIMEOUT_MS));
            if (after) {
              efforts = after.efforts;
              effortDefault = after.currentEffort;
            }
            pinned = true;
          } catch (e) {
            log(`${method} ${opts.model} failed (${message(e)}); staying on the agent's default`);
          }
        }
        // The session's level, through the agent's own option — and only a value that option lists: a
        // level from another harness is one this agent never named.
        if (opts.effort && effortConfigId && effortLevels.includes(opts.effort) && opts.effort !== effortDefault) {
          try { await ask("session/set_config_option", { sessionId: id, configId: effortConfigId, value: opts.effort }, SESSION_TIMEOUT_MS); }
          catch (e) { log(`session/set_config_option ${effortConfigId}=${opts.effort} failed (${message(e)}); staying on the agent's own level`); }
        }
        events.push(sessionEvent("init", {
          providerSessionId: id,
          model: pinned ? str(opts.model) : cfg.currentModelId ?? str(opts.model),
          tools: [],
          cwd: opts.cwd,
          ...(availableModes.length ? { availableModes } : {}),
          ...(effortConfigId ? { efforts, ...(effortDefault ? { defaultEffort: effortDefault } : {}) } : {}),
          ...(opts.resume ? { resumeRequested: true } : {}),
          ...(resumeOutcome ? { resumeOutcome } : {}),
        }));
        events.push(sessionEvent("status", { status: "idle" }));
        // A session persisted in Plan or Ask resumes there (the row's permissionMode carries the
        // Realm-side record of the mode axis; see PLAN_PERMISSION_MODE). Only ever the AGENT'S OWN
        // id, and only when it advertised one — with no equivalent the session honestly stays in its
        // default mode and the prompter shows no chip for that mode either. Best-effort like
        // setOptions: a refusal is a log line, not a boot failure.
        const bootMode = opts.permissionMode === PLAN_PERMISSION_MODE || opts.permissionMode === ASK_PERMISSION_MODE
          ? acpModeFor(opts.permissionMode, availableModes, bootModeId)
          : null;
        if (bootMode && bootMode.id !== bootModeId) {
          const [method, params] = modeConfigId
            ? ["session/set_config_option", { sessionId: id, configId: modeConfigId, value: bootMode.id }] as const
            : ["session/set_mode", { sessionId: id, modeId: bootMode.id }] as const;
          try { await ask(method, params, INITIALIZE_TIMEOUT_MS); }
          catch (e) { log(`${method} at boot failed: ${message(e)}`); }
        }
      } catch (e) {
        if (disposed) return;
        fail(acpBootFailureMessage(e, spec, authMethods));
        // SessionService drops the handle when the stream ends and never calls dispose(), so a boot failure
        // has to take its own child down.
        await shutdown();
      }
    })();

    /** `prompt: ContentBlock[]` (§3). Images inline only where the agent accepts them; everything else
     *  links. Attachment-only messages (Plan 14 W5): no empty text block is manufactured — every
     *  attachment yields a block of its own (image or resource_link), so the prompt is never empty. */
    const promptFor = async (m: UserMessage): Promise<Bag[]> => {
      const blocks: Bag[] = m.text ? [{ type: "text", text: m.text }] : [];
      for (const a of m.attachments) {
        // Cursor reports embeddedContext:false, so a `resource` block is never an option — a link it is.
        // `file://C:\…` is no URI at all, so a Windows path goes through pathToFileURL.
        const uri = process.platform === "win32" ? pathToFileURL(a.path).href : `file://${a.path}`;
        const link = { type: "resource_link", uri, name: basename(a.path), mimeType: a.mime };
        if (!imagesAllowed || !a.mime.startsWith("image/")) { blocks.push(link); continue; }
        try { blocks.push({ type: "image", data: (await readFile(a.path)).toString("base64"), mimeType: a.mime }); }
        catch (e) { log(`could not read ${a.path} (${message(e)}); sending it as a link`); blocks.push(link); }
      }
      return blocks;
    };

    return {
      events,
      send: async (m: UserMessage) => {
        await boot; // boot reports its own failures; it never rejects
        if (disposed || !rpc || !sessionId) { events.push(sessionEvent("error", { message: "session ended" })); return; }
        const blocks = await promptFor(m);
        // Disarmed before the request goes out, so a second send racing this one cannot carry it too.
        const carried = contextOwed && opts.systemContext ? opts.systemContext : null;
        contextOwed = false;
        const prompt = carried === null ? blocks : [acpContextBlock(carried), ...blocks];
        events.push(sessionEvent("status", { status: "running" }));
        // NOT awaited: session/prompt stays pending for the entire turn, and SessionService.send() — and the
        // WebSocket call behind it — awaits this function. The turn is settled in the background instead.
        void rpc.request("session/prompt", { sessionId, prompt }).then(
          (res) => {
            if (disposed) return;
            for (const e of mapper.flush()) events.push(e);
            // A call the turn ended in the middle of (a stop, a refusal, a token limit) gets no update of
            // its own, and its card would spin until the session closed.
            const stopReason = str(obj(res).stopReason);
            const cancelled = stopReason === "cancelled";
            for (const e of mapper.closeOpenCalls(cancelled ? "interrupted" : `turn ended without a result (${stopReason})`)) events.push(e);
            const usage = spec.promptUsage ? acpTurnUsage(res) : null;
            if (usage) events.push(sessionEvent("usage", usage));
            const failure = stopReasonError(stopReason);
            if (failure) events.push(sessionEvent("error", { message: failure }));
            events.push(sessionEvent("status", cancelled ? { status: "idle", interrupted: true } : { status: "idle" }));
          },
          (e) => {
            if (disposed) return; // the exit handler already reported why the turn died
            // Refused outright, so there is no telling the agent kept any of it: the next prompt carries
            // the context again rather than leaving the rest of the process without it.
            if (carried !== null) contextOwed = true;
            for (const e of mapper.flush()) events.push(e);
            for (const c of mapper.closeOpenCalls(message(e))) events.push(c);
            events.push(sessionEvent("error", { message: acpPromptFailureMessage(e, spec) }));
            events.push(sessionEvent("status", { status: "idle" }));
          },
        );
      },
      respondPermission: respond,
      interrupt: async () => {
        cancelAllPending();
        if (!rpc || !sessionId) return;
        // A notification, not a request (§6). The connection stays up: the agent flushes its remaining updates
        // and still resolves the prompt with stopReason "cancelled", which is what returns the session to idle.
        rpc.notify("session/cancel", { sessionId });
      },
      setOptions: async (o) => {
        await boot;
        if (!rpc || !sessionId) return;
        const attempt = async (method: string, params: Bag) => {
          // Both calls are optional in ACP 0.4.5 (set_model is flagged unstable), so a rejection is a log line.
          try { return await rpc!.request(method, params); }
          catch (e) { log(`${method} failed: ${message(e)}`); }
        };
        if (o.permissionMode !== undefined) {
          fullAccess = o.permissionMode === "bypassPermissions";
          // The mode axis, translated (Plan 14 W3): Realm's plan wire value maps onto the agent's own
          // plan-equivalent, anything else onto its Build mode. NEVER `o.permissionMode` itself — ACP
          // mode ids are agent-defined, and `session/set_mode` with a Realm id ("plan" and "ask"
          // happen to collide on Cursor today, "acceptEdits" never would) is a foreign-id rejection
          // at best and an accidental match at worst. No equivalent advertised → nothing is sent.
          const target = acpModeFor(o.permissionMode, availableModes, bootModeId);
          if (target && modeConfigId) await attempt("session/set_config_option", { sessionId, configId: modeConfigId, value: target.id });
          else if (target) await attempt("session/set_mode", { sessionId, modeId: target.id });
          else log(`no advertised mode maps onto ${o.permissionMode === PLAN_PERMISSION_MODE ? "Plan" : o.permissionMode === ASK_PERMISSION_MODE ? "Ask" : "Build"}; nothing sent`);
        }
        const model = o.model === undefined ? undefined : o.model ?? modelDefault;
        if (model) {
          if (modelConfigId) levelsAfter(await attempt("session/set_config_option", { sessionId, configId: modelConfigId, value: model }));
          else await attempt("session/set_model", { sessionId, modelId: model });
        }
        // A reset writes the level the agent started on back by name; anything not on its list is not
        // sent, and an agent with no `thought_level` option is never asked.
        if (o.effort !== undefined && effortConfigId) {
          const value = o.effort ?? effortDefault;
          if (value && effortLevels.includes(value)) await attempt("session/set_config_option", { sessionId, configId: effortConfigId, value });
          else if (value) log(`effort ${value} is not one this agent offers; nothing sent`);
        }
      },
      dispose: async () => {
        // Waiting for boot keeps a dispose that raced it from tearing down a half-open connection — but the
        // wait is bounded, because SessionService.closeAll() -> App.close() -> app quit is what is behind it.
        // An unbounded wait here is how the desktop main process ends up SIGTERMing a server that still owns
        // live agent children. shutdown() closes the transport either way: `rpc` is assigned before the
        // handshake, so the child dies even when the timeout is what got us here.
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([boot, new Promise<void>((res) => { timer = setTimeout(res, DISPOSE_TIMEOUT_MS); })]);
        clearTimeout(timer);
        await shutdown();
      },
    };
  }
}
